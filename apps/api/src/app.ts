import cors from "cors";
import express from "express";
import helmet from "helmet";
import { ZodError } from "zod";
import { createContainer } from "./container.js";
import { createMenuRouter } from "./routes/menu.routes.js";
import { createOrderRouter } from "./routes/order.routes.js";
import { db } from './infrastructure/database.js';
import { CustomerAccessError } from './customer-sessions.js';
import { createCustomerSessionsRouter } from './routes/customer-sessions.routes.js';
import { readPopularItems } from './popular-items.js';
import { createChatbotRouter } from './routes/chatbot.routes.js';
import { MenuRepository } from './repositories/menu.repository.js';
import { env } from './config/env.js';
import { createCustomerSupportRouter } from './customer-support.js';
import type {Pool} from 'mysql2/promise';
import { createSepayWebhook } from './routes/payment.routes.js';
import { recordSepayTransfer, sepayConfig } from './sepay.js';
import { createCustomerPaymentsRouter } from './routes/customer-payments.routes.js';
import { InvoicePaymentError } from './invoice-payment.js';

export function createApp(database: Pool = db, sepay = sepayConfig(env.SEPAY_WEBHOOK_SECRET, env.SEPAY_BANK_ACCOUNT, env.SEPAY_BANK_CODE)) {
  const app = express();
  const container = createContainer(database);

  app.use(helmet());
  app.use(cors());
  if (sepay) app.use('/api/payments', createSepayWebhook(sepay.secret, transfer => recordSepayTransfer(database, transfer)));
  app.use(express.json({limit:'32kb'}));
  app.use((_req,res,next) => {res.set('Cache-Control','no-store');next();});

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", service: "smartres-api" });
  });

  app.use("/api/menu", createMenuRouter(container.menuController));
  app.use("/api/chatbot", createChatbotRouter(new MenuRepository(database), env.AI_SERVICE_URL));
  app.get('/api/popular-items', async (_req,res,next) => {
    try {
      res.set('Cache-Control','public, max-age=60, stale-while-revalidate=300');
      res.json(await readPopularItems(database));
    } catch (error) { next(error); }
  });
  app.use("/api/orders", createOrderRouter(container.orderController));
  app.use('/api/customer-sessions',createCustomerSessionsRouter(database));
  app.use('/api/customer-support',createCustomerSupportRouter(database));
  app.use('/api/customer-payments',createCustomerPaymentsRouter(database,sepay));
  // Customer API does not expose manual order status changes.
  app.use((_req,res) => {res.status(404).json({message:'Không tìm thấy API.'});});

  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof ZodError) {
      res.status(400).json({ message: "Dữ liệu gọi món không hợp lệ." });
      return;
    }
    if (error instanceof CustomerAccessError || error instanceof InvoicePaymentError) {res.status(error.status).json({message:error.message});return;}
    res.status(400).json({ message: 'Không thể xử lý yêu cầu. Kiểm tra bàn, món ăn hoặc kết nối máy chủ.' });
  });

  return { app, container };
}

