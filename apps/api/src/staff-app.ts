import express, { type RequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z, ZodError } from 'zod';
import type { Pool, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { createToken, readToken, verifyPassword, type Role, type AuthUser } from './auth.js';
import { readInvoice } from './invoice.js';
import { parseInvoiceSnapshot } from './invoice-storage.js';
import { openDiningSession, orderDiningSessionMatch } from './customer-sessions.js';
import {MenuError,menuInput,updateMenuInput,categoryInput,updateCategoryInput,availabilityInput,readManagedMenu,saveMenuItem,saveCategory,setMenuAvailability} from './menu-management.js';
import {readManagementOverview} from './management-overview.js';
import {readItemTimings} from './item-timing.js';
import {PromotionError,promotionInput,readPromotions,readPromotion,savePromotion,togglePromotion,evaluatePromotion} from './promotions.js';
import {DiscountCodeError,discountCodeInput,discountCodeText,readDiscountCodes,saveDiscountCode,toggleDiscountCode,findDiscountCode,validateDiscountCode} from './discount-codes.js';
import {UserManagementError,createUserInput,updateUserInput,resetPasswordInput,deleteUserInput,readEmployees,createEmployee,updateEmployee,resetEmployeePassword,deleteEmployee} from './user-management.js';
import {createChatbotRouter} from './routes/chatbot.routes.js';
import {answerManagerQuestion} from './management-chatbot.js';
import {MenuRepository} from './repositories/menu.repository.js';
import {env} from './config/env.js';
import { finishDiningSession, hasUnservedPrepaidItems, InvoicePaymentError, lockPaymentTable, paidByCustomerSepay, readLockedPaymentInvoice, settleInvoice, validatePaymentInvoice } from './invoice-payment.js';
import { createSepayPayment, readSepayPayment, sepayConfig, sepayPaymentCode } from './sepay.js';

class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
const id = z.coerce.number().int().positive();
const createOrder = z.object({ tableId: id, requestId: z.string().uuid(),
  items: z.array(z.object({ menuItemId: id, quantity: z.number().int().min(1).max(99) })).min(1).max(50) });
const adjustmentLine = z.union([
  z.object({itemId:id,quantity:z.number().int().min(1).max(99)}).strict(),
  z.object({menuItemId:id,quantity:z.number().int().min(1).max(99),served:z.boolean().default(false),note:z.string().trim().max(500).default('')}).strict(),
]);
const currentUser = (req: express.Request) => (req as express.Request & {user:AuthUser}).user;

export function createStaffApp(db: Pool, sepay = sepayConfig(env.SEPAY_WEBHOOK_SECRET, env.SEPAY_BANK_ACCOUNT, env.SEPAY_BANK_CODE)) {
  const app = express();
  app.use(helmet(), cors({origin: ['http://127.0.0.1:5178','http://localhost:5178']}), express.json({limit:'32kb'}));
  const route = (fn: RequestHandler): RequestHandler => (req,res,next) => { Promise.resolve(fn(req,res,next)).catch(next); };
  const requireRole = (...roles: Role[]): RequestHandler => route(async (req,res,next) => {
    const header = req.header('authorization') || '';
    const user = header.startsWith('Bearer ') ? readToken(header.slice(7)) : null;
    if (!user) { res.status(401).json({message:'Bạn chưa đăng nhập hoặc phiên đã hết hạn.'}); return; }
    if (!roles.includes(user.role)) { res.status(403).json({message:'Tài khoản không có quyền thực hiện thao tác này.'}); return; }
    const [accounts]=await db.query<RowDataPacket[]>('SELECT id,username,display_name AS displayName,role,session_version AS sessionVersion FROM users WHERE id=? AND is_active=1',[user.id]);
    const account=accounts[0];
    if(!account || Number(account.sessionVersion)!==(user.sessionVersion??0) || account.role!==user.role) {
      res.status(401).json({message:'Tài khoản hoặc mật khẩu đã thay đổi. Vui lòng đăng nhập lại.'});return;
    }
    (req as express.Request & {user: AuthUser}).user = {id:Number(account.id),username:account.username,displayName:account.displayName,role:account.role,sessionVersion:Number(account.sessionVersion)};
    next();
  });
  app.get('/api/health', route(async (_req,res) => { await db.query('SELECT 1'); res.json({status:'ok',storage:'mysql'}); }));
  app.post('/api/auth/login', route(async (req,res) => {
    const input = z.object({username:z.string().min(3).max(60),password:z.string().min(6).max(200)}).parse(req.body);
    const [rows] = await db.query<RowDataPacket[]>('SELECT id,username,display_name AS displayName,role,password_hash AS passwordHash,session_version AS sessionVersion FROM users WHERE username=? AND is_active=1 LIMIT 1',[input.username]);
    if (!rows[0] || !verifyPassword(input.password, rows[0].passwordHash)) throw new ApiError(401,'Tên đăng nhập hoặc mật khẩu không đúng.');
    const user = {id:Number(rows[0].id),username:rows[0].username,displayName:rows[0].displayName,role:rows[0].role as Role,sessionVersion:Number(rows[0].sessionVersion)};
    res.json({token:createToken(user),user});
  }));
  app.use('/api/staff/chatbot', requireRole('staff','manager'), createChatbotRouter(new MenuRepository(db),env.AI_SERVICE_URL,'staff',async(tableId,message,tableCode)=>{
    const text=message.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').toLowerCase();
    const explicitCode=tableCode??message.match(/\b(?:ban|table)\s*([a-z]\d{2,3})\b/i)?.[1];
    const asksAllTables=/\b(quan|nha hang|toan bo)\b/.test(text)&&/\b(?:ban|cho ngoi)\b/.test(text);
    const asksTableCounts=/\b(?:bao nhieu|co may|tong so|liet ke|ban nao|tinh hinh|thong tin|danh sach|cac ban)\b/.test(text)&&/\b(?:ban|cho ngoi)\b/.test(text);
    const asksEmptyTables=/\b(?:ban trong|cac ban trong|con trong|chua co khach)\b/.test(text);
    const asksSpecificTable=/\b(?:thong tin (?:cua )?ban|tinh trang ban|ban nay|ban [a-z]\d{2,3}|mon (?:dang goi|cua ban)|don ban nay)\b/.test(text);
    if((asksAllTables||(asksTableCounts&&!tableId))&&!explicitCode) {
      const [rows]=await db.query<RowDataPacket[]>(`SELECT code,area,seats,guests,status FROM restaurant_tables WHERE status<>'disabled' ORDER BY code`);
      const dining=rows.filter(row=>row.status==='dining');
      const available=rows.filter(row=>row.status==='available');
      const waiting=rows.filter(row=>row.status==='waiting_payment');
      const names=(list:RowDataPacket[])=>list.map(row=>String(row.code)).join(', ')||'không có';
      if(asksEmptyTables) {
        const details=available.map(row=>`${row.code} · ${row.area} · ${row.seats} chỗ`).join('; ');
        return {reply:available.length?`Hiện có ${available.length} bàn trống: ${details}.`:'Hiện không có bàn trống.',suggestions:[]};
      }
      return {reply:`Quán hiện có ${rows.length} bàn hoạt động: ${dining.length} bàn đang phục vụ (${names(dining)}), ${available.length} bàn trống (${names(available)}), ${waiting.length} bàn chờ thanh toán (${names(waiting)}).`,suggestions:[]};
    }
    if(!asksSpecificTable&&!explicitCode)return;
    let tables:RowDataPacket[];
    if(tableId) [tables]=await db.query<RowDataPacket[]>('SELECT id,code,area,seats,guests,status FROM restaurant_tables WHERE id=?',[tableId]);
    else if(explicitCode) [tables]=await db.query<RowDataPacket[]>('SELECT id,code,area,seats,guests,status FROM restaurant_tables WHERE code=?',[explicitCode]);
    else return;
    if(!tables.length)return {reply:'Không tìm thấy bàn này. Hãy kiểm tra lại mã bàn nhé.',suggestions:[]};
    const table=tables[0];
    if(!asksSpecificTable)return;
    const [items]=await db.query<RowDataPacket[]>(`SELECT i.item_name AS name,i.quantity,i.status FROM order_items i JOIN orders o ON o.id=i.order_id
      WHERE o.table_id=? AND o.payment_status='unpaid' AND o.status<>'cancelled' ORDER BY o.id,i.id LIMIT 30`,[table.id]);
    const status=({available:'đang trống',dining:'đang phục vụ',waiting_payment:'đang chờ thanh toán',disabled:'đang khóa'} as Record<string,string>)[String(table.status)]??String(table.status);
    const dishSummary=items.length?items.map(item=>`${item.quantity} × ${item.name} (${item.status})`).join(', '):'chưa có món chưa thanh toán';
    return {reply:`Bàn ${table.code} · ${table.area} · ${status} · ${table.guests}/${table.seats} khách. Món hiện tại: ${dishSummary}.`,suggestions:[]};
  }));
  app.post('/api/staff/manager-chatbot/message',requireRole('manager'),route(async(req,res)=>{
    const input=z.object({message:z.string().trim().min(1).max(400)}).strict().parse(req.body);
    res.set('Cache-Control','no-store').json(await answerManagerQuestion(db,input.message));
  }));
  app.get(['/api/staff/management/discounts','/api/v1/manager/discounts'],requireRole('manager'),route(async (_req,res)=>{
    res.set('Cache-Control','no-store').json(await readDiscountCodes(db));
  }));
  app.post(['/api/staff/management/discounts','/api/v1/manager/discounts'],requireRole('manager'),route(async (req,res)=>{
    res.status(201).json(await saveDiscountCode(db,discountCodeInput.parse(req.body)));
  }));
  app.post(['/api/staff/management/discounts/:id','/api/v1/manager/discounts/:id'],requireRole('manager'),route(async (req,res)=>{
    const {version,...fields}=z.object({version:z.number().int().positive()}).passthrough().parse(req.body);
    res.json(await saveDiscountCode(db,discountCodeInput.parse(fields),id.parse(req.params.id),version));
  }));
  app.post(['/api/staff/management/discounts/:id/status','/api/v1/manager/discounts/:id/status'],requireRole('manager'),route(async (req,res)=>{
    const input=z.object({version:z.number().int().positive(),isActive:z.boolean()}).strict().parse(req.body);
    res.json(await toggleDiscountCode(db,id.parse(req.params.id),input.version,input.isActive));
  }));
  app.post(['/api/staff/tables/:id/discount-code/search','/api/v1/cashier/discounts/search'],requireRole('cashier','manager'),route(async(req,res)=>{
    const tableId=id.parse(req.params.id??req.body.tableId);
    const code=discountCodeText.parse(req.body.discountCode);
    const c=await db.getConnection();
    try {
      await c.beginTransaction();
      const [tables]=await c.query<RowDataPacket[]>('SELECT status FROM restaurant_tables WHERE id=?',[tableId]);
      if(!['dining','waiting_payment'].includes(tables[0]?.status))throw new ApiError(409,'Bàn chưa có hóa đơn đang mở.');
      const invoice=await readInvoice(c,tableId);
      if(!invoice)throw new ApiError(409,'Bàn chưa có hóa đơn đang mở.');
      const discount=await findDiscountCode(c,code);
      if(!discount){
        const [vouchers]=await c.query<RowDataPacket[]>(`SELECT percentage,min_amount,is_active,
          (starts_at IS NULL OR starts_at<=CURRENT_TIMESTAMP) AND (ends_at IS NULL OR ends_at>=CURRENT_TIMESTAMP) AS inPeriod
          FROM cashier_vouchers WHERE code=? FOR SHARE`,[code]);
        const old=vouchers[0];
        if(old){
          if(!old.is_active)throw new DiscountCodeError(409,'Mã bị khóa.');
          if(!old.inPeriod)throw new DiscountCodeError(409,'Mã hết hạn hoặc chưa đến ngày áp dụng.');
          if(invoice.subtotalAmount<Number(old.min_amount))throw new DiscountCodeError(409,'Đơn chưa đủ giá trị tối thiểu.');
          await c.commit();
          res.set('Cache-Control','no-store').json({discount:{kind:'voucher',discountName:`Voucher ${code}`,discountCode:code,discountType:'percentage',discountPercent:Number(old.percentage),remainingQuantity:null,
            discountAmount:Math.min(invoice.subtotalAmount,Math.round(invoice.subtotalAmount*Number(old.percentage)/100))}});return;
        }
      }
      const result=validateDiscountCode(discount,invoice.subtotalAmount);
      if(!result.applicable)throw new DiscountCodeError(409,result.reason!);
      await c.commit();
      res.set('Cache-Control','no-store').json({discount:{...discount,kind:'discount_code',discountAmount:result.discountAmount}});
    } catch(error){await c.rollback();throw error;}finally{c.release();}
  }));
  app.get('/api/staff/management/promotions',requireRole('manager'),route(async (_req,res)=>{
    res.set('Cache-Control','no-store').json({promotions:await readPromotions(db)});
  }));
  app.post('/api/staff/management/promotions',requireRole('manager'),route(async (req,res)=>{
    res.status(201).json(await savePromotion(db,promotionInput.parse(req.body)));
  }));
  app.post('/api/staff/management/promotions/:id',requireRole('manager'),route(async (req,res)=>{
    const {version,...fields}=z.object({version:z.number().int().positive()}).passthrough().parse(req.body);
    res.json(await savePromotion(db,promotionInput.parse(fields),id.parse(req.params.id),version));
  }));
  app.post('/api/staff/management/promotions/:id/status',requireRole('manager'),route(async (req,res)=>{
    const input=z.object({version:z.number().int().positive(),isActive:z.boolean()}).strict().parse(req.body);
    res.json(await togglePromotion(db,id.parse(req.params.id),input.version,input.isActive));
  }));
  app.get('/api/staff/management/users',requireRole('manager'),route(async (_req,res)=>{
    res.set('Cache-Control','no-store').json(await readEmployees(db));
  }));
  app.post('/api/staff/management/users',requireRole('manager'),route(async (req,res)=>{
    res.status(201).json(await createEmployee(db,createUserInput.parse(req.body)));
  }));
  app.post('/api/staff/management/users/:id',requireRole('manager'),route(async (req,res)=>{
    res.json(await updateEmployee(db,id.parse(req.params.id),updateUserInput.parse(req.body)));
  }));
  app.post('/api/staff/management/users/:id/password',requireRole('manager'),route(async (req,res)=>{
    res.json(await resetEmployeePassword(db,id.parse(req.params.id),resetPasswordInput.parse(req.body)));
  }));
  app.post('/api/staff/management/users/:id/delete',requireRole('manager'),route(async (req,res)=>{
    res.json(await deleteEmployee(db,id.parse(req.params.id),deleteUserInput.parse(req.body)));
  }));
  app.get('/api/staff/management/menu',requireRole('manager'),route(async (_req,res)=>{
    res.set('Cache-Control','no-store').json(await readManagedMenu(db));
  }));
  app.post('/api/staff/management/menu/images',requireRole('manager'),express.raw({type:['image/jpeg','image/png','image/webp'],limit:'5mb'}),route(async(req,res)=>{
    if(!Buffer.isBuffer(req.body)||req.body.length===0)throw new ApiError(400,'Hãy chọn một ảnh hợp lệ.');
    const bytes=req.body as Buffer;
    const isJpeg=bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff;
    const isPng=bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
    const isWebp=bytes.length>=12&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
    const extension=isJpeg?'jpg':isPng?'png':isWebp?'webp':null;
    if(!extension)throw new ApiError(400,'Ảnh chỉ hỗ trợ JPG, PNG hoặc WEBP.');
    const directory=fileURLToPath(new URL('../../../apps/web/public/menu/',import.meta.url));
    const filename=`menu-${randomUUID()}.${extension}`;
    await mkdir(directory,{recursive:true});
    await writeFile(join(directory,filename),bytes,{flag:'wx'});
    res.status(201).json({imageUrl:`/menu/${filename}`});
  }));
  app.get('/api/staff/management/item-timings',requireRole('manager'),route(async (req,res)=>{
    res.set('Cache-Control','no-store').json(await readItemTimings(db,req.query));
  }));
  app.get('/api/staff/management/overview',requireRole('manager'),route(async (req,res)=>{
    res.set('Cache-Control','no-store').json(await readManagementOverview(db,req.query));
  }));
  app.post('/api/staff/management/menu',requireRole('manager'),route(async (req,res)=>{
    res.status(201).json(await saveMenuItem(db,currentUser(req),menuInput.parse(req.body)));
  }));
  app.post('/api/staff/management/menu/:id',requireRole('manager'),route(async (req,res)=>{
    res.json(await saveMenuItem(db,currentUser(req),updateMenuInput.parse(req.body),id.parse(req.params.id)));
  }));
  app.post('/api/staff/management/menu/:id/availability',requireRole('manager'),route(async (req,res)=>{
    res.json(await setMenuAvailability(db,currentUser(req),id.parse(req.params.id),availabilityInput.parse(req.body)));
  }));
  app.post('/api/staff/management/categories',requireRole('manager'),route(async (req,res)=>{
    res.status(201).json(await saveCategory(db,currentUser(req),categoryInput.parse(req.body)));
  }));
  app.post('/api/staff/management/categories/:id',requireRole('manager'),route(async (req,res)=>{
    res.json(await saveCategory(db,currentUser(req),updateCategoryInput.parse(req.body),id.parse(req.params.id)));
  }));
  app.get('/api/staff/snapshot', requireRole('staff','kitchen','manager','cashier'), route(async (_req,res) => {
    const c = await db.getConnection();
    try {
      await c.beginTransaction();
      const [tables] = await c.query<RowDataPacket[]>('SELECT id,code,area,seats,guests,status FROM restaurant_tables WHERE status <> "disabled" ORDER BY code');
      const [menu] = await c.query<RowDataPacket[]>(`SELECT m.id,m.name,m.description,m.emoji,m.image_url AS imageUrl,m.price,m.is_available AS available,c.name AS category
        FROM menu_items m JOIN categories c ON c.id=m.category_id ORDER BY c.sort_order,m.id`);
      const [items] = await c.query<RowDataPacket[]>(`SELECT i.id,t.code AS tableCode,i.item_name AS name,i.quantity,i.status,
        i.unit_price AS unitPrice,i.note,o.customer_note AS customerNote,o.order_code AS orderCode,o.created_at AS createdAt
        FROM order_items i JOIN orders o ON o.id=i.order_id JOIN restaurant_tables t ON t.id=o.table_id
        LEFT JOIN dining_sessions s ON ${orderDiningSessionMatch}
        WHERE o.status <> 'cancelled' AND (o.payment_status='unpaid'
          OR (o.payment_status='paid' AND i.status<>'served'
            AND ((s.id IS NOT NULL AND s.revoked_at IS NULL) OR ${paidByCustomerSepay}))) ORDER BY i.id DESC`);
      const [supportRequests]=await c.query<RowDataPacket[]>(`SELECT r.id,t.code AS tableCode,t.name AS tableName,r.requested_at AS requestedAt,
        r.payment_order_id IS NOT NULL AS cashPayment
        FROM customer_service_requests r JOIN restaurant_tables t ON t.id=r.table_id
        LEFT JOIN orders payment_order ON payment_order.id=r.payment_order_id AND payment_order.table_id=r.table_id
        WHERE r.status='pending' AND (r.payment_order_id IS NULL
          OR (payment_order.payment_status='unpaid' AND payment_order.status<>'cancelled'))
        ORDER BY r.requested_at,r.id`);
      await c.commit();
      res.json({tables,menu:menu.map(m=>({...m,price:Number(m.price),available:Boolean(m.available)})),items,supportRequests:supportRequests.map(request=>({...request,id:Number(request.id),cashPayment:Boolean(request.cashPayment)}))});
    } catch(e) { await c.rollback(); throw e; } finally { c.release(); }
  }));
  app.post('/api/staff/support-requests/:id/acknowledge',requireRole('staff','manager','cashier'),route(async(req,res)=>{
    const requestId=id.parse(req.params.id);
    const [result]=await db.execute<ResultSetHeader>(`UPDATE customer_service_requests SET status='acknowledged',acknowledged_at=CURRENT_TIMESTAMP
      WHERE id=? AND status='pending'`,[requestId]);
    if(!result.affectedRows) {
      const [existing]=await db.query<RowDataPacket[]>('SELECT id FROM customer_service_requests WHERE id=?',[requestId]);
      if(!existing.length)throw new ApiError(404,'Không tìm thấy yêu cầu gọi nhân viên.');
    }
    res.json({ok:true});
  }));
  app.get('/api/staff/tables/:id/details', requireRole('staff','manager'), route(async (req,res) => {
    const c=await db.getConnection();
    try {
      await c.beginTransaction();
      const [tables]=await c.query<RowDataPacket[]>('SELECT id,code,area,seats,guests,status FROM restaurant_tables WHERE id=? FOR UPDATE',[id.parse(req.params.id)]);
      if (!tables.length) throw new ApiError(404,'Không tìm thấy bàn.');
      const table=tables[0];
      const [rows]=await c.query<RowDataPacket[]>(`SELECT i.id,i.item_name AS name,i.quantity,i.unit_price AS unitPrice,i.status,i.note,o.customer_note AS customerNote,
        o.order_code AS orderCode,o.created_at AS createdAt,o.payment_status AS paymentStatus
        FROM order_items i JOIN orders o ON o.id=i.order_id LEFT JOIN dining_sessions s ON ${orderDiningSessionMatch}
        WHERE o.table_id=? AND (o.payment_status='unpaid' OR (s.id IS NOT NULL AND s.revoked_at IS NULL))
          AND o.status<>'cancelled' AND ? IN ('dining','waiting_payment')
        ORDER BY o.id,i.id`,[table.id,table.status]);
      const items=rows.map(i=>({...i,paymentStatus:String(i.paymentStatus),quantity:Number(i.quantity),unitPrice:Number(i.unitPrice),lineTotal:Number(i.quantity)*Number(i.unitPrice)}));
      await c.commit();
      const subtotalAmount=items.reduce((total,i)=>total+(i.paymentStatus==='unpaid' ? i.lineTotal : 0),0);
      res.set('Cache-Control','no-store').json({table,items,subtotalAmount});
    } catch(e) {await c.rollback();throw e;} finally {c.release();}
  }));
  app.post('/api/staff/tables/:id/finish-visit', requireRole('staff','manager'), route(async (req,res) => {
    const tableId=id.parse(req.params.id);
    const c=await db.getConnection();
    try {
      await c.beginTransaction();
      if (await lockPaymentTable(c,tableId) !== 'dining') throw new ApiError(409,'Bàn chưa có lượt ăn đang phục vụ.');
      const [orders] = await c.query<RowDataPacket[]>(`SELECT
        EXISTS(SELECT 1 FROM orders WHERE table_id=? AND status<>'cancelled' AND payment_status='unpaid') AS unpaid,
        EXISTS(SELECT 1 FROM orders o JOIN dining_sessions s ON ${orderDiningSessionMatch}
          WHERE o.table_id=? AND o.status<>'cancelled' AND o.payment_status='paid' AND s.revoked_at IS NULL) AS paid`,
      [tableId,tableId]);
      if (!orders[0].paid || orders[0].unpaid || await hasUnservedPrepaidItems(c,tableId)) {
        throw new ApiError(409,'Chỉ kết thúc lượt sau khi tất cả món đã được thanh toán và phục vụ.');
      }
      await finishDiningSession(c,tableId);
      await c.commit();
      res.json({ok:true});
    } catch(e) {await c.rollback();throw e;} finally {c.release();}
  }));
  app.post('/api/staff/tables/:id/seat', requireRole('staff','manager'), route(async (req,res) => {
    const tableId=id.parse(req.params.id), guests=z.number().int().min(1).max(99).parse(req.body.guests);
    const c = await db.getConnection();
    try {
      await c.beginTransaction();
      const [result]=await c.execute<ResultSetHeader>(`UPDATE restaurant_tables SET status='dining',guests=?,seated_at=CURRENT_TIMESTAMP
        WHERE id=? AND status='available'`, [guests,tableId]);
      if (!result.affectedRows) throw new ApiError(409,'Bàn không còn trống hoặc không tồn tại.');
      const customerSession = await openDiningSession(c,tableId);
      await c.commit();
      res.json({ok:true,customerSession});
    } catch(e) {await c.rollback();throw e;} finally {c.release();}
  }));
  app.post('/api/staff/tables/:id/request-payment', requireRole('staff','manager'), route(async (req,res) => {
    const tableId = id.parse(req.params.id);
    const c = await db.getConnection();
    try {
      await c.beginTransaction();
      const [tables] = await c.query<RowDataPacket[]>('SELECT status FROM restaurant_tables WHERE id=? FOR UPDATE',[tableId]);
      if (tables[0]?.status !== 'dining') throw new ApiError(409,'Bàn không ở trạng thái đang phục vụ.');
      const [orders] = await c.query<RowDataPacket[]>(`SELECT id FROM orders
        WHERE table_id=? AND payment_status='unpaid' AND status<>'cancelled' LIMIT 1`,[tableId]);
      if (!orders.length) throw new ApiError(409,'Bàn chưa có đơn hàng chưa thanh toán.');
      await c.execute(`UPDATE restaurant_tables SET status='waiting_payment' WHERE id=? AND status='dining'`,[tableId]);
      await c.commit();
      res.json({ok:true});
    } catch(e) { await c.rollback(); throw e; } finally { c.release(); }
  }));
  app.get('/api/staff/cashier/tables', requireRole('staff','cashier','manager'), route(async (_req,res) => {
    const [tables] = await db.query<RowDataPacket[]>(`SELECT t.id AS tableId,t.code AS tableCode,t.area,t.seats,t.guests,t.status,
      t.seated_at AS openedAt,bill.firstOrderId IS NOT NULL AS hasInvoice,
      t.status='waiting_payment' AND bill.firstOrderId IS NOT NULL AND (
        NOT EXISTS(SELECT 1 FROM sepay_payment_intents p WHERE p.first_order_id=bill.firstOrderId
          AND p.customer_session_id IS NOT NULL AND p.receipt_id IS NULL AND p.review_reason IS NULL AND p.expires_at>NOW())
        OR EXISTS(SELECT 1 FROM customer_service_requests r WHERE r.payment_order_id=bill.firstOrderId AND r.table_id=t.id)
      ) AS paymentRequested
      FROM restaurant_tables t LEFT JOIN (
        SELECT table_id,MIN(id) AS firstOrderId FROM orders
        WHERE payment_status='unpaid' AND status<>'cancelled' GROUP BY table_id
      ) bill ON bill.table_id=t.id WHERE t.status<>'disabled' ORDER BY t.code`);
    res.json({tables:tables.map(t=>({...t,tableId:Number(t.tableId),seats:Number(t.seats),guests:Number(t.guests),
      hasInvoice:Boolean(t.hasInvoice),paymentRequested:Boolean(t.paymentRequested)}))});
  }));
  app.get('/api/staff/cashier', requireRole('staff','cashier','manager'), route(async (_req,res) => {
    const c=await db.getConnection();
    try {
      await c.beginTransaction();
      const [tables]=await c.query<RowDataPacket[]>("SELECT id FROM restaurant_tables WHERE status='waiting_payment' ORDER BY code");
      const rows=[];
      for (const table of tables) {
        const bill=await readInvoice(c,Number(table.id));
        if (bill) rows.push({invoiceCode:bill.invoiceCode,tableId:bill.tableId,tableCode:bill.tableCode,guests:bill.guests,openedAt:bill.openedAt,
          orderCount:bill.orderCodes.length,pendingItems:bill.pendingItems,totalAmount:bill.totalAmount,
          subtotalAmount:bill.subtotalAmount,discountAmount:bill.discountAmount});
      }
      await c.commit();
      res.json({tables:rows});
    } catch(e) {await c.rollback();throw e;} finally {c.release();}
  }));
  app.get('/api/staff/tables/:id/invoice', requireRole('staff','cashier','manager'), route(async (req,res) => {
    const tableId = id.parse(req.params.id);
    const c = await db.getConnection();
    try {
      await c.beginTransaction();
      const [tables] = await c.query<RowDataPacket[]>('SELECT status FROM restaurant_tables WHERE id=? FOR UPDATE',[tableId]);
      if (!['dining','waiting_payment'].includes(tables[0]?.status)) throw new ApiError(409,'Bàn không còn đang phục vụ hoặc chờ thanh toán.');
      const invoice = await readInvoice(c,tableId);
      if (!invoice) throw new ApiError(409,'Bàn không còn hóa đơn chưa thanh toán.');
      await c.commit();
      res.json({invoice:{...invoice,sepayEnabled:Boolean(sepay && ['cashier','manager'].includes(currentUser(req).role))}});
    } catch(e) { await c.rollback(); throw e; } finally { c.release(); }
  }));
  app.get('/api/staff/cashier/menu', requireRole('cashier','manager'), route(async (_req,res) => {
    const [rows] = await db.query<RowDataPacket[]>(`SELECT id,name,price FROM menu_items WHERE is_available=1 ORDER BY name`);
    res.json({items:rows.map(i=>({...i,price:Number(i.price)}))});
  }));
  app.post('/api/staff/tables/:id/invoice', requireRole('cashier','manager'), route(async (req,res) => {
    const tableId = id.parse(req.params.id);
    const input = z.object({version:z.string().length(64),items:z.array(adjustmentLine).min(1).max(200),reason:z.string().trim().max(500).default('Điều chỉnh hóa đơn')}).parse(req.body);
    const c = await db.getConnection();
    try {
      await c.beginTransaction();
      const [tables] = await c.query<RowDataPacket[]>('SELECT status FROM restaurant_tables WHERE id=? FOR UPDATE',[tableId]);
      if (!['dining','waiting_payment'].includes(tables[0]?.status)) throw new ApiError(409,'Chỉ được sửa hóa đơn chưa thanh toán.');
      const [orders] = await c.query<RowDataPacket[]>(`SELECT id FROM orders WHERE table_id=? AND payment_status='unpaid' AND status<>'cancelled' ORDER BY id FOR UPDATE`,[tableId]);
      await c.query(`SELECT i.id FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.table_id=? AND o.payment_status='unpaid' AND o.status<>'cancelled' FOR UPDATE`,[tableId]);
      const before = await readInvoice(c,tableId);
      if (!before || !orders.length) throw new ApiError(409,'Không còn hóa đơn để chỉnh sửa.');
      if (before.version !== input.version) throw new ApiError(409,'Hóa đơn đã thay đổi trên thiết bị khác. Đóng và mở lại chi tiết để tải bản mới.');
      const previous = new Map(before.items.map(i=>[Number(i.id),i]));
      const retained = new Set<number>();
      for (const line of input.items) {
        if ('itemId' in line) {
          if (!previous.has(line.itemId) || retained.has(line.itemId)) throw new ApiError(400,'Món không thuộc hóa đơn hoặc bị trùng.');
          retained.add(line.itemId);
          // Existing line prices and preparation status remain at their recorded values.
          await c.execute('UPDATE order_items SET quantity=? WHERE id=?',[line.quantity,line.itemId]);
        } else {
          const [menu] = await c.query<RowDataPacket[]>('SELECT name,price,is_available FROM menu_items WHERE id=? FOR SHARE',[line.menuItemId]);
          if (!menu[0]?.is_available) throw new ApiError(409,'Món thêm đã hết hoặc không còn trong thực đơn.');
          await c.execute(`INSERT INTO order_items(order_id,menu_item_id,item_name,quantity,unit_price,status,served_at,note)
            VALUES(?,?,?,?,?,?,IF(?=1,CURRENT_TIMESTAMP,NULL),?)`,[orders[0].id,line.menuItemId,menu[0].name,line.quantity,menu[0].price,line.served?'served':'preparing',line.served?1:0,line.note||null]);
        }
      }
      for (const item of before.items) {
        if (!retained.has(Number(item.id))) await c.execute('DELETE FROM order_items WHERE id=?',[item.id]);
      }
      for (const order of orders) {
        await c.execute('UPDATE orders SET total_amount=(SELECT COALESCE(SUM(quantity*unit_price),0) FROM order_items WHERE order_id=?) WHERE id=?',[order.id,order.id]);
      }
      const invoice = (await readInvoice(c,tableId))!;
      if (invoice.version !== before.version) {
        await c.execute(`INSERT INTO invoice_adjustments(invoice_code,table_id,actor_name,reason,before_snapshot,after_snapshot) VALUES(?,?,?,?,?,?)`,
          [invoice.invoiceCode,tableId,currentUser(req).displayName,input.reason || 'Điều chỉnh hóa đơn',JSON.stringify(before),JSON.stringify(invoice)]);
      }
      await c.commit();
      res.json({invoice});
    } catch(e) { await c.rollback(); throw e; } finally { c.release(); }
  }));
  app.get('/api/staff/cashier/history', requireRole('staff','cashier','manager'), route(async (req,res) => {
    const input=z.object({q:z.string().trim().max(100).default(''),offset:z.coerce.number().int().min(0).default(0),limit:z.coerce.number().int().min(1).max(50).default(30),discounted:z.enum(['true','false']).default('false')}).parse(req.query);
    const filter='%'+input.q.replace(/[\\%_]/g,'\\$&')+'%';
    const discountAmount="COALESCE(CAST(JSON_UNQUOTE(JSON_EXTRACT(snapshot,'$.discountAmount')) AS DECIMAL(12,2)),0)";
    const where=`WHERE (invoice_code LIKE ? OR table_code LIKE ?) ${input.discounted==='true'?`AND ${discountAmount}>0`:''}`;
    const [rows]=await db.query<RowDataPacket[]>(`SELECT id AS historyId,invoice_code AS invoiceCode,table_code AS tableCode,total_amount AS totalAmount,
      payment_method AS paymentMethod,paid_at AS paidAt,cashier_name AS cashierName,
      ${discountAmount} AS discountAmount,JSON_UNQUOTE(JSON_EXTRACT(snapshot,'$.promotionName')) AS promotionName,
      JSON_UNQUOTE(JSON_EXTRACT(snapshot,'$.discountName')) AS discountName,JSON_UNQUOTE(JSON_EXTRACT(snapshot,'$.discountCode')) AS discountCode,
      JSON_UNQUOTE(JSON_EXTRACT(snapshot,'$.voucherCode')) AS voucherCode
      FROM cashier_invoices ${where} ORDER BY paid_at DESC,id DESC LIMIT ? OFFSET ?`,[filter,filter,input.limit,input.offset]);
    const [counts]=await db.query<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM cashier_invoices ${where}`,[filter,filter]);
    res.json({invoices:rows.map(r=>({...r,totalAmount:Number(r.totalAmount),discountAmount:Number(r.discountAmount),discountName:r.discountName==='null'?null:r.discountName,discountCode:r.discountCode==='null'?null:r.discountCode,promotionName:r.promotionName==='null'?null:r.promotionName,voucherCode:r.voucherCode==='null'?null:r.voucherCode})),total:Number(counts[0].total),offset:input.offset,limit:input.limit});
  }));
  app.get('/api/staff/tables/:id/promotions',requireRole('cashier','manager'),route(async (req,res)=>{
    const c=await db.getConnection();
    try {
      await c.beginTransaction();
      const tableId=id.parse(req.params.id);
      const [tables]=await c.query<RowDataPacket[]>('SELECT status FROM restaurant_tables WHERE id=?',[tableId]);
      if(!['dining','waiting_payment'].includes(tables[0]?.status))throw new ApiError(409,'Bàn chưa có hóa đơn đang mở.');
      const invoice=await readInvoice(c,tableId);
      if(!invoice)throw new ApiError(409,'Bàn chưa có hóa đơn đang mở.');
      const promotions=(await readPromotions(c,true)).flatMap(p=>{
        const result=evaluatePromotion({subtotalAmount:invoice.subtotalAmount,paymentStatus:'unpaid'},p);
        return result.applicable?[{...p,discountAmount:result.discountAmount}]:[];
      });
      await c.commit();res.set('Cache-Control','no-store').json({promotions});
    } catch(error){await c.rollback();throw error;} finally{c.release();}
  }));
  app.post('/api/staff/tables/:id/discount', requireRole('cashier','manager'), route(async (req,res) => {
    const tableId=id.parse(req.params.id);
    const input=z.discriminatedUnion('mode',[
      z.object({mode:z.literal('none'),version:z.string().length(64)}).strict(),
      z.object({mode:z.literal('manual'),version:z.string().length(64),percentage:z.number().min(0).max(100).multipleOf(0.01)}).strict(),
      z.object({mode:z.literal('voucher'),version:z.string().length(64),code:z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{1,40}$/)}).strict(),
      z.object({mode:z.literal('promotion'),version:z.string().length(64),promotionId:id}).strict(),
      z.object({mode:z.literal('discount_code'),version:z.string().length(64),code:discountCodeText}).strict(),
    ]).parse(req.body);
    const c=await db.getConnection();
    try {
      await c.beginTransaction();
      const [tables]=await c.query<RowDataPacket[]>('SELECT status FROM restaurant_tables WHERE id=? FOR UPDATE',[tableId]);
      if (!['dining','waiting_payment'].includes(tables[0]?.status)) throw new ApiError(409,'Chỉ áp dụng giảm giá cho hóa đơn chưa thanh toán.');
      const [orders]=await c.query<RowDataPacket[]>(`SELECT id FROM orders WHERE table_id=? AND payment_status='unpaid' AND status<>'cancelled' ORDER BY id FOR UPDATE`,[tableId]);
      const before=await readInvoice(c,tableId);
      if (!before || !orders.length) throw new ApiError(409,'Không còn hóa đơn chờ thanh toán.');
      if (before.version!==input.version) throw new ApiError(409,'Hóa đơn đã thay đổi. Vui lòng tải lại trước khi áp dụng giảm giá.');
      // Do not DELETE absent selections: InnoDB gap locks can deadlock two new bills.
      // The parent order is already locked, so this existence check is safe per bill.
      const clearSelection=async(storage:'invoice_discount_codes'|'invoice_promotions'|'invoice_discounts')=>{
        const [selected]=await c.query<RowDataPacket[]>(`SELECT first_order_id FROM ${storage} WHERE first_order_id=?`,[orders[0].id]);
        if(selected.length)await c.execute(`DELETE FROM ${storage} WHERE first_order_id=?`,[orders[0].id]);
      };
      await clearSelection('invoice_discount_codes');
      await clearSelection('invoice_promotions');
      if(input.mode==='discount_code') {
        const discount=await findDiscountCode(c,input.code);
        const result=validateDiscountCode(discount,before.subtotalAmount);
        if(!result.applicable)throw new DiscountCodeError(409,result.reason!);
        await clearSelection('invoice_discounts');
        await c.execute('INSERT INTO invoice_discount_codes(first_order_id,discount_id) VALUES(?,?)',[orders[0].id,discount!.id]);
      } else if(input.mode==='promotion') {
        const promotion=await readPromotion(c,input.promotionId);
        if(!promotion)throw new ApiError(404,'Không tìm thấy chương trình.');
        const eligibility=evaluatePromotion({subtotalAmount:before.subtotalAmount,paymentStatus:'unpaid'},promotion);
        if(!eligibility.applicable)throw new ApiError(409,eligibility.reason!);
        await clearSelection('invoice_discounts');
        await c.execute('INSERT INTO invoice_promotions(first_order_id,promotion_id) VALUES(?,?)',[orders[0].id,input.promotionId]);
      } else if (input.mode==='none' || (input.mode==='manual' && input.percentage===0)) {
        await clearSelection('invoice_discounts');
      } else {
        await c.execute(`INSERT INTO invoice_discounts(first_order_id,mode,percentage,voucher_code) VALUES(?,?,?,?)
          ON DUPLICATE KEY UPDATE mode=VALUES(mode),percentage=VALUES(percentage),voucher_code=VALUES(voucher_code)`,
          [orders[0].id,input.mode,input.mode==='manual'?input.percentage:0,input.mode==='voucher'?input.code:null]);
      }
      const invoice=(await readInvoice(c,tableId))!;
      if (invoice.discountError) throw new ApiError(409,invoice.discountError);
      if (invoice.version!==before.version) await c.execute(`INSERT INTO invoice_adjustments(invoice_code,table_id,actor_name,reason,before_snapshot,after_snapshot) VALUES(?,?,?,?,?,?)`,
        [invoice.invoiceCode,tableId,currentUser(req).displayName,'Cập nhật giảm giá',JSON.stringify(before),JSON.stringify(invoice)]);
      await c.commit();
      res.json({invoice});
    } catch(e) {await c.rollback();throw e;} finally {c.release();}
  }));
  app.get('/api/staff/cashier/history/:id', requireRole('staff','cashier','manager'), route(async (req,res) => {
    const [rows]=await db.query<RowDataPacket[]>('SELECT id,snapshot FROM cashier_invoices WHERE id=?',[id.parse(req.params.id)]);
    if (!rows.length) throw new ApiError(404,'Không tìm thấy hóa đơn đã lưu.');
    res.json({invoice:{...parseInvoiceSnapshot(rows[0].snapshot),historyId:Number(rows[0].id)}});
  }));
  app.post('/api/staff/tables/:id/sepay', requireRole('cashier','manager'), route(async (req,res) => {
    if (!sepay) throw new ApiError(503,'Chưa cấu hình thanh toán SePay.');
    const tableId = id.parse(req.params.id);
    const input = z.object({version:z.string().length(64),confirmUnserved:z.boolean().default(false)}).strict().parse(req.body);
    const payment = await createSepayPayment(db,sepay,tableId,{...input,cashierName:currentUser(req).displayName});
    res.set('Cache-Control','no-store').json({payment});
  }));
  app.get('/api/staff/tables/:id/sepay/:code', requireRole('cashier','manager'), route(async (req,res) => {
    const payment = await readSepayPayment(db,id.parse(req.params.id),sepayPaymentCode.parse(req.params.code));
    res.set('Cache-Control','no-store').json(payment);
  }));
  app.post(['/api/staff/tables/:id/pay','/api/v1/orders/pay'], requireRole('staff','cashier','manager'), route(async (req,res) => {
    const tableId = id.parse(req.params.id??req.body.tableId);
    const method = z.enum(['cash','bank_transfer','card']).parse(req.body.paymentMethod);
    const confirmUnserved = z.boolean().default(false).parse(req.body.confirmUnserved);
    const version = z.string().length(64).optional().parse(req.body.version);
    const orderCodes = z.array(z.string()).optional().parse(req.body.orderCodes);
    const c = await db.getConnection();
    try {
      await c.beginTransaction();
      const status = await lockPaymentTable(c,tableId);
      const bill = await readLockedPaymentInvoice(c,tableId,status);
      if (!bill) throw new ApiError(409,'Bàn không còn hóa đơn chưa thanh toán.');
      validatePaymentInvoice(bill,{version,orderCodes,confirmUnserved});
      const receipt = await settleInvoice(c,bill,{method,cashierName:currentUser(req).displayName});
      await c.commit();
      res.json({ok:true,tableId,paymentMethod:method,totalAmount:receipt.totalAmount,invoice:receipt});
    } catch(e) { await c.rollback(); throw e; } finally { c.release(); }
  }));
  app.post('/api/staff/orders', requireRole('staff','manager'), route(async (req,res) => {
    const input=createOrder.parse(req.body);
    input.items.sort((a,b)=>a.menuItemId-b.menuItemId);
    if(new Set(input.items.map(i=>i.menuItemId)).size!==input.items.length) throw new ApiError(400,'Mã món bị trùng.');
    const hash=createHash('sha256').update(JSON.stringify({tableId:input.tableId,items:input.items})).digest('hex');
    const c=await db.getConnection();
    try {
      await c.beginTransaction();
      const [tables]=await c.query<RowDataPacket[]>('SELECT status FROM restaurant_tables WHERE id=? FOR UPDATE',[input.tableId]);
      const [previous]=await c.query<RowDataPacket[]>('SELECT order_code AS orderCode,total_amount AS totalAmount,request_hash FROM orders WHERE request_id=?',[input.requestId]);
      if(previous.length) {
        if(previous[0].request_hash!==hash) throw new ApiError(409,'Yêu cầu đã được dùng cho giỏ khác.');
        await c.commit(); res.json({orderCode:previous[0].orderCode,totalAmount:Number(previous[0].totalAmount)}); return;
      }
      if(tables[0]?.status!=='dining') throw new ApiError(409,'Hãy nhận bàn trước khi gọi món; bàn chờ thanh toán không nhận thêm món.');
      const lines=[]; let total=0;
      for(const item of input.items) {
        const [rows]=await c.query<RowDataPacket[]>('SELECT name,price,is_available FROM menu_items WHERE id=? FOR SHARE',[item.menuItemId]);
        if(!rows[0]?.is_available) throw new ApiError(409,'Một món đã hết hoặc không tồn tại. Tải lại menu.');
        const price=Number(rows[0].price); total+=price*item.quantity;
        lines.push({...item,name:rows[0].name,price});
      }
      const code=`SR-${randomUUID()}`;
      const [order]=await c.execute<ResultSetHeader>('INSERT INTO orders(order_code,request_id,request_hash,table_id,total_amount) VALUES(?,?,?,?,?)', [code,input.requestId,hash,input.tableId,total]);
      await c.execute(`UPDATE orders SET dining_session_id=(SELECT id FROM dining_sessions WHERE table_id=? AND revoked_at IS NULL AND expires_at>NOW() ORDER BY created_at DESC LIMIT 1) WHERE id=?`,[input.tableId,order.insertId]);
      for(const line of lines) await c.execute('INSERT INTO order_items(order_id,menu_item_id,item_name,quantity,unit_price) VALUES(?,?,?,?,?)',[order.insertId,line.menuItemId,line.name,line.quantity,line.price]);
      await c.commit(); res.status(201).json({orderCode:code,totalAmount:total});
    } catch(e) {await c.rollback(); throw e;} finally {c.release();}
  }));
  app.post('/api/staff/items/:id/kitchen', requireRole('kitchen','manager'), route(async (req,res) => {
    const itemId=id.parse(req.params.id);
    const status=z.enum(['cooking','completed']).parse(req.body.status);
    const previous=status==='cooking'?'preparing':'cooking';
    // Cập nhật có điều kiện: hai thiết bị không thể đưa món lùi trạng thái.
    const [result]=await db.execute<ResultSetHeader>(`UPDATE order_items i JOIN orders o ON o.id=i.order_id
      LEFT JOIN dining_sessions s ON ${orderDiningSessionMatch}
      SET i.status=?,
        i.cooking_started_at=IF(?='cooking',COALESCE(i.cooking_started_at,CURRENT_TIMESTAMP),i.cooking_started_at),
        i.completed_at=IF(?='completed',COALESCE(i.completed_at,CURRENT_TIMESTAMP),i.completed_at)
      WHERE i.id=? AND i.status=? AND o.status<>'cancelled'
      AND (o.payment_status='unpaid' OR (o.payment_status='paid'
        AND ((s.id IS NOT NULL AND s.revoked_at IS NULL) OR ${paidByCustomerSepay})))`,[status,status,status,itemId,previous]);
    if(!result.affectedRows) {
      const [rows]=await db.query<RowDataPacket[]>(`SELECT i.status FROM order_items i JOIN orders o ON o.id=i.order_id
        LEFT JOIN dining_sessions s ON ${orderDiningSessionMatch} WHERE i.id=? AND o.status<>'cancelled'
        AND (o.payment_status='unpaid' OR (o.payment_status='paid'
          AND ((s.id IS NOT NULL AND s.revoked_at IS NULL) OR ${paidByCustomerSepay})))`,[itemId]);
      if(rows[0]?.status!==status) throw new ApiError(409,'Món đã đổi trạng thái hoặc chưa tới bước này. Hãy tải lại danh sách.');
    }
    res.json({ok:true,status});
  }));
  app.post('/api/staff/items/:id/serve', requireRole('staff','manager'), route(async (req,res) => {
    const itemId=id.parse(req.params.id);
    const [result]=await db.execute<ResultSetHeader>(`UPDATE order_items i JOIN orders o ON o.id=i.order_id
      SET i.status='served',i.served_at=COALESCE(i.served_at,CURRENT_TIMESTAMP) WHERE i.id=? AND i.status='completed' AND o.status<>'cancelled'`,[itemId]);
    if(!result.affectedRows) {
      const [rows]=await db.query<RowDataPacket[]>('SELECT status FROM order_items WHERE id=?',[itemId]);
      if(rows[0]?.status!=='served') throw new ApiError(409,'Món chưa hoàn thành hoặc không tồn tại.');
    }
    res.json({ok:true});
  }));
  app.use((_req,res)=>res.status(404).json({message:'Không tìm thấy API.'}));
  app.use((error: unknown,_req: express.Request,res: express.Response,_next: express.NextFunction) => {
    if((error as {type?:string}).type==='entity.too.large') {res.status(413).json({message:'Ảnh quá lớn. Kích thước tối đa là 5 MB.'});return;}
    if(error instanceof ApiError || error instanceof InvoicePaymentError || error instanceof MenuError || error instanceof UserManagementError || error instanceof PromotionError || error instanceof DiscountCodeError) { res.status(error.status).json({message:error.message}); return; }
    if(error instanceof ZodError || error instanceof SyntaxError) {res.status(400).json({message:'Dữ liệu gửi lên không hợp lệ.'});return;}
    console.error('Staff API failed:', (error as {code?:string}).code ?? 'UNKNOWN');
    res.status(503).json({message:'Không thể lưu hoặc tải dữ liệu MySQL. Vui lòng thử lại.'});
  });
  return app;
}
