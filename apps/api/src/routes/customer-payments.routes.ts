import { Router } from 'express';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { CustomerAccessError } from '../customer-sessions.js';
import { InvoicePaymentError } from '../invoice-payment.js';
import { createSepayPayment, readSepayPayment, sepayPaymentCode, type SepayConfig } from '../sepay.js';

export function createCustomerPaymentsRouter(db: Pool, config?: SepayConfig) {
  const router = Router();
  router.get('/config', (_req,res) => res.json({ sepayEnabled: Boolean(config) }));

  async function tableId(code: string) {
    const tableCode = z.string().trim().min(1).max(32).parse(code);
    const [tables] = await db.query<RowDataPacket[]>('SELECT id FROM restaurant_tables WHERE code=?', [tableCode]);
    if (!tables.length) throw new CustomerAccessError(404, 'Không tìm thấy bàn này.');
    return Number(tables[0].id);
  }

  function token(header?: string) {
    const match = /^Bearer ([0-9a-f]{64})$/.exec(header ?? '');
    if (!match) throw new CustomerAccessError(401, 'Vui lòng quét QR bàn trước khi thanh toán.');
    return match[1];
  }

  router.post('/:tableCode/sepay', (req,res,next) => {
    void (async () => {
      const customerToken = token(req.header('authorization'));
      if (!config) throw new InvoicePaymentError(503, 'Chưa mở thanh toán chuyển khoản. Vui lòng gọi nhân viên.');
      const payment = await createSepayPayment(db, config, await tableId(req.params.tableCode), { customerToken });
      res.json({ payment });
    })().catch(next);
  });
  router.get('/:tableCode/sepay/:code', (req,res,next) => {
    void (async () => {
      const customerToken = token(req.header('authorization'));
      const code = sepayPaymentCode.parse(req.params.code);
      res.json(await readSepayPayment(db, await tableId(req.params.tableCode), code, customerToken));
    })().catch(next);
  });
  return router;
}
