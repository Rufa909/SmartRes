import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { orderDiningSessionMatch } from './customer-sessions.js';
import { lockInvoiceDiscountCode, redeemInvoiceDiscountCode } from './discount-codes.js';
import { readInvoice } from './invoice.js';

export class InvoicePaymentError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// All payment paths acquire the table lock first, like order creation and invoice edits.
export async function lockPaymentTable(c: PoolConnection, tableId: number) {
  const [rows] = await c.query<RowDataPacket[]>('SELECT status FROM restaurant_tables WHERE id=? FOR UPDATE', [tableId]);
  return rows[0]?.status as string | undefined;
}

export async function readLockedPaymentInvoice(c: PoolConnection, tableId: number, tableStatus: string | undefined) {
  if (tableStatus !== 'dining' && tableStatus !== 'waiting_payment') return null;
  const [orders] = await c.query<RowDataPacket[]>(`SELECT id FROM orders
    WHERE table_id=? AND payment_status='unpaid' AND status<>'cancelled' ORDER BY id FOR UPDATE`, [tableId]);
  if (!orders.length) return null;
  const firstOrderId = Number(orders[0].id);
  await lockInvoiceDiscountCode(c, firstOrderId);
  const invoice = await readInvoice(c, tableId);
  return invoice && { firstOrderId, invoice };
}

export function validatePaymentInvoice(bill: NonNullable<Awaited<ReturnType<typeof readLockedPaymentInvoice>>>, options: {
  version?: string; confirmUnserved: boolean; orderCodes?: string[];
}) {
  const { invoice } = bill;
  if ((options.version && options.version !== invoice.version) ||
      (options.orderCodes && JSON.stringify(options.orderCodes) !== JSON.stringify(invoice.orderCodes))) {
    throw new InvoicePaymentError(409, 'Hóa đơn đã thay đổi. Vui lòng mở lại chi tiết.');
  }
  if (invoice.pendingItems && !options.confirmUnserved) {
    throw new InvoicePaymentError(409, 'Đơn hàng còn món chưa phục vụ. Vui lòng xác nhận thanh toán ngay.');
  }
  if (!invoice.items.length) throw new InvoicePaymentError(409, 'Hóa đơn chưa có món ăn.');
  if (invoice.discountError) throw new InvoicePaymentError(409, invoice.discountError);
}

export async function finishDiningSession(c: PoolConnection, tableId: number) {
  await c.execute("UPDATE restaurant_tables SET status='available',guests=0,seated_at=NULL WHERE id=?", [tableId]);
  await c.execute('UPDATE dining_sessions SET revoked_at=NOW() WHERE table_id=? AND revoked_at IS NULL', [tableId]);
}

export async function hasUnservedPrepaidItems(c: PoolConnection, tableId: number) {
  const [items] = await c.query<RowDataPacket[]>(`SELECT 1 FROM order_items i
    JOIN orders o ON o.id=i.order_id JOIN dining_sessions s ON ${orderDiningSessionMatch}
    WHERE o.table_id=? AND s.revoked_at IS NULL AND o.status<>'cancelled'
    AND o.payment_status='paid' AND i.status<>'served' LIMIT 1`, [tableId]);
  return items.length > 0;
}

// Alias o is the order in the fulfillment query. The receipt identifies every order paid together.
export const paidByCustomerSepay = `EXISTS (
  SELECT 1 FROM cashier_invoices h JOIN sepay_payment_intents p ON p.receipt_id=h.id
  WHERE h.table_id=o.table_id AND h.paid_at=o.paid_at AND p.customer_session_id IS NOT NULL
    AND JSON_CONTAINS(h.snapshot, JSON_QUOTE(o.order_code), '$.orderCodes')
)`;

export async function settleInvoice(c: PoolConnection, bill: NonNullable<Awaited<ReturnType<typeof readLockedPaymentInvoice>>>, payment: {
  method: 'cash' | 'bank_transfer' | 'card'; cashierName: string; sepayTransactionId?: string;
}) {
  const { invoice, firstOrderId } = bill;
  const { tableId } = invoice;
  await redeemInvoiceDiscountCode(c, firstOrderId, invoice.subtotalAmount, invoice.invoiceCode);
  await c.execute(`UPDATE orders SET payment_status='paid',payment_method=?,paid_at=CURRENT_TIMESTAMP
    WHERE table_id=? AND payment_status='unpaid' AND status<>'cancelled'`, [payment.method, tableId]);
  const [paidRows] = await c.query<RowDataPacket[]>('SELECT paid_at FROM orders WHERE id=?', [firstOrderId]);
  const paidAt = new Date(paidRows[0].paid_at).toISOString();
  const receipt = {
    ...invoice, issuedAt: paidAt, paidAt, paymentStatus: 'paid', paymentMethod: payment.method,
    cashierName: payment.cashierName,
    ...(payment.sepayTransactionId ? { paymentProvider: 'sepay', sepayTransactionId: payment.sepayTransactionId } : {}),
  };
  const [saved] = await c.execute<ResultSetHeader>(`INSERT INTO cashier_invoices
    (invoice_code,table_id,table_code,total_amount,payment_method,paid_at,cashier_name,snapshot)
    VALUES(?,?,?,?,?,?,?,?)`, [invoice.invoiceCode, tableId, invoice.tableCode, invoice.totalAmount,
    payment.method, paidRows[0].paid_at, payment.cashierName, JSON.stringify(receipt)]);
  await finishDiningSession(c, tableId);
  return { ...receipt, historyId: saved.insertId };
}
