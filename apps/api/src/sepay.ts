import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { InvoicePaymentError, lockPaymentTable, readLockedPaymentInvoice, settleInvoice, validatePaymentInvoice } from './invoice-payment.js';
import { parseInvoiceSnapshot } from './invoice-storage.js';
import { readInvoice } from './invoice.js';
import { CustomerAccessError, hashCustomerToken, requireCustomerSession } from './customer-sessions.js';

export type SepayConfig = { secret: string; account: string; bank: string };
export function sepayConfig(secret: string, account: string, bank: string): SepayConfig | undefined {
  if (secret.trim().length >= 32 && /^\d{4,32}$/.test(account) && /^[a-z0-9_-]{2,32}$/i.test(bank)) {
    return { secret: secret.trim(), account, bank };
  }
}

const codePattern = /^SRP[0-9A-F]{16}$/;
export const sepayPaymentCode = z.string().regex(codePattern);
export const sepayTransfer = z.object({
  id: z.union([z.number().int().positive().safe(), z.string().regex(/^[1-9]\d{0,31}$/)]).transform(String),
  transferType: z.enum(['in', 'out']),
  transferAmount: z.number().int().min(0).safe(),
  accountNumber: z.string().trim().min(1).max(32),
  code: z.string().max(128).nullish(),
  content: z.string().max(4096).default(''),
  referenceCode: z.string().max(128).nullish(),
});
export type SepayTransfer = z.output<typeof sepayTransfer>;

export function verifySepaySignature(secret: string, timestamp: string, signature: string, body: Buffer, now = Date.now()) {
  if (!/^\d{10}$/.test(timestamp) || !/^sha256=[0-9a-f]{64}$/i.test(signature)) return false;
  if (Math.abs(Math.floor(now / 1000) - Number(timestamp)) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'));
}

export function matchSepayCode(transfer: Pick<SepayTransfer, 'code' | 'content'>) {
  const codes = new Set(transfer.content.toUpperCase().match(/\bSRP[0-9A-F]{16}\b/g));
  const parsedCode = transfer.code?.trim().toUpperCase();
  if (parsedCode && codePattern.test(parsedCode)) codes.add(parsedCode);
  return codes.size === 1 ? [...codes][0] : undefined;
}

export function sepayQrUrl(bank: string, account: string, amount: number, code: string) {
  const url = new URL('https://vietqr.app/img');
  url.search = new URLSearchParams({ acc: account, bank, amount: String(amount), des: code, template: 'compact' }).toString();
  return url.toString();
}

type Intent = RowDataPacket & {
  paymentCode: string; tableId: number; firstOrderId: number; invoiceVersion: string;
  amount: number | string; bankAccount: string; bankCode: string; cashierName: string;
  expiresAt: Date; expired: number; receiptId: number | null; reviewReason: string | null;
  customerSessionId: string | null;
};
const intentColumns = `payment_code AS paymentCode,table_id AS tableId,first_order_id AS firstOrderId,
  invoice_version AS invoiceVersion,amount,bank_account AS bankAccount,bank_code AS bankCode,cashier_name AS cashierName,
  expires_at AS expiresAt,expires_at<=CURRENT_TIMESTAMP AS expired,receipt_id AS receiptId,review_reason AS reviewReason,
  customer_session_id AS customerSessionId`;

async function inTransaction<T>(db: Pool, run: (c: PoolConnection) => Promise<T>) {
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const result = await run(c);
    await c.commit();
    return result;
  } catch (error) {
    await c.rollback();
    throw error;
  } finally { c.release(); }
}

function paymentDetails(intent: Intent) {
  const amount = Number(intent.amount);
  return { paymentCode: intent.paymentCode, amount, bank: intent.bankCode, account: intent.bankAccount,
    expiresAt: new Date(intent.expiresAt).toISOString(), qrUrl: sepayQrUrl(intent.bankCode, intent.bankAccount, amount, intent.paymentCode) };
}

type PaymentInitiator = { version: string; confirmUnserved: boolean; cashierName: string } | { customerToken: string };

export async function createSepayPayment(db: Pool, config: SepayConfig, tableId: number, input: PaymentInitiator) {
  return inTransaction(db, async (c) => {
    const status = await lockPaymentTable(c, tableId);
    const customerSessionId = 'customerToken' in input ? await requireCustomerSession(c, tableId, input.customerToken, true) : null;
    const bill = await readLockedPaymentInvoice(c, tableId, status);
    if (!bill) throw new InvoicePaymentError(409, 'Bàn không còn hóa đơn chưa thanh toán.');
    validatePaymentInvoice(bill, 'customerToken' in input ? { confirmUnserved: true } : input);
    const amount = bill.invoice.totalAmount;
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 9_999_999_999) {
      throw new InvoicePaymentError(409, 'Tổng hóa đơn ngoài phạm vi thanh toán VietQR.');
    }
    const [intents] = await c.query<Intent[]>(`SELECT ${intentColumns} FROM sepay_payment_intents
      WHERE first_order_id=? AND receipt_id IS NULL ORDER BY expires_at DESC`, [bill.firstOrderId]);
    if (intents.some(i => i.reviewReason)) {
      throw new InvoicePaymentError(409, 'Hóa đơn có giao dịch SePay cần đối soát. Kiểm tra tiền đã nhận trước khi chốt thủ công.');
    }
    const active = intents.find(i => !i.expired && i.invoiceVersion === bill.invoice.version &&
      i.bankAccount === config.account && i.bankCode === config.bank &&
      (!customerSessionId || !i.customerSessionId || i.customerSessionId === customerSessionId));
    if (active) {
      if (customerSessionId && !active.customerSessionId) {
        await c.execute('UPDATE sepay_payment_intents SET customer_session_id=? WHERE payment_code=?', [customerSessionId, active.paymentCode]);
      }
      return paymentDetails(active);
    }

    const code = 'SRP' + randomBytes(8).toString('hex').toUpperCase();
    await c.execute(`INSERT INTO sepay_payment_intents
      (payment_code,table_id,first_order_id,customer_session_id,invoice_version,amount,bank_account,bank_code,cashier_name,expires_at)
      VALUES (?,?,?,?,?,?,?,?,?,DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE))`,
    [code, tableId, bill.firstOrderId, customerSessionId, bill.invoice.version, amount, config.account, config.bank,
      'customerToken' in input ? 'Khách tự thanh toán (SePay)' : input.cashierName]);
    const [created] = await c.query<Intent[]>(`SELECT ${intentColumns} FROM sepay_payment_intents WHERE payment_code=?`, [code]);
    if (status === 'dining') await c.execute("UPDATE restaurant_tables SET status='waiting_payment' WHERE id=?", [tableId]);
    return paymentDetails(created[0]);
  });
}

export async function readSepayPayment(db: Pool, tableId: number, code: string, customerToken?: string) {
  return inTransaction(db, async (c) => {
    const status = await lockPaymentTable(c, tableId);
    const [rows] = await c.query<Intent[]>(`SELECT ${intentColumns} FROM sepay_payment_intents WHERE payment_code=? AND table_id=?`, [code, tableId]);
    const intent = rows[0];
    if (!intent) throw new InvoicePaymentError(404, 'Không tìm thấy yêu cầu VietQR.');
    if (customerToken !== undefined) {
      // The original session can still see its payment outcome after checkout revokes ordering access.
      const [owner] = await c.query<RowDataPacket[]>(`SELECT s.revoked_at IS NULL AND s.expires_at>NOW() AS sessionOpen FROM customer_session_tokens k
        JOIN dining_sessions s ON s.id=k.session_id
        JOIN sepay_payment_intents p ON p.customer_session_id=CAST(k.session_id AS BINARY)
        WHERE k.token_hash=? AND p.payment_code=? AND p.expires_at>DATE_SUB(NOW(),INTERVAL 1 HOUR)`,
      [hashCustomerToken(customerToken), code]);
      if (!owner.length) throw new CustomerAccessError(401, 'Không tìm thấy yêu cầu thanh toán trong lượt bàn này.');
      if (intent.receiptId) return { status: 'paid', amount: Number(intent.amount), sessionOpen: Boolean(owner[0].sessionOpen) };
      if (!owner[0].sessionOpen && !intent.reviewReason && !intent.expired) return { status: 'stale' };
    }
    if (intent.receiptId) {
      const [receipts] = await c.query<RowDataPacket[]>('SELECT snapshot FROM cashier_invoices WHERE id=?', [intent.receiptId]);
      return { status: 'paid', invoice: { ...parseInvoiceSnapshot(receipts[0].snapshot), historyId: Number(intent.receiptId) } };
    }
    if (intent.reviewReason) return { status: 'review', reason: intent.reviewReason };
    if (intent.expired) return { status: 'expired' };
    const invoice = status === 'waiting_payment' ? await readInvoice(c, tableId) : null;
    return { status: invoice?.version === intent.invoiceVersion ? 'pending' : 'stale' };
  });
}

export async function recordSepayTransfer(db: Pool, transfer: SepayTransfer) {
  const code = matchSepayCode(transfer);
  if (!code || transfer.transferType !== 'in') return;
  // Resolve the immutable table ID before beginning the transaction. Always lock table before intent.
  const [matches] = await db.query<RowDataPacket[]>('SELECT table_id FROM sepay_payment_intents WHERE payment_code=?', [code]);
  if (!matches.length) return;
  const tableId = Number(matches[0].table_id);
  await inTransaction(db, async (c) => {
    const status = await lockPaymentTable(c, tableId);
    const [matches] = await c.query<Intent[]>(`SELECT ${intentColumns} FROM sepay_payment_intents WHERE payment_code=? FOR UPDATE`, [code]);
    const intent = matches[0];
    let outcome: string;
    let bill: Awaited<ReturnType<typeof readLockedPaymentInvoice>> = null;
    if (intent.receiptId) outcome = 'already_paid';
    else if (intent.reviewReason) outcome = 'previous_review';
    else if (transfer.accountNumber !== intent.bankAccount) outcome = 'wrong_account';
    else if (transfer.transferAmount !== Number(intent.amount)) outcome = 'wrong_amount';
    else if (intent.expired) outcome = 'expired';
    else {
      bill = await readLockedPaymentInvoice(c, tableId, status);
      const [unresolved] = await c.query<RowDataPacket[]>(`SELECT 1 FROM sepay_payment_intents
        WHERE first_order_id=? AND review_reason IS NOT NULL LIMIT 1`, [intent.firstOrderId]);
      const matchesInvoice = bill && bill.firstOrderId === Number(intent.firstOrderId) &&
        bill.invoice.version === intent.invoiceVersion && bill.invoice.totalAmount === Number(intent.amount) &&
        !bill.invoice.discountError;
      if (unresolved.length) outcome = 'previous_review';
      else outcome = matchesInvoice ? 'paid' : 'stale_invoice';
    }
    try {
      await c.execute(`INSERT INTO sepay_transactions(transaction_id,payment_code,amount,reference_code,outcome)
        VALUES(?,?,?,?,?)`, [transfer.id, code, transfer.transferAmount, transfer.referenceCode ?? null, outcome]);
    } catch (error) {
      if ((error as { code?: string }).code === 'ER_DUP_ENTRY') return;
      throw error;
    }
    if (outcome === 'paid' && bill) {
      const receipt = await settleInvoice(c, bill, {
        method: 'bank_transfer', cashierName: intent.cashierName, sepayTransactionId: transfer.id,
        customerCheckout: Boolean(intent.customerSessionId),
      });
      await c.execute('UPDATE sepay_payment_intents SET receipt_id=? WHERE payment_code=?', [receipt.historyId, code]);
    } else if (!intent.receiptId && !intent.reviewReason) {
      await c.execute('UPDATE sepay_payment_intents SET review_reason=? WHERE payment_code=?', [outcome, code]);
    }
  });
}
