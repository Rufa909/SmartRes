"use client";

import { useEffect, useState } from 'react';

const api = '/api/customer/customer-payments';
const money = (amount: number) => `${amount.toLocaleString('vi-VN')} đ`;
export const customerCheckoutKey = (tableCode: string) => `smartres-checkout:${tableCode}`;

type Payment = {paymentCode:string; amount:number; bank:string; account:string; expiresAt:string; qrUrl:string};
type Checkout = {payment:Payment; token:string};
type Status = 'checking' | 'pending' | 'paid' | 'expired' | 'review' | 'stale';
const terminalStatuses = new Set<Status>(['paid','expired','review','stale']);

export function useCustomerPayment(tableCode: string) {
  const [enabled, setEnabled] = useState(false);
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [status, setStatus] = useState<Status>('checking');
  const [sessionOpen, setSessionOpen] = useState(false);
  const [connectionError, setConnectionError] = useState(false);
  const endpoint = `${api}/${encodeURIComponent(tableCode)}/sepay`;
  const storageKey = customerCheckoutKey(tableCode);

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null') as Checkout | null;
      if (saved && /^SRP[0-9A-F]{16}$/.test(saved.payment?.paymentCode) && /^[a-f0-9]{64}$/.test(saved.token)) setCheckout(saved);
      else sessionStorage.removeItem(storageKey);
    } catch { try { sessionStorage.removeItem(storageKey); } catch {} }
    let active = true;
    fetch(`${api}/config`, {cache:'no-store',signal:AbortSignal.timeout(8000)})
      .then(res => res.ok ? res.json() : null)
      .then(result => { if (active) setEnabled(result?.sepayEnabled === true); })
      .catch(() => {});
    return () => { active = false; };
  }, [storageKey]);

  useEffect(() => {
    if (!checkout) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll(current: Checkout) {
      try {
        const response = await fetch(`${endpoint}/${current.payment.paymentCode}`, {
          headers:{Authorization:`Bearer ${current.token}`},cache:'no-store',signal:AbortSignal.timeout(8000),
        });
        if (!active) return;
        if (response.status === 401 || response.status === 404) { setStatus('stale'); return; }
        if (!response.ok) throw new Error('Kiểm tra thanh toán thất bại');
        const result = await response.json() as {status:Status;sessionOpen?:boolean};
        if (!active) return;
        setConnectionError(false);
        setStatus(result.status);
        setSessionOpen(result.sessionOpen === true);
        if (terminalStatuses.has(result.status)) return;
      } catch { if (active) setConnectionError(true); }
      if (active) timer = setTimeout(() => void poll(current), 3000);
    }
    void poll(checkout);
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [checkout, endpoint]);

  async function start(token: string) {
    const response = await fetch(endpoint, {method:'POST',headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(8000)});
    const result = await response.json() as {payment?:Payment;message?:string};
    if (!response.ok || !result.payment) throw new Error(result.message || 'Chưa tạo được mã thanh toán. Bạn thử lại nhé.');
    const current = {payment:result.payment,token};
    try { sessionStorage.setItem(storageKey, JSON.stringify(current)); } catch {}
    setConnectionError(false);
    setStatus('pending');
    setCheckout(current);
  }

  function dismiss() {
    try { sessionStorage.removeItem(storageKey); } catch {}
    setCheckout(null);
    setStatus('checking');
  }

  return {enabled, payment:checkout?.payment, status, sessionOpen, connectionError, start, dismiss};
}

export function CustomerPaymentPanel({payment,status,connectionError,onDismiss}: {
  payment:Payment; status:Status; connectionError:boolean; onDismiss:()=>void;
}) {
  const [imageFailed,setImageFailed] = useState(false);
  const messages: Record<Status,string> = {
    checking:'Đang kiểm tra thanh toán…',
    pending:'Đang chờ ngân hàng xác nhận thanh toán…',
    paid:'Đã thanh toán thành công. Cảm ơn bạn!',
    expired:'Mã thanh toán đã hết hạn. Nếu bạn đã chuyển tiền, hãy báo nhân viên trước khi tạo mã mới.',
    review:'Chưa xác nhận được khoản thanh toán. Vui lòng báo nhân viên trước khi chuyển lại.',
    stale:'Mã thanh toán này không còn hiệu lực. Nếu bạn đã chuyển tiền, vui lòng báo nhân viên để được hỗ trợ.',
  };
  return <section className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4" aria-label="Thanh toán VietQR">
    <h3 className="font-black">{status === 'paid' ? 'Thanh toán thành công' : 'Thanh toán VietQR'}</h3>
    <p className="mt-1 text-sm text-slate-600">Tổng thanh toán bàn này · <strong>{money(payment.amount)}</strong></p>
    {status === 'pending' && <>
      {imageFailed ? <p className="mt-3 text-sm text-slate-600">Mã QR chưa hiển thị. Bạn có thể chuyển khoản theo thông tin bên dưới.</p> :
        // The URL is generated by the server from configured bank details.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={payment.qrUrl} alt="Mã VietQR chuyển khoản" width={232} height={232} className="mx-auto mt-3 max-w-full rounded-xl bg-white" onError={() => setImageFailed(true)} />}
      <dl className="mt-3 space-y-1 text-sm text-slate-700">
        <div><dt className="inline font-semibold">Ngân hàng · số tài khoản: </dt><dd className="inline select-all">{payment.bank} · {payment.account}</dd></div>
        <div><dt className="inline font-semibold">Nội dung chuyển khoản: </dt><dd className="inline select-all break-all font-mono">{payment.paymentCode}</dd></div>
        <div><dt className="inline font-semibold">Mã có hiệu lực đến: </dt><dd className="inline">{new Date(payment.expiresAt).toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})}</dd></div>
      </dl>
    </>}
    <p role="status" className={`mt-3 text-sm font-semibold ${status === 'paid' ? 'text-emerald-700' : 'text-slate-600'}`}>
      {connectionError && !terminalStatuses.has(status) ? 'Mất kết nối tạm thời. Đang kiểm tra lại thanh toán…' : messages[status]}
    </p>
    {terminalStatuses.has(status) && <button type="button" onClick={onDismiss} className="mt-3 rounded-xl bg-white px-4 py-2 text-sm font-bold text-brand shadow-sm">Đóng</button>}
  </section>;
}
