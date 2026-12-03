import test from 'node:test';
import assert from 'node:assert/strict';
import mysql, {type RowDataPacket} from 'mysql2/promise';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {once} from 'node:events';
import type {Server} from 'node:http';
import {createStaffApp} from '../src/staff-app.js';
import {createApp} from '../src/app.js';
import {createToken,hashPassword} from '../src/auth.js';
import {ensureInvoiceStorage} from '../src/invoice-storage.js';
import {ensureCustomerSessions,hashCustomerToken} from '../src/customer-sessions.js';
import {ensureCustomerSupportStorage} from '../src/customer-support.js';
import {ensureMenuStorage} from '../src/menu-storage.js';
import {sepayConfig} from '../src/sepay.js';

test('Quét QR tự cấp phiên: bàn trống, sai bàn, hết hạn, thanh toán và mở lượt mới',async()=>{
  const config={host:process.env.MYSQL_HOST,port:Number(process.env.MYSQL_PORT||3306),user:process.env.MYSQL_USER,password:process.env.MYSQL_PASSWORD};
  const admin=await mysql.createConnection(config);
  const name=`smartres_security_test_${randomBytes(6).toString('hex')}`;
  await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4`);
  const db=mysql.createPool({...config,database:name,connectionLimit:8});
  const servers: Server[]=[];
  try {
    const schema=await readFile(new URL('../../../database/staff-schema.sql',import.meta.url),'utf8');
    for(const sql of schema.split(';').filter(s=>s.trim())) await db.query(sql);
    await db.execute('INSERT INTO users(id,username,display_name,role,password_hash) VALUES(1,?,?,?,?),(2,?,?,?,?),(3,?,?,?,?)',[
      'staff-test','Staff test','staff',hashPassword('Staff@123'),
      'kitchen-test','Kitchen test','kitchen',hashPassword('Kitchen@123'),
      'cashier-test','Cashier test','cashier',hashPassword('Cashier@123'),
    ]);
    await ensureInvoiceStorage(db);
    await ensureMenuStorage(db);
    await ensureCustomerSessions(db);
    await ensureCustomerSessions(db); // migration chạy lại không mất dữ liệu
    await ensureCustomerSupportStorage(db);
    await db.query('ALTER TABLE customer_service_requests DROP COLUMN payment_order_id');
    await Promise.all([ensureCustomerSupportStorage(db),ensureCustomerSupportStorage(db)]);
    await db.query("INSERT INTO restaurant_tables(id,code,name,area) VALUES(1,'A01','A01','Test'),(2,'A02','A02','Test')");
    await db.query("INSERT INTO categories(id,name) VALUES(1,'Test')");
    await db.query("INSERT INTO menu_items(id,category_id,name,price) VALUES(1,1,'Cơm',45000)");
    async function start(app:ReturnType<typeof createStaffApp>) {
      const server=app.listen(0,'127.0.0.1');
      servers.push(server);await once(server,'listening');
      return `http://127.0.0.1:${(server.address() as {port:number}).port}`;
    }
    const staff=await start(createStaffApp(db));
    const payments=sepayConfig('smartres-security-test-only-webhook-secret','0000000001','MBBank')!;
    let customer=await start(createApp(db,payments).app);
    const userToken=createToken({id:1,username:'staff-test',displayName:'Staff test',role:'staff'});
    const kitchenToken=createToken({id:2,username:'kitchen-test',displayName:'Kitchen test',role:'kitchen'});
    const cashierToken=createToken({id:3,username:'cashier-test',displayName:'Cashier test',role:'cashier'});
    async function request(base:string,path:string,body?:unknown,token?:string,method?:string) {
      return fetch(base+path,{method:method || (body===undefined?'GET':'POST'),headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    }
    const staffPost=(path:string,body:unknown={})=>request(staff,'/api/staff/'+path,body,userToken);
    const join=(tableCode='A01')=>request(customer,'/api/customer-sessions/join',{tableCode});
    const orderBody={tableCode:'A01',items:[{menuItemId:1,quantity:1}]};
    const order=(token?:string,body=orderBody)=>request(customer,'/api/orders',body,token);
    const firstJoin=await join();
    assert.equal(firstJoin.status,200); // quét QR tự mở bàn trống
    const {token}=await firstJoin.json();
    const [autoSeated]=await db.query<RowDataPacket[]>('SELECT status,guests FROM restaurant_tables WHERE id=1');
    assert.equal(autoSeated[0].status,'dining');
    assert.equal(autoSeated[0].guests,1);
    assert.equal((await order()).status,401);
    assert.equal((await order('a'.repeat(64))).status,401);
    assert.equal((await request(staff,'/api/staff/tables/1/seat',{guests:1},kitchenToken)).status,403);
    const joined=await join();
    assert.equal(joined.status,200);
    const [stored]=await db.query<RowDataPacket[]>('SELECT token_hash FROM customer_session_tokens WHERE token_hash=?',[hashCustomerToken(token)]);
    assert.equal(stored[0].token_hash,hashCustomerToken(token));
    assert.notEqual(stored[0].token_hash,token);
    const otherToken=(await (await join('A02')).json()).token;
    assert.equal((await order(token,{...orderBody,tableCode:'A02'})).status,401);
    assert.equal((await request(customer,'/api/orders/1/status',{status:'cancelled'},token,'PATCH')).status,404);
    assert.equal((await request(customer,'/api/payments/sepay/webhook',{referenceCode:'SR-test'},token)).status,401);
    assert.equal((await order(token,{...orderBody,items:[{menuItemId:1,quantity:100}]})).status,400);
    const firstOrder=await order(token);
    assert.equal(firstOrder.status,201);
    const firstCode=(await firstOrder.json()).order.orderCode;
    assert.equal((await order(otherToken,{...orderBody,tableCode:'A02'})).status,201);
    const [cancelled]=await db.execute<import('mysql2/promise').ResultSetHeader>(`INSERT INTO orders(order_code,request_id,request_hash,table_id,total_amount,status)
      VALUES('CANCELLED-DETAIL','cancelled-detail',REPEAT('0',64),1,10000,'cancelled')`);
    await db.execute(`INSERT INTO order_items(order_id,menu_item_id,item_name,quantity,unit_price) VALUES(?,1,'Món đã hủy',1,10000)`,[cancelled.insertId]);
    const tableDetail=await request(staff,'/api/staff/tables/1/details',undefined,userToken);
    assert.equal(tableDetail.status,200);
    const detail=await tableDetail.json();
    assert.equal(detail.items.length,1); // Không lấy món bàn A02 hoặc đơn bị hủy.
    assert.equal(detail.items[0].orderCode,firstCode);
    assert.equal(detail.subtotalAmount,45000);
    // Hai khách quét cùng QR, mỗi điện thoại nhận token riêng của cùng lượt.
    const nextToken=(await (await join()).json()).token;
    assert.notEqual(nextToken,token);
    const requestCash=(token:string)=>request(customer,`/api/orders/${firstCode}/request-payment`,{},token);
    const myOrders=(tableCode:string,token:string)=>request(customer,`/api/orders/mine/${tableCode}`,undefined,token);
    const staffSnapshot=async()=>await (await request(staff,'/api/staff/snapshot',undefined,userToken)).json() as {
      supportRequests:Array<{id:number;tableCode:string;cashPayment:boolean}>;
    };
    assert.equal((await (await myOrders('A01',nextToken)).json()).cashPaymentRequested,false);
    assert.equal((await requestCash(otherToken)).status,401);
    assert.deepEqual((await staffSnapshot()).supportRequests,[]);
    const assistance=await request(customer,'/api/customer-support/A01/request',{},token);
    assert.equal(assistance.status,201);
    const {requestId:assistanceId}=await assistance.json() as {requestId:number};
    const cashResponses=await Promise.all([requestCash(token),requestCash(nextToken)]);
    for(const response of cashResponses) {
      assert.equal(response.status,200);
      assert.deepEqual(await response.json(),{ok:true});
    }
    const pending=(await staffSnapshot()).supportRequests;
    assert.equal(pending.length,2);
    assert.deepEqual(pending.map(r=>r.tableCode),['A01','A01']);
    assert.deepEqual(pending.map(r=>r.cashPayment),[false,true]);
    assert.equal(pending[0].id,assistanceId);
    assert.notEqual(pending[1].id,assistanceId);
    assert.equal((await staffPost(`support-requests/${assistanceId}/acknowledge`)).status,200);
    const cashSnapshot=await (await myOrders('A01',nextToken)).json();
    assert.equal(cashSnapshot.tableStatus,'waiting_payment');
    assert.equal(cashSnapshot.cashPaymentRequested,true);
    assert.equal((await order(nextToken)).status,400); // chờ thanh toán không nhận thêm món
    const itemId = cashSnapshot.orders.find((entry:{orderCode:string})=>entry.orderCode===firstCode).items[0].id;
    const kitchenStep = (status:string)=>request(staff,`/api/staff/items/${itemId}/kitchen`,{status},kitchenToken);
    assert.equal((await kitchenStep('cooking')).status,200);
    assert.equal((await kitchenStep('completed')).status,200);
    assert.equal((await staffPost(`items/${itemId}/serve`)).status,200);
    const servedSnapshot=await (await myOrders('A01',nextToken)).json();
    assert.equal(servedSnapshot.orders[0].items[0].status,'served');
    const bill=await request(staff,'/api/staff/tables/1/invoice',undefined,cashierToken);
    assert.equal(bill.status,200);
    const {invoice}=await bill.json();
    const receipt=await request(staff,'/api/staff/tables/1/pay',{paymentMethod:'cash',version:invoice.version},cashierToken);
    assert.equal(receipt.status,200);
    assert.equal((await receipt.json()).invoice.paymentStatus,'paid');
    assert.deepEqual((await staffSnapshot()).supportRequests,[]);
    assert.equal((await request(customer,'/api/customer-sessions/check/A01',undefined,nextToken)).status,401);
    // Quét lại sau thanh toán tự mở lượt mới, nhưng không khôi phục token cũ.
    const thirdToken=(await (await join()).json()).token;
    assert.equal((await order(nextToken)).status,401);
    assert.equal((await request(customer,`/api/orders/${firstCode}/request-payment`,{},thirdToken)).status,400);
    // Phiên được lưu DB, vẫn có hiệu lực khi API khởi động lại.
    customer=await start(createApp(db).app);
    assert.equal((await request(customer,'/api/customer-sessions/check/A01',undefined,thirdToken)).status,200);
    for(let i=0;i<10;i++) assert.equal((await order(thirdToken)).status,201);
    assert.equal((await order(thirdToken)).status,429);
    await db.query('UPDATE dining_sessions SET expires_at=DATE_SUB(NOW(),INTERVAL 1 SECOND) WHERE table_id=1 AND revoked_at IS NULL');
    assert.equal((await order(thirdToken)).status,401);
    // Quét lại khi bàn vẫn phục vụ: tự cấp phiên, không yêu cầu mã.
    const renewedResponse=await join();
    assert.equal(renewedResponse.status,200);
    const renewedToken=(await renewedResponse.json()).token;
    assert.equal((await order(thirdToken)).status,401);
    await db.query('UPDATE orders SET created_at=DATE_SUB(NOW(),INTERVAL 2 MINUTE)');
    const race=await Promise.all([order(renewedToken),staffPost('tables/1/pay',{paymentMethod:'cash',confirmUnserved:true})]);
    assert.ok([201,400].includes(race[0].status));
    assert.equal(race[1].status,200);
    const [unpaid]=await db.query<RowDataPacket[]>("SELECT COUNT(*) AS total FROM orders WHERE table_id=1 AND payment_status='unpaid' AND status<>'cancelled'");
    assert.equal(Number(unpaid[0].total),0);
    const [tables]=await db.query<RowDataPacket[]>('SELECT status FROM restaurant_tables WHERE id=2');
    assert.equal(tables[0].status,'dining');
    assert.equal((await request(customer,'/api/customer-payments/A02/sepay',{},otherToken)).status,200);
    const sepaySnapshot=await (await myOrders('A02',otherToken)).json();
    assert.equal(sepaySnapshot.tableStatus,'waiting_payment');
    assert.equal(sepaySnapshot.cashPaymentRequested,false);
  } finally {
    for(const server of servers) await new Promise<void>(resolve=>server.close(()=>resolve()));
    await db.end();
    await admin.query(`DROP DATABASE \`${name}\``);
    await admin.end();
  }
});
