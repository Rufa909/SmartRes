import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import mysql, { type RowDataPacket } from 'mysql2/promise';
import { createApp } from '../src/app.js';
import { createStaffApp } from '../src/staff-app.js';
import { createToken } from '../src/auth.js';
import { env } from '../src/config/env.js';
import { ensureCustomerSessions, joinDiningSession } from '../src/customer-sessions.js';
import { ensureCustomerSupportStorage } from '../src/customer-support.js';
import { ensureInvoiceStorage } from '../src/invoice-storage.js';
import { ensureItemTimingStorage } from '../src/item-timing.js';
import { ensureMenuStorage } from '../src/menu-storage.js';
import { matchSepayCode, sepayConfig, verifySepaySignature } from '../src/sepay.js';

const testConfig = sepayConfig('smartres-test-only-hmac-not-for-production', '0010000000355', 'Vietcombank')!;
const sign = (timestamp: string, raw: string) => `sha256=${createHmac('sha256', testConfig.secret).update(`${timestamp}.${raw}`).digest('hex')}`;

test('SePay verifies raw bytes and timestamp, and requires an unambiguous transfer code', () => {
  const raw = '{"content": "\\u0111ã nhận"}';
  const timestamp = '1795971701';
  const now = Number(timestamp) * 1000;
  const signature = sign(timestamp, raw);
  assert.equal(verifySepaySignature(testConfig.secret, timestamp, signature, Buffer.from(raw), now), true);
  assert.equal(verifySepaySignature(testConfig.secret, timestamp, signature, Buffer.from(raw.replace(': ', ':')), now), false);
  assert.equal(verifySepaySignature(testConfig.secret, timestamp, signature, Buffer.from(raw), now + 301_000), false);
  assert.equal(verifySepaySignature(testConfig.secret, timestamp, 'sha256=1', Buffer.from(raw), now), false);
  assert.equal(matchSepayCode({content:'chuyen tien srp0123456789abcdef',code:null}), 'SRP0123456789ABCDEF');
  assert.equal(matchSepayCode({content:'SRP0123456789ABCDEF',code:'SRP0000000000000000'}), undefined);
  assert.equal(matchSepayCode({content:'XSRP0123456789ABCDEF7',code:null}), undefined);
  assert.equal(sepayConfig('', testConfig.account, testConfig.bank), undefined);
});

test('SePay QR, signed webhook, receipt and review outcomes against MySQL', async (t) => {
  const config = {host:env.MYSQL_HOST, port:env.MYSQL_PORT, user:env.MYSQL_USER, password:env.MYSQL_PASSWORD};
  const admin = await mysql.createConnection(config);
  const name = `smartres_sepay_test_${randomBytes(6).toString('hex')}`;
  const servers: Server[] = [];
  const db = mysql.createPool({...config,database:name,connectionLimit:8});
  let created = false;
  t.after(async () => {
    try {
      await Promise.all(servers.map(server => new Promise<void>(resolve => server.close(() => resolve()))));
      await db.end();
      if (created) await admin.query(`DROP DATABASE \`${name}\``);
    } finally { await admin.end(); }
  });
  await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`);
  created = true;
  const schema = await readFile(new URL('../../../database/staff-schema.sql', import.meta.url), 'utf8');
  for (const sql of schema.split(';').filter(s => s.trim())) await db.query(sql);
  await ensureInvoiceStorage(db);
  await ensureCustomerSessions(db);
  // Installations upgraded in place can have different collations on these UUID columns.
  await db.query('ALTER TABLE orders MODIFY dining_session_id CHAR(36) COLLATE utf8mb4_unicode_ci NULL');
  await db.query('ALTER TABLE sepay_payment_intents MODIFY customer_session_id CHAR(36) COLLATE utf8mb4_unicode_ci NULL');
  await ensureMenuStorage(db);
  await ensureCustomerSupportStorage(db);
  await ensureItemTimingStorage(db);

  await db.query(`INSERT INTO users(id,username,display_name,role,password_hash) VALUES
    (1,'cashier-test','Thu ngân test','cashier','unused'),(2,'staff-test','Nhân viên test','staff','unused'),
    (3,'kitchen-test','Bếp test','kitchen','unused')`);
  await db.query("INSERT INTO categories(id,name) VALUES (1,'Test');");
  await db.query("INSERT INTO menu_items(id,category_id,name,price) VALUES (1,1,'Món test',60000)");
  const token = createToken({id:1,username:'cashier-test',displayName:'Thu ngân test',role:'cashier'});
  const staffToken = createToken({id:2,username:'staff-test',displayName:'Nhân viên test',role:'staff'});
  const kitchenToken = createToken({id:3,username:'kitchen-test',displayName:'Bếp test',role:'kitchen'});

  async function endpoint(app: ReturnType<typeof createStaffApp>) {
    const server = app.listen(0,'127.0.0.1');
    servers.push(server);
    await once(server,'listening');
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }
  const staffBase = await endpoint(createStaffApp(db, testConfig));
  const customerBase = await endpoint(createApp(db, testConfig).app);
  const webhookUrl = `${customerBase}/api/payments/sepay/webhook`;
  const customer = (path: string, auth?: string, body?: object) => fetch(`${customerBase}/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {'Content-Type':'application/json', ...(auth ? {Authorization:`Bearer ${auth}`} : {})},
    body: body ? JSON.stringify(body) : undefined,
  });
  const staff = (path: string, body?: object, auth = token) => fetch(`${staffBase}/api/staff/${path}`, {
    method:body ? 'POST' : 'GET', headers:{Authorization:`Bearer ${auth}`,'Content-Type':'application/json'},
    body:body ? JSON.stringify(body) : undefined,
  });
  const webhook = (paymentCode: string, id: number, extra: Record<string, unknown> = {}, signed = true) => {
    const raw = JSON.stringify({id,accountNumber:testConfig.account,transferType:'in',transferAmount:60000,code:null,content:`${paymentCode} chuyen tien`,referenceCode:`TX${id}`,...extra});
    const timestamp = String(Math.floor(Date.now()/1000));
    return fetch(webhookUrl, {method:'POST',body:raw,headers:{'Content-Type':'application/json','X-SePay-Timestamp':timestamp,
      ...(signed ? {'X-SePay-Signature':sign(timestamp,raw)} : {})}});
  };
  const seed = async (id: number) => {
    await db.execute("INSERT INTO restaurant_tables(id,code,name,area,status,guests,seated_at) VALUES (?,?,?,'Test','dining',2,NOW())",[id,`S${id}`,`Bàn ${id}`]);
    const session = randomUUID();
    await db.execute("INSERT INTO dining_sessions(id,table_id,join_code,expires_at) VALUES (?,?,'',DATE_ADD(NOW(),INTERVAL 1 HOUR))",[session,id]);
    await db.execute("INSERT INTO orders(id,order_code,request_id,request_hash,table_id,total_amount,dining_session_id) VALUES (?,?,?,?,?,60000,?)",[id,`SR-${randomUUID()}`,randomUUID(),'a'.repeat(64),id,session]);
    await db.execute("INSERT INTO order_items(order_id,menu_item_id,item_name,quantity,unit_price,status) VALUES (?,1,'Món test',1,60000,'served')",[id]);
  };
  const invoice = async (id: number) => (await (await staff(`tables/${id}/invoice`)).json() as {invoice:{version:string;sepayEnabled:boolean}}).invoice;
  const start = async (id: number, version: string) => {
    const response = await staff(`tables/${id}/sepay`,{version});
    assert.equal(response.status,200);
    return (await response.json() as {payment:{paymentCode:string;amount:number;qrUrl:string}}).payment;
  };
  const status = async (id: number, code: string) => await (await staff(`tables/${id}/sepay/${code}`)).json() as {
    status:string; reason?:string; invoice?:{paymentMethod:string;paymentProvider:string;totalAmount:number;historyId:number};
  };

  await t.test('matches a discounted bill and settles once even with parallel retries', async () => {
    await seed(1);
    await db.query(`INSERT INTO discount_codes(id,discount_name,discount_code,code_mode,total_quantity,discount_type,fixed_amount,is_always_active,weekdays)
      VALUES(1,'Test','SEPAYTEST','manual',4,'fixed',10000,1,'[]')`);
    await db.query('INSERT INTO invoice_discount_codes(first_order_id,discount_id) VALUES(1,1)');
    const bill = await invoice(1);
    assert.equal(bill.sepayEnabled,true);
    assert.equal((await staff('tables/1/sepay',{version:bill.version},staffToken)).status,403);
    const payment = await start(1,bill.version);
    assert.equal(payment.paymentCode,(await start(1,bill.version)).paymentCode);
    assert.equal(payment.amount,50000);
    const qr = new URL(payment.qrUrl);
    assert.equal(qr.searchParams.get('acc'),testConfig.account);
    assert.equal(qr.searchParams.get('des'),payment.paymentCode);
    assert.equal((await status(1,payment.paymentCode)).status,'pending');
    assert.equal((await webhook(payment.paymentCode,100,{transferAmount:50000},false)).status,401);
    assert.equal((await status(1,payment.paymentCode)).status,'pending');
    const deliveries = await Promise.all([webhook(payment.paymentCode,100,{transferAmount:50000}),webhook(payment.paymentCode,100,{transferAmount:50000})]);
    for (const response of deliveries) {
      assert.equal(response.status,200);
      assert.deepEqual(await response.json(),{success:true});
    }
    const paid = await status(1,payment.paymentCode);
    assert.equal(paid.status,'paid');
    assert.equal(paid.invoice?.paymentMethod,'bank_transfer');
    assert.equal(paid.invoice?.paymentProvider,'sepay');
    assert.equal(paid.invoice?.totalAmount,50000);
    const [rows] = await db.query<RowDataPacket[]>(`SELECT (SELECT COUNT(*) FROM cashier_invoices) AS receipts,
      (SELECT COUNT(*) FROM sepay_transactions) AS transactions,(SELECT status FROM restaurant_tables WHERE id=1) AS tableStatus,
      (SELECT COUNT(*) FROM dining_sessions WHERE table_id=1 AND revoked_at IS NULL) AS activeSessions,
      (SELECT used_quantity FROM discount_codes WHERE id=1) AS usedQuantity`);
    assert.deepEqual({...rows[0]},{receipts:1,transactions:1,tableStatus:'available',activeSessions:0,usedQuantity:1});
  });

  const reviewCases: Array<[number,string,Record<string,unknown>]> = [
    [2,'wrong_amount',{transferAmount:59999}], [3,'wrong_account',{accountNumber:'0011111111'}],
    [4,'stale_invoice',{}], [5,'expired',{}],
  ];
  for (const [id, reason, extra] of reviewCases) await t.test(`${reason} is review-only`, async () => {
    await seed(id);
    const bill = await invoice(id);
    const payment = await start(id,bill.version);
    if (reason === 'stale_invoice') {
      await db.execute('UPDATE order_items SET quantity=2 WHERE order_id=?',[id]);
      await db.execute('UPDATE orders SET total_amount=120000 WHERE id=?',[id]);
      assert.equal((await status(id,payment.paymentCode)).status,'stale');
    }
    if (reason === 'expired') {
      await db.execute('UPDATE sepay_payment_intents SET expires_at=NOW() WHERE payment_code=?',[payment.paymentCode]);
      assert.equal((await status(id,payment.paymentCode)).status,'expired');
    }
    assert.equal((await webhook(payment.paymentCode,100+id,extra)).status,200);
    assert.deepEqual(await status(id,payment.paymentCode),{status:'review',reason});
    const [rows] = await db.query<RowDataPacket[]>('SELECT payment_status FROM orders WHERE id=?',[id]);
    assert.equal(rows[0].payment_status,'unpaid');
    assert.equal((await staff(`tables/${id}/sepay`,{version:(await invoice(id)).version})).status,409);
  });

  await t.test('outgoing transfer is ignored and manual payment wins before a late webhook', async () => {
    await seed(6);
    const bill = await invoice(6);
    const payment = await start(6,bill.version);
    assert.equal((await webhook(payment.paymentCode,106,{transferType:'out'})).status,200);
    assert.equal((await status(6,payment.paymentCode)).status,'pending');
    assert.equal((await staff('tables/6/pay',{paymentMethod:'cash',version:bill.version})).status,200);
    assert.equal((await webhook(payment.paymentCode,107)).status,200);
    assert.deepEqual(await status(6,payment.paymentCode),{status:'review',reason:'stale_invoice'});
    const [rows] = await db.query<RowDataPacket[]>('SELECT payment_method FROM cashier_invoices WHERE table_id=6');
    assert.deepEqual(rows.map(row=>row.payment_method),['cash']);
  });

  await t.test('a late transfer to an old QR blocks auto settlement on a newer QR for the same bill', async () => {
    await seed(7);
    const bill = await invoice(7);
    const old = await start(7,bill.version);
    await db.execute('UPDATE sepay_payment_intents SET expires_at=NOW() WHERE payment_code=?',[old.paymentCode]);
    const current = await start(7,bill.version);
    assert.notEqual(current.paymentCode,old.paymentCode);
    assert.equal((await webhook(old.paymentCode,108)).status,200);
    assert.equal((await webhook(current.paymentCode,109)).status,200);
    assert.deepEqual(await status(7,current.paymentCode),{status:'review',reason:'previous_review'});
    const [rows] = await db.query<RowDataPacket[]>('SELECT id FROM cashier_invoices WHERE table_id=7');
    assert.equal(rows.length,0);
  });

  await t.test('a customer pays after submitting an order, the kitchen fulfills it, and the old customer can still see the result', async () => {
    await seed(8);
    await seed(9);
    const { token: customerToken } = await joinDiningSession(db, 'S8');
    const { token: otherCustomer } = await joinDiningSession(db, 'S9');
    const checkout = 'customer-payments/S8/sepay';
    assert.deepEqual(await (await customer('customer-payments/config')).json(), {sepayEnabled:true});
    assert.equal((await customer(checkout, undefined, {})).status, 401);
    assert.equal((await customer(checkout, otherCustomer, {})).status, 401);

    const order = {tableCode:'S8', requestId:randomUUID(), items:[{menuItemId:1,quantity:1}]};
    const placed = await customer('orders', customerToken, order);
    assert.equal(placed.status, 201, await placed.clone().text());
    const { order: sent } = await placed.json() as {order:{orderCode:string}};

    const started = await customer(checkout, customerToken, {});
    assert.equal(started.status, 200, await started.clone().text());
    const { payment } = await started.json() as {payment:{paymentCode:string;amount:number;qrUrl:string}};
    assert.equal(payment.amount, 120000);
    const qr = new URL(payment.qrUrl);
    assert.equal(qr.searchParams.get('amount'), '120000');
    assert.equal(qr.searchParams.get('des'), payment.paymentCode);
    assert.deepEqual(await (await customer(checkout, customerToken, {})).json(), {payment});
    const latest = `${checkout}/${payment.paymentCode}`;
    assert.deepEqual(await (await customer(latest, customerToken)).json(), {status:'pending'});
    assert.equal((await customer(latest, otherCustomer)).status, 401);
    const cashierTable = async () => {
      const response = await staff('cashier/tables');
      assert.equal(response.status, 200);
      const { tables } = await response.json() as {
        tables: Array<{tableId:number;status:string;hasInvoice:boolean;paymentRequested:boolean}>;
      };
      return tables.find(table => table.tableId === 8)!;
    };
    assert.equal((await cashierTable()).paymentRequested, false);

    const replayed = await customer('orders', customerToken, order);
    assert.equal(replayed.status, 201);
    assert.equal((await replayed.json() as {order:{orderCode:string}}).order.orderCode, sent.orderCode);
    assert.equal((await customer('orders', customerToken, {...order,customerNote:'khác'})).status, 409);
    const [orders] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS count FROM orders WHERE table_id=8');
    assert.equal(orders[0].count, 2);
    assert.equal((await webhook(payment.paymentCode, 110, {transferAmount:120000})).status, 200);
    assert.equal((await customer('customer-sessions/check/S8', customerToken)).status, 401);
    assert.deepEqual(await (await customer(latest, customerToken)).json(), {status:'paid',amount:120000,sessionOpen:false});
    const { status: tableStatus, hasInvoice, paymentRequested } = await cashierTable();
    assert.deepEqual({tableStatus,hasInvoice,paymentRequested}, {tableStatus:'available',hasInvoice:false,paymentRequested:false});
    const response = await staff('snapshot', undefined, kitchenToken);
    assert.equal(response.status, 200);
    const snapshot = await response.json() as {
      tables: Array<{code:string;status:string}>;
      items: Array<{id:number;orderCode:string}>;
    };
    assert.equal(snapshot.tables.find(table => table.code === 'S8')?.status, 'available');
    const item = snapshot.items.find(item => item.orderCode === sent.orderCode);
    assert.ok(item);
    const details = await staff('tables/8/details', undefined, staffToken);
    assert.equal(details.status, 200);
    assert.equal((await details.json() as {subtotalAmount:number}).subtotalAmount, 0);
    assert.equal((await staff(`items/${item.id}/kitchen`, {status:'cooking'}, kitchenToken)).status, 200);
    assert.equal((await staff(`items/${item.id}/kitchen`, {status:'completed'}, kitchenToken)).status, 200);
    assert.equal((await staff(`items/${item.id}/serve`, {}, staffToken)).status, 200);
    const { token: nextCustomer } = await joinDiningSession(db, 'S8');
    assert.equal((await customer(latest, nextCustomer)).status, 401);
  });
});
