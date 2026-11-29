import express from 'express';
import { sepayTransfer, verifySepaySignature, type SepayTransfer } from '../sepay.js';

export function createSepayWebhook(secret: string, record: (transfer: SepayTransfer) => Promise<void>) {
  const router = express.Router();
  router.post('/sepay/webhook', express.raw({ type: 'application/json', limit: '32kb', inflate: false }), async (req, res) => {
    if (!Buffer.isBuffer(req.body)) {
      res.status(415).json({ success: false });
      return;
    }
    if (!verifySepaySignature(secret, req.header('X-SePay-Timestamp') ?? '', req.header('X-SePay-Signature') ?? '', req.body)) {
      res.status(401).json({ success: false });
      return;
    }
    let json: unknown;
    try { json = JSON.parse(req.body.toString('utf8')); }
    catch { res.status(400).json({ success: false }); return; }
    const payload = sepayTransfer.safeParse(json);
    if (!payload.success) {
      res.status(400).json({ success: false });
      return;
    }
    try {
      await record(payload.data);
      res.json({ success: true });
    } catch (error) {
      console.error('SePay webhook storage failed:', (error as { code?: string }).code ?? 'UNKNOWN');
      res.status(503).json({ success: false });
    }
  });
  return router;
}

