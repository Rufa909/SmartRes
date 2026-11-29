import { readFile } from 'node:fs/promises';
import { Router } from 'express';
import { z } from 'zod';
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { CustomerAccessError, requireCustomerSession } from './customer-sessions.js';

export async function ensureCustomerSupportStorage(db: Pool) {
  const schema = await readFile(new URL('../../../database/customer-support.sql', import.meta.url), 'utf8');
  for (const sql of schema.split(';').filter(statement => statement.trim())) await db.query(sql);
  const [columns] = await db.query<RowDataPacket[]>("SHOW COLUMNS FROM customer_service_requests WHERE Field='payment_order_id'");
  if (!columns.length) {
    await db.query('ALTER TABLE customer_service_requests ADD COLUMN payment_order_id BIGINT NULL').catch((error: {code?: string}) => {
      if (error.code !== 'ER_DUP_FIELDNAME') throw error;
    });
  }
}

// Call with the table locked so repeated requests from different devices share one notification.
export async function enqueueCustomerServiceRequest(c: PoolConnection, tableId: number, sessionId: string, paymentOrderId: number | null = null) {
  const [existing] = await c.query<RowDataPacket[]>(`SELECT id FROM customer_service_requests
    WHERE dining_session_id=? AND payment_order_id <=> ? AND (? IS NOT NULL OR status='pending')
    ORDER BY id DESC LIMIT 1`, [sessionId, paymentOrderId, paymentOrderId]);
  if (existing.length) return { requestId: Number(existing[0].id), created: false };
  const [result] = await c.execute<ResultSetHeader>(`INSERT INTO customer_service_requests
    (table_id,dining_session_id,payment_order_id) VALUES(?,?,?)`, [tableId,sessionId,paymentOrderId]);
  return { requestId: Number(result.insertId), created: true };
}

export function createCustomerSupportRouter(db: Pool) {
  const router = Router();
  router.post('/:tableCode/request', (req,res,next) => {
    void (async () => {
      const tableCode=z.string().trim().min(1).max(32).parse(req.params.tableCode);
      const token=req.header('authorization')?.replace(/^Bearer /,'');
      const c=await db.getConnection();
      try {
        await c.beginTransaction();
        const [tables]=await c.query<RowDataPacket[]>('SELECT id FROM restaurant_tables WHERE code=? FOR UPDATE',[tableCode]);
        if(!tables.length)throw new CustomerAccessError(404,'Không tìm thấy bàn này.');
        const tableId=Number(tables[0].id);
        const sessionId=await requireCustomerSession(c,tableId,token,true);
        const {requestId,created}=await enqueueCustomerServiceRequest(c,tableId,sessionId);
        await c.commit();
        res.set('Cache-Control','no-store').status(created ? 201 : 200).json({
          ok:true,requestId,...(created ? {} : {alreadyPending:true}),
        });
      } catch(error) {await c.rollback();throw error;} finally {c.release();}
    })().catch(next);
  });
  return router;
}
