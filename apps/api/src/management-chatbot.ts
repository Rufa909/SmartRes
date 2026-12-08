import type {Pool,RowDataPacket} from 'mysql2/promise';
import {readManagementOverview} from './management-overview.js';

function words(value:string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').toLowerCase();
}

function day(value:Date) {
  return value.toISOString().slice(0,10);
}

function money(value:number) {
  return `${new Intl.NumberFormat('vi-VN').format(value)}đ`;
}

export function managerChatPeriod(message:string,nowMilliseconds=Date.now()) {
  const text=words(message);
  const now=new Date(nowMilliseconds+7*3600000);
  const today=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()));
  if(/\b(hom nay|ngay hom nay)\b/.test(text)) return {from:day(today),to:day(today)};
  if(/\b(hom qua|ngay hom qua)\b/.test(text)) {
    const yesterday=new Date(today.getTime()-86400000);
    return {from:day(yesterday),to:day(yesterday)};
  }
  if(/\b(thang nay|thang hien tai)\b/.test(text)) return {from:day(new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1))),to:day(today)};
  if(/\b(tuan nay|7 ngay qua|7 ngay gan day)\b/.test(text)) return {from:day(new Date(today.getTime()-6*86400000)),to:day(today)};
  const range=text.match(/(?:tu\s+)?(20\d\d-\d\d-\d\d)\s+(?:den|toi)\s+(20\d\d-\d\d-\d\d)/);
  if(range)return {from:range[1],to:range[2]};
  const single=text.match(/\b(20\d\d-\d\d-\d\d)\b/);
  if(single)return {from:single[1],to:single[1]};
  return {from:day(new Date(today.getTime()-6*86400000)),to:day(today)};
}

export async function answerManagerQuestion(db:Pool,message:string) {
  const text=words(message);
  const wantsInvoiceItems=/\b(?:co gi|goi gi|da goi|mon nao|nhung mon|gom mon|chi tiet mon|mon da goi)\b/.test(text);
  const asksOutOfStock=/\bmon\b/.test(text)&&/\b(?:het|het hang|tam het|ngung ban|khong con ban)\b/.test(text);
  if(asksOutOfStock) {
    const [rows]=await db.query<RowDataPacket[]>(`SELECT m.name,c.name AS category FROM menu_items m
      JOIN categories c ON c.id=m.category_id WHERE m.is_available=0 ORDER BY c.sort_order,m.id`);
    const items=rows.map(row=>({name:String(row.name),category:String(row.category)}));
    return {
      reply:items.length?`Hiện có ${items.length} món đang hết: ${items.map(item=>`${item.name} (${item.category})`).join(', ')}.`:'Hiện không có món nào đang hết hàng.',
      items,
    };
  }
  const invoiceIntent=/\b(hoa don|ma hoa don|tra cuu bill|tra cuu hoa don|hoa don gan nhat)\b/.test(text);
  if(invoiceIntent) {
    const code=message.match(/\b[A-Za-z0-9]{1,8}-[A-Za-z0-9-]{1,}\b/)?.[0];
    const table=text.match(/\b(?:ban|table)\s*([a-z]\d{2,3})\b/i)?.[1]?.toUpperCase();
    let rows:RowDataPacket[];
    if(code) {
      [rows]=await db.query<RowDataPacket[]>(`SELECT invoice_code AS invoiceCode,table_code AS tableCode,total_amount AS totalAmount,
        payment_method AS paymentMethod,paid_at AS paidAt,snapshot FROM cashier_invoices WHERE invoice_code=? ORDER BY paid_at DESC LIMIT 1`,[code]);
    } else if(table) {
      [rows]=await db.query<RowDataPacket[]>(`SELECT invoice_code AS invoiceCode,table_code AS tableCode,total_amount AS totalAmount,
        payment_method AS paymentMethod,paid_at AS paidAt,snapshot FROM cashier_invoices WHERE table_code=? ORDER BY paid_at DESC LIMIT ${wantsInvoiceItems?1:10}`,[table]);
    } else {
      [rows]=await db.query<RowDataPacket[]>(`SELECT invoice_code AS invoiceCode,table_code AS tableCode,total_amount AS totalAmount,
        payment_method AS paymentMethod,paid_at AS paidAt,snapshot FROM cashier_invoices ORDER BY paid_at DESC LIMIT ${wantsInvoiceItems?1:10}`);
    }
    if(!rows.length)return {reply:code?`Chưa tìm thấy hóa đơn ${code}. Bạn kiểm tra lại mã hóa đơn nhé.`:table?`Chưa tìm thấy hóa đơn đã thanh toán của bàn ${table}.`:'Chưa có hóa đơn đã thanh toán để tra cứu.',invoices:[]};
    const invoices=rows.map(row=>({invoiceCode:String(row.invoiceCode),tableCode:String(row.tableCode),totalAmount:Number(row.totalAmount),paymentMethod:String(row.paymentMethod),paidAt:new Date(row.paidAt).toISOString()}));
    if(wantsInvoiceItems) {
      const row=rows[0];
      let snapshot:Record<string,unknown>={};
      try { snapshot=typeof row.snapshot==='string'?JSON.parse(row.snapshot) as Record<string,unknown>:row.snapshot as Record<string,unknown>; } catch { /* keep the empty snapshot fallback */ }
      const rawItems=Array.isArray(snapshot?.items)?snapshot.items:[];
      const lines=rawItems.flatMap(raw=>{
        if(!raw||typeof raw!=='object')return [];
        const item=raw as Record<string,unknown>;
        const name=String(item.name??'Món không tên');
        const quantity=Number(item.quantity??0);
        const unitPrice=Number(item.unitPrice??0);
        if(!Number.isFinite(quantity)||quantity<=0)return [];
        return [`${name} · ${quantity} × ${money(unitPrice)}`];
      });
      return {
        reply:`Hóa đơn ${row.invoiceCode} · bàn ${row.tableCode} · ${money(Number(row.totalAmount))}. ${lines.length?`Các món đã gọi: ${lines.join('; ')}.`:'Hóa đơn này không có dòng món trong dữ liệu lưu.'}`,
        invoices,
      };
    }
    const reply=invoices.map(invoice=>`${invoice.invoiceCode} · bàn ${invoice.tableCode} · ${money(invoice.totalAmount)} · ${invoice.paymentMethod}`).join('\n');
    return {reply,invoices};
  }
  if(/\b(doanh thu|bao cao|thu nhap|tong tien ban)\b/.test(text)) {
    const selected=managerChatPeriod(message);
    const report=await readManagementOverview(db,selected);
    const {summary}=report;
    return {reply:`Doanh thu thực thu từ ${selected.from} đến ${selected.to}: ${money(summary.revenue)} qua ${summary.invoiceCount} hóa đơn. Trung bình ${money(summary.averageBill)}/hóa đơn.${summary.changePercent===null?'':` So với kỳ trước: ${summary.changePercent>0?'+':''}${summary.changePercent}%.`}`,report};
  }
  return {reply:'Mình có thể tra doanh thu hôm nay, hôm qua, tháng này hoặc theo ngày (ví dụ: “doanh thu từ 2026-12-01 đến 2026-12-06”), tìm hóa đơn theo mã/bàn, hoặc xem món trong hóa đơn (ví dụ: “hóa đơn bàn A01 gần nhất có gì”).',invoices:[]};
}
