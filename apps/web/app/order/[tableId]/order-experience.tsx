"use client";

import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChefHat,
  Clock3,
  ConciergeBell,
  Minus,
  MessageCircle,
  Plus,
  ReceiptText,
  Search,
  ShoppingBag,
  Sparkles,
  Star,
  TrendingUp,
  UtensilsCrossed,
  X
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CustomerAccess } from './customer-access';
import { MenuChatbot } from './menu-chatbot';
import { CustomerOrdersDialog } from './customer-orders-dialog';
import { CustomerPaymentPanel, useCustomerPayment } from './customer-payment';

type MenuItem = {
  id: number;
  name: string;
  description: string;
  price: number;
  category: string;
  badge?: string;
  color: string;
  symbol: string;
  imageUrl?: string | null;
  sizes: Array<{ name: string; price: number }>;
  extras: Array<{ name: string; price: number }>;
};

type MenuApiItem = {
  id: number;
  name: string;
  description: string | null;
  price: number | string;
  category: string;
  emoji?: string | null;
  imageUrl?: string | null;
  sizes?: Array<{ name: string; price: number | string }>;
  extras?: Array<{ name: string; price: number | string }>;
};

type PopularMenuItem = MenuItem & {
  quantity: number;
  invoiceCount: number;
};

type CartItem = {
  key: string;
  item: MenuItem;
  size: string;
  extras: string[];
  note: string;
  quantity: number;
  unitPrice: number;
};

// Gọi cùng tên miền với trang web; Next.js sẽ proxy tới Customer API ở máy chủ.
const apiBaseUrl = "/api/customer";
const menuColors = ["#fff0eb", "#fff7da", "#edf8e8", "#fff0da", "#f3ebe6", "#f0edff"];

const localMenuVisuals: Record<string, { imageUrl: string; description: string }> = {
  "Gỏi cuốn tôm": {
    imageUrl: "/menu/goi-cuon-tom.webp",
    description: "Tôm tươi, bún và rau thơm cuốn bánh tráng, dùng cùng sốt đậu phộng đậm vị."
  },
  "Khoai tây chiên": {
    imageUrl: "/menu/khoai-tay-chien.webp",
    description: "Khoai chiên vàng giòn bên ngoài, mềm bùi bên trong, ăn kèm tương cà."
  },
  "Cơm chiên hải sản": {
    imageUrl: "/menu/com-chien-hai-san.webp",
    description: "Cơm chiên tơi hạt cùng tôm, mực và rau củ, thơm nóng vừa vị."
  },
  "Sườn nướng mật ong": {
    imageUrl: "/menu/suon-nuong-mat-ong.webp",
    description: "Sườn nướng mềm mọng, phủ sốt mật ong óng nhẹ và thơm mùi than nướng."
  },
  "Trà đào cam sả": {
    imageUrl: "/menu/tra-dao-cam-sa.webp",
    description: "Trà đào thanh mát với cam tươi và sả, cân bằng vị chua ngọt dễ uống."
  }
};

async function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit, timeoutMs = 10000) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timeout);
  }
}

function formatPrice(value: number) {
  return `${new Intl.NumberFormat("vi-VN").format(value)}đ`;
}

// getRandomValues also works when the customer opens the menu over LAN HTTP.
function orderRequestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

function formatMenuPrice(item: MenuItem) {
  return item.sizes.length > 1 ? `Từ ${formatPrice(item.price)}` : formatPrice(item.price);
}

function formatTable(tableId: string) {
  const match = tableId.match(/(\d+)$/);
  return match ? `Bàn ${match[1].padStart(2, "0")}` : tableId.replaceAll("-", " ");
}

function FoodArtwork({ item, variant = "thumb" }: { item: MenuItem; variant?: "thumb" | "card" | "detail" }) {
  const [failed,setFailed]=useState(false);
  useEffect(()=>setFailed(false),[item.imageUrl]);
  const sizeClass = variant === "detail"
    ? "h-64 w-full sm:h-80"
    : variant === "card"
      ? "h-32 w-32 sm:h-36 sm:w-40 md:h-52 md:w-full"
      : "h-20 w-20";
  return (
    <div
      className={`relative grid shrink-0 place-items-center overflow-hidden rounded-[20px] bg-stone-100 ${sizeClass}`}
      style={{ background: item.color }}
    >
      {item.imageUrl && !failed ? (
        <img src={item.imageUrl} alt={item.name} loading="lazy" referrerPolicy="no-referrer" onError={()=>setFailed(true)} className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]" />
      ) : (
        <div className={`${variant === "detail" ? "text-8xl" : "text-5xl"} drop-shadow-sm`}>{item.symbol}</div>
      )}
    </div>
  );
}

function QuantityControl({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <div className="inline-flex items-center gap-3 rounded-xl bg-slate-100 p-1.5">
      <button type="button" onClick={() => onChange(Math.max(0, value - 1))} className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 transition hover:bg-white hover:text-slate-900" aria-label="Giảm số lượng">
        <Minus size={16} />
      </button>
      <span className="min-w-5 text-center text-sm font-bold">{value}</span>
      <button type="button" onClick={() => onChange(value + 1)} className="grid h-8 w-8 place-items-center rounded-lg text-brand transition hover:bg-white" aria-label="Tăng số lượng">
        <Plus size={16} />
      </button>
    </div>
  );
}

export function OrderExperience({ tableId }: { tableId: string }) {
  const tableCode=tableId.toUpperCase();
  return <CustomerAccess key={tableCode} tableCode={tableCode}>{(token,expired)=><ActiveOrderExperience tableId={tableCode} token={token} onExpired={expired} />}</CustomerAccess>;
}

function ActiveOrderExperience({ tableId, token, onExpired }: { tableId: string; token: string; onExpired: (paid?: boolean) => void }) {
  const tableName = formatTable(tableId);
  const [category, setCategory] = useState<string>("Tất cả");
  const [query, setQuery] = useState("");
  const [selectedItem, setSelectedItem] = useState<MenuItem | null>(null);
  const [selectedSize, setSelectedSize] = useState("");
  const [extras, setExtras] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [detailQuantity, setDetailQuantity] = useState(1);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerNote, setCustomerNote] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [chatbotOpen, setChatbotOpen] = useState(false);
  const [orderPlaced, setOrderPlaced] = useState(false);
  const [liveMenuItems, setLiveMenuItems] = useState<MenuItem[]>([]);
  const [popularItems, setPopularItems] = useState<PopularMenuItem[]>([]);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [isOrdering, setIsOrdering] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [orderCode, setOrderCode] = useState<string | null>(null);
  const orderLock = useRef(false);
  const priorAttempt = useRef<{id:string; body:string} | null>(null);
  const sepay = useCustomerPayment(tableId);
  const [staffCallBusy, setStaffCallBusy] = useState(false);
  const [staffCallSent, setStaffCallSent] = useState(false);
  const [staffCallError, setStaffCallError] = useState<string | null>(null);

  useEffect(() => { if (sepay.payment) setOrdersOpen(true); }, [sepay.payment]);

  async function requestStaff() {
    if (staffCallBusy || staffCallSent) return;
    if (!token) {setStaffCallError('Bàn đang chờ nhân viên hỗ trợ. Bạn vui lòng báo nhân viên tại quán nhé.');return;}
    setStaffCallBusy(true);
    setStaffCallError(null);
    try {
      const response=await fetchWithTimeout(`${apiBaseUrl}/customer-support/${encodeURIComponent(tableId)}/request`,{method:'POST',headers:{Authorization:`Bearer ${token}`}});
      const data=await response.json() as {message?:string};
      if(response.status===401){onExpired();return;}
      if(!response.ok)throw new Error(data.message||'Chưa gửi được yêu cầu. Bạn thử lại nhé.');
      setStaffCallSent(true);
      window.setTimeout(()=>setStaffCallSent(false),45000);
    } catch(error) {setStaffCallError(error instanceof Error?error.message:'Chưa gửi được yêu cầu. Bạn thử lại nhé.');}
    finally {setStaffCallBusy(false);}
  }

  useEffect(() => {
    let cancelled = false;
    let fetching=false;
    function reloadMenu() {
    if (fetching) return;
    fetching=true;
    void Promise.all([
      fetchWithTimeout(`${apiBaseUrl}/menu`),
      fetchWithTimeout(`${apiBaseUrl}/popular-items`).catch(() => null),
    ])
      .then(async ([response, popularResponse]) => {
        if (!response.ok) throw new Error("Không tải được thực đơn.");
        const data = await response.json() as { items: MenuApiItem[] };
        if (!cancelled) {
          const toMenuItem = (item: MenuApiItem, index: number): MenuItem => {
            const localVisual = localMenuVisuals[item.name];
            return {
              id: item.id,
              name: item.name,
              description: item.description || localVisual?.description || "Một lựa chọn hấp dẫn đang chờ bạn khám phá.",
              price: Number(item.price),
              sizes: item.sizes?.length ? item.sizes.map(size=>({name:size.name,price:Number(size.price)})) : [{name:"Tiêu chuẩn",price:Number(item.price)}],
              extras: item.extras?.map(extra=>({name:extra.name,price:Number(extra.price)}))??[],
              category: item.category,
              color: menuColors[index % menuColors.length],
              symbol: item.emoji && item.emoji !== "?" ? item.emoji : "🍽️",
              imageUrl: item.imageUrl || localVisual?.imageUrl,
            };
          };
          setLiveMenuItems(data.items.map(toMenuItem));
          if (popularResponse?.ok) {
            const popularData = await popularResponse.json() as {items:Array<MenuApiItem & {quantity:number;invoiceCount:number}>};
            if (!cancelled) setPopularItems(popularData.items.map((item,index)=>({
              ...toMenuItem(item,index),quantity:Number(item.quantity),invoiceCount:Number(item.invoiceCount),
            })));
          }
          setCategory(current=>current==='Tất cả' || data.items.some(i=>i.category===current)?current:'Tất cả');
          setMenuError(null);
        }
      })
      .catch(() => { if (!cancelled) setMenuError("Thực đơn chưa tải được. Mời bạn thử lại sau ít phút."); })
      .finally(()=>{fetching=false;});
    }
    reloadMenu();
    const timer=setInterval(reloadMenu,10000);
    window.addEventListener('focus',reloadMenu);
    return () => { cancelled = true;clearInterval(timer);window.removeEventListener('focus',reloadMenu); };
  }, []);

  const categories=useMemo(()=>['Tất cả',...new Set(liveMenuItems.map(i=>i.category))],[liveMenuItems]);

  useEffect(()=>{
    setCart(current=>current.map(line=>{
      const updated=liveMenuItems.find(item=>item.id===line.item.id);
      return updated ? {...line,item:updated,unitPrice:(updated.sizes.find(size=>size.name===line.size)?.price??updated.price)+line.extras.reduce((sum,extra)=>sum+(updated.extras.find(option=>option.name===extra)?.price??0),0)} : line;
    }));
  },[liveMenuItems]);

  const filteredItems = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("vi");
    return liveMenuItems.filter((item) => {
      const categoryMatches = category === "Tất cả" || item.category === category;
      const queryMatches = !normalizedQuery || `${item.name} ${item.description}`.toLocaleLowerCase("vi").includes(normalizedQuery);
      return categoryMatches && queryMatches;
    });
  }, [category, liveMenuItems, query]);

  const hasPopularRanking = popularItems.length > 0;
  const spotlightItems = useMemo< Array<MenuItem & {quantity?:number;invoiceCount?:number}> >(
    () => hasPopularRanking ? popularItems.slice(0, 5).map(item=>({...item,sizes:liveMenuItems.find(menuItem=>menuItem.id===item.id)?.sizes??item.sizes})) : liveMenuItems.slice(0, 3),
    [hasPopularRanking, liveMenuItems, popularItems],
  );

  const cartCount = cart.reduce((sum, cartItem) => sum + cartItem.quantity, 0);
  const subtotal = cart.reduce((sum, cartItem) => sum + cartItem.unitPrice * cartItem.quantity, 0);
  const canOrder = Boolean(token);

  function openDetail(item: MenuItem) {
    setSelectedItem(item);
    setSelectedSize(item.sizes.find(size=>size.name==="Vừa")?.name??item.sizes[0]?.name??"Tiêu chuẩn");
    setExtras([]);
    setNote("");
    setDetailQuantity(1);
  }

  function addSelectedItem() {
    if (!selectedItem || !token || orderLock.current) return;
    const extraTotal = extras.reduce((sum, extra) => sum + (selectedItem.extras.find(option=>option.name===extra)?.price??0), 0);
    const unitPrice = (selectedItem.sizes.find(size=>size.name===selectedSize)?.price??selectedItem.price) + extraTotal;
    const key = `${selectedItem.id}-${selectedSize}-${[...extras].sort().join("-")}-${note}`;

    setCart((current) => {
      const existing = current.find((cartItem) => cartItem.key === key);
      if (existing) {
        return current.map((cartItem) => cartItem.key === key ? { ...cartItem, quantity: cartItem.quantity + detailQuantity } : cartItem);
      }
      return [...current, { key, item: selectedItem, size: selectedSize, extras, note, quantity: detailQuantity, unitPrice }];
    });
    setSelectedItem(null);
  }

  function updateCartQuantity(key: string, quantity: number) {
    if (orderLock.current) return;
    setCart((current) => quantity === 0 ? current.filter((cartItem) => cartItem.key !== key) : current.map((cartItem) => cartItem.key === key ? { ...cartItem, quantity } : cartItem));
  }

  function addChatbotSuggestion(suggestion: {id:number}) {
    if (!token || orderLock.current) return false;
    const item = liveMenuItems.find((candidate) => candidate.id === suggestion.id);
    if (!item) return false;
    const selectedSize=item.sizes.find(size=>size.name==="Vừa")?.name??item.sizes[0]?.name??"Tiêu chuẩn";
    const key = `${item.id}-${selectedSize}--`;
    setCart((current) => {
      const existing = current.find((line) => line.key === key);
      if (existing) return current.map((line) => line.key === key ? { ...line, quantity: line.quantity + 1 } : line);
      return [...current, { key, item, size: selectedSize, extras: [], note: "", quantity: 1, unitPrice: item.sizes.find(size=>size.name===selectedSize)?.price??item.price }];
    });
    return true;
  }

  async function placeOrder() {
    if (!cart.length || orderLock.current) return;
    if (!token) {setOrderError('Bàn chưa sẵn sàng gọi món. Vui lòng nhờ nhân viên nhận bàn và kiểm tra Wi-Fi nhà hàng.');return;}
    if (menuError || cart.some(line=>{const current=liveMenuItems.find(item=>item.id===line.item.id);return !current||!current.sizes.some(size=>size.name===line.size)||line.extras.some(extra=>!current.extras.some(option=>option.name===extra));})) {setOrderError('Thực đơn, khẩu phần hoặc món thêm trong giỏ vừa thay đổi. Vui lòng kiểm tra lại trước khi gửi.');return;}
    orderLock.current = true;
    setIsOrdering(true);
    setOrderError(null);
    try {
      const input = {
          tableCode: tableId.toUpperCase(),
          customerNote: customerNote.trim() || undefined,
          items: cart.map((item) => ({
            menuItemId: item.item.id,
            quantity: item.quantity,
            options: [{ size: item.size, extras: item.extras }],
            note: item.note || undefined
          }))
      };
      const body = JSON.stringify(input);
      if (priorAttempt.current?.body !== body) priorAttempt.current = {id:orderRequestId(),body};
      const response = await fetchWithTimeout(`${apiBaseUrl}/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization:`Bearer ${token}` },
        body: JSON.stringify({...input,requestId:priorAttempt.current.id}),
      });
      const data = await response.json() as { order?: { orderCode?: string }; message?: string };
      if (response.status===401) {onExpired();return;}
      if (!response.ok) throw new Error(data.message || "Không thể gửi đơn. Vui lòng thử lại.");
      setOrderCode(data.order?.orderCode ?? null);
      priorAttempt.current = null;
      setCart([]);
      setCustomerNote("");
      setOrderPlaced(true);
      setCartOpen(false);
    } catch (error) {
      setOrderError(error instanceof Error ? error.message : "Không thể gửi đơn. Vui lòng thử lại.");
    } finally {
      orderLock.current = false;
      setIsOrdering(false);
    }
  }

  const cartPanel = <CartPanel tableName={tableName} cart={cart} subtotal={subtotal} canOrder={canOrder} onQuantityChange={updateCartQuantity}
    onOrder={placeOrder} isOrdering={isOrdering} orderError={orderError} customerNote={customerNote}
    onCustomerNoteChange={setCustomerNote} />;

  const selectedPrice = selectedItem ? (selectedItem.sizes.find(size=>size.name===selectedSize)?.price??selectedItem.price) + extras.reduce((sum, extra) => sum + (selectedItem.extras.find(option=>option.name===extra)?.price??0), 0) : 0;

  return (
    <main className="min-h-screen bg-[#F6F7F9] text-slate-950">
      <div className="mx-auto min-h-screen max-w-[1500px] xl:grid xl:grid-cols-[255px_minmax(0,1fr)_390px]">
        <aside className="hidden border-r border-slate-200 bg-white px-5 py-7 xl:flex xl:flex-col">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-2xl bg-brand text-white shadow-lg shadow-brand/20"><UtensilsCrossed size={22} /></div>
            <div><p className="text-lg font-black tracking-tight">SmartRes</p><p className="text-xs text-slate-500">Gọi món tại bàn</p></div>
          </div>

          <div className="mt-9 rounded-3xl bg-slate-950 p-5 text-white">
            <p className="text-xs uppercase tracking-[0.18em] text-white/50">Bạn đang ngồi tại</p>
            <p className="mt-2 text-2xl font-black">{tableName}</p>
            <div className={`mt-4 flex items-center gap-2 text-xs ${token ? 'text-emerald-300' : 'text-amber-200'}`}><span className={`h-2 w-2 rounded-full ${token ? 'bg-emerald-400' : 'bg-amber-300'}`} />{token ? 'Sẵn sàng gọi món' : 'Chỉ xem thực đơn · cần nhân viên mở bàn'}</div>
          </div>

          <nav className="mt-8 space-y-2">
            <button className="flex w-full items-center gap-3 rounded-2xl bg-brand/10 px-4 py-3.5 text-sm font-bold text-brand"><UtensilsCrossed size={19} /> Thực đơn</button>
            <button onClick={() => setCartOpen(true)} className="flex w-full items-center justify-between rounded-2xl px-4 py-3.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">
              <span className="flex items-center gap-3"><ShoppingBag size={19} /> Giỏ hàng</span>
              {cartCount > 0 && <span className="rounded-full bg-brand px-2 py-0.5 text-xs text-white">{cartCount}</span>}
            </button>
            <button onClick={() => setOrdersOpen(true)} className="flex w-full items-center gap-3 rounded-2xl px-4 py-3.5 text-sm font-semibold text-slate-600 hover:bg-slate-100"><ReceiptText size={19} /> Đơn của tôi</button>
          </nav>

          <div className="mt-auto rounded-3xl border border-brand/15 bg-[#F2F7FB] p-4">
            <div className="flex items-center gap-2 font-bold"><ConciergeBell size={18} className="text-brand" /> Cần hỗ trợ?</div>
            <p className="mt-2 text-xs leading-5 text-slate-500">Gọi nhân viên đến bàn khi bạn cần hỗ trợ.</p>
            <button onClick={requestStaff} disabled={staffCallBusy||staffCallSent} className="mt-4 w-full rounded-xl border border-brand/25 bg-white py-2.5 text-sm font-bold text-brand disabled:opacity-60">{staffCallBusy?"Đang gọi...":staffCallSent?"Đã báo nhân viên":"Gọi nhân viên"}</button>
            {staffCallError&&<p role="alert" className="mt-2 text-xs text-red-700">{staffCallError}</p>}
          </div>
        </aside>

        <section className="min-w-0 pb-28 xl:pb-10">
          <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/90 px-4 py-3 backdrop-blur-xl sm:px-7 xl:relative xl:px-8 xl:py-6">
            <div className="mx-auto flex max-w-5xl items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="grid h-10 w-10 place-items-center rounded-full bg-brand text-white xl:hidden"><UtensilsCrossed size={18} /></div>
                <div><p className="text-lg font-black tracking-tight sm:text-xl">Thực đơn nhà hàng</p><p className={`text-xs ${token ? 'text-slate-500' : 'font-semibold text-amber-700'} xl:hidden`}>{tableName} · {token ? 'Đang phục vụ' : 'Chỉ xem thực đơn'}</p></div>
              </div>
              <div className="flex shrink-0 items-center gap-2 xl:hidden">
                <button onClick={requestStaff} disabled={staffCallBusy||staffCallSent} className="grid h-11 w-11 place-items-center rounded-full bg-brand/10 text-brand disabled:opacity-60" aria-label={staffCallSent?"Đã báo nhân viên":"Gọi nhân viên"}><ConciergeBell size={20} /></button>
                <button onClick={() => setCartOpen(true)} className="relative grid h-11 w-11 place-items-center rounded-full bg-slate-100 text-slate-700" aria-label="Mở giỏ hàng">
                  <ShoppingBag size={20} />
                  {cartCount > 0 && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-brand px-1 text-[10px] font-bold text-white">{cartCount}</span>}
                </button>
              </div>
              <div className="hidden items-center gap-3 xl:flex"><span className={`inline-flex items-center gap-2 rounded-full px-3 py-2 text-xs font-bold ${token ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}><Clock3 size={15} /> {token ? 'Sẵn sàng gọi món' : 'Thực đơn · mời nhân viên hỗ trợ'}</span></div>
            </div>
          </header>

          <div className="mx-auto max-w-5xl px-4 py-5 sm:px-7 xl:px-8 xl:py-7">
            {staffCallSent&&<p role="status" className="mb-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">Nhân viên đã nhận được lời gọi tại {tableName}.</p>}
            {staffCallError&&<p role="alert" className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{staffCallError}</p>}
            <section className="relative min-h-[230px] overflow-hidden rounded-[28px] bg-[#201b18] text-white sm:min-h-[280px]">
              {spotlightItems[0]?.imageUrl && (
                <img src={spotlightItems[0].imageUrl} alt="" className="absolute inset-y-0 right-0 h-full w-[64%] object-cover sm:w-[56%]" />
              )}
              <div className="absolute inset-0 bg-gradient-to-r from-[#201b18] via-[#201b18]/95 to-[#201b18]/10" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#201b18]/80 via-transparent to-transparent sm:hidden" />
              <div className="relative z-10 flex min-h-[230px] max-w-[72%] flex-col justify-center px-5 py-7 sm:min-h-[280px] sm:max-w-[58%] sm:px-9">
                <span className="inline-flex w-fit items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-amber-200 backdrop-blur"><Sparkles size={14} /> {hasPopularRanking ? "Món được yêu thích" : "Gợi ý hôm nay"}</span>
                <h1 className="mt-4 text-2xl font-black leading-[1.08] sm:text-4xl">Bữa ngon bắt đầu từ món bạn thích</h1>
                <p className="mt-3 max-w-md text-xs leading-5 text-white/70 sm:text-sm sm:leading-6">Khám phá thực đơn, chọn món yêu thích và thưởng thức ngay tại bàn.</p>
                <button type="button" onClick={() => document.getElementById("menu-list")?.scrollIntoView({ behavior: "smooth" })} className="mt-5 w-fit rounded-full bg-brand px-4 py-2.5 text-xs font-black shadow-lg shadow-brand/25">Xem thực đơn</button>
              </div>
            </section>

            {menuError && <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">{menuError}</p>}

            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
              <label className="relative min-w-0 flex-1">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Tìm món trong thực đơn" className="h-12 w-full rounded-2xl border border-slate-200 bg-white pl-11 pr-4 text-sm outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/10" />
              </label>
              <button onClick={requestStaff} disabled={staffCallBusy||staffCallSent} className="hidden h-12 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-600 disabled:opacity-60 sm:inline-flex"><ConciergeBell size={18} /> {staffCallBusy?"Đang gọi...":staffCallSent?"Đã báo nhân viên":"Gọi nhân viên"}</button>
            </div>

            <div className="no-scrollbar mt-4 flex gap-2 overflow-x-auto pb-1">
              {categories.map((item) => (
                <button key={item} onClick={() => setCategory(item)} className={`whitespace-nowrap rounded-full px-4 py-2.5 text-sm font-bold transition ${category === item ? "bg-brand text-white shadow-lg shadow-brand/20" : "border border-slate-200 bg-white text-slate-500 hover:border-brand/40"}`}>{item}</button>
              ))}
            </div>

            {category === "Tất cả" && !query && spotlightItems.length > 0 && (
              <section className="mt-7" aria-labelledby="spotlight-title">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-amber-600"><TrendingUp size={14} /> {hasPopularRanking ? "Món được yêu thích" : "Gợi ý nổi bật"}</p>
                    <h2 id="spotlight-title" className="mt-1 text-xl font-black sm:text-2xl">{hasPopularRanking ? "Khách gọi nhiều nhất" : "Món đáng thử hôm nay"}</h2>
                  </div>
                  <span className="text-xs text-slate-400">{hasPopularRanking ? "Những món được thực khách yêu thích" : "Khám phá các món ngon"}</span>
                </div>
                <div className="no-scrollbar mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2">
                  {spotlightItems.map((item, index) => (
                    <button key={item.id} type="button" onClick={() => openDetail(liveMenuItems.find(menuItem=>menuItem.id===item.id)??item)} className="group relative h-44 w-[78%] shrink-0 snap-start overflow-hidden rounded-[22px] bg-slate-900 text-left shadow-sm sm:w-72" aria-label={`Xem gợi ý ${item.name}`}>
                      {item.imageUrl && <img src={item.imageUrl} alt="" className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-105" />}
                      <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/15 to-transparent" />
                      <div className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-white/90 px-2.5 py-1 text-[10px] font-black text-slate-900 backdrop-blur"><Star size={11} className="fill-amber-400 text-amber-400" /> #{index + 1}</div>
                      <div className="absolute inset-x-0 bottom-0 p-4 text-white">
                        <p className="text-base font-black leading-tight">{item.name}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <p className="text-sm font-bold text-amber-200">{formatMenuPrice(item)}</p>
                          {hasPopularRanking && item.quantity !== undefined && <p className="text-[10px] font-semibold text-white/75">{item.quantity} phần · {item.invoiceCount} hóa đơn</p>}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            <div id="menu-list" className="mt-7 flex scroll-mt-24 items-end justify-between">
              <div><p className="text-xs font-bold uppercase tracking-[0.18em] text-brand">Khám phá</p><h2 className="mt-1 text-2xl font-black">{category === "Tất cả" ? "Món nổi bật" : category}</h2></div>
              <span className="text-sm text-slate-400">{filteredItems.length} món</span>
            </div>

            {filteredItems.length ? (
              <div className="mt-4 grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
                {filteredItems.map((item) => (
                  <article key={item.id} className="group flex min-h-40 gap-3 rounded-[24px] border border-slate-200/90 bg-white p-3 shadow-sm transition hover:-translate-y-0.5 hover:border-brand/20 hover:shadow-xl hover:shadow-slate-200/60 sm:gap-4 md:flex-col">
                    <button onClick={() => openDetail(item)} className="shrink-0 text-left md:w-full" aria-label={`Xem ${item.name}`}><FoodArtwork item={item} variant="card" /></button>
                    <div className="flex min-w-0 flex-1 flex-col py-0.5 md:px-2 md:pb-2">
                      <div className="flex items-start justify-between gap-2">
                        <button onClick={() => openDetail(item)} className="text-left text-[15px] font-black leading-5 hover:text-brand sm:text-base">{item.name}</button>
                        {item.badge && <span className="hidden shrink-0 rounded-full bg-brand/10 px-2.5 py-1 text-[10px] font-bold text-brand sm:inline">{item.badge}</span>}
                      </div>
                      <p className="mt-1.5 line-clamp-3 text-[11px] leading-[1.55] text-slate-500 sm:text-xs sm:leading-5 md:line-clamp-2">{item.description}</p>
                      <div className="mt-auto flex items-center justify-between pt-3">
                        <span className="text-[15px] font-black text-brand sm:text-base">{formatMenuPrice(item)}</span>
                        <button onClick={() => openDetail(item)} className="grid h-9 w-9 place-items-center rounded-full bg-brand text-white shadow-md shadow-brand/20 transition group-hover:scale-105" aria-label={`Thêm ${item.name}`}><Plus size={18} /></button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="mt-4 rounded-3xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center"><Search className="mx-auto text-slate-300" size={32} /><p className="mt-3 font-bold">Không tìm thấy món phù hợp</p><p className="mt-1 text-sm text-slate-500">Thử từ khóa khác hoặc chọn lại danh mục.</p></div>
            )}
          </div>
        </section>

        <aside className="hidden border-l border-slate-200 bg-white xl:block">
          {cartPanel}
        </aside>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-30 mx-auto grid max-w-md grid-cols-4 border-t border-slate-200 bg-white/95 px-3 pb-[max(10px,env(safe-area-inset-bottom))] pt-2 shadow-[0_-8px_30px_rgba(15,23,42,0.08)] backdrop-blur-xl xl:hidden">
        <button className="flex flex-col items-center gap-1 py-1 text-[11px] font-bold text-brand"><UtensilsCrossed size={20} /> Thực đơn</button>
        <button onClick={() => setCartOpen(true)} className="relative flex flex-col items-center gap-1 py-1 text-[11px] font-semibold text-slate-500"><span className="relative"><ShoppingBag size={20} />{cartCount > 0 && <span className="absolute -right-3 -top-2 grid h-5 min-w-5 place-items-center rounded-full bg-brand px-1 text-[10px] font-bold text-white">{cartCount}</span>}</span>Giỏ hàng</button>
        <button onClick={() => setOrdersOpen(true)} className="flex flex-col items-center gap-1 py-1 text-[11px] font-semibold text-slate-500"><ReceiptText size={20} /> Đơn của tôi</button>
        <button onClick={() => setChatbotOpen(true)} className="flex flex-col items-center gap-1 py-1 text-[11px] font-semibold text-slate-500"><MessageCircle size={20} /> Gợi ý món</button>
      </nav>

      <MenuChatbot cartItemIds={cart.map((line) => line.item.id)} canOrder={canOrder} open={chatbotOpen} onOpenChange={setChatbotOpen} onAdd={addChatbotSuggestion} />
      {ordersOpen && <CustomerOrdersDialog tableCode={tableId} token={token} onClose={() => setOrdersOpen(false)}
        onExpired={onExpired} transferEnabled={sepay.enabled} onStartTransfer={sepay.start}
        transferPanel={sepay.payment && <CustomerPaymentPanel key={sepay.payment.paymentCode} payment={sepay.payment}
          status={sepay.status} connectionError={sepay.connectionError} onDismiss={() => {
            if (sepay.status === 'paid' && !sepay.sessionOpen) onExpired(true);
            sepay.dismiss();
          }} />} />}

      {selectedItem && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-0 backdrop-blur-sm sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={`Tùy chọn ${selectedItem.name}`}>
          <div className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-t-[32px] bg-white shadow-2xl sm:rounded-[32px]">
            <div className="relative">
              <FoodArtwork item={selectedItem} variant="detail" />
              <button onClick={() => setSelectedItem(null)} className="absolute left-4 top-4 grid h-11 w-11 place-items-center rounded-full bg-white text-slate-900 shadow-lg" aria-label="Đóng"><ArrowLeft size={20} /></button>
            </div>
            <div className="p-5 sm:p-7">
              <div className="flex items-start justify-between gap-4">
                <div><h2 className="text-2xl font-black">{selectedItem.name}</h2><p className="mt-2 text-sm leading-6 text-slate-500">{selectedItem.description}</p></div>
                {selectedItem.badge && <span className="shrink-0 rounded-full bg-brand/10 px-3 py-1.5 text-xs font-bold text-brand">{selectedItem.badge}</span>}
              </div>
              <p className="mt-3 text-xl font-black text-brand">{formatMenuPrice(selectedItem)}</p>

              <div className="mt-6 border-t border-slate-100 pt-5">
                <div className="flex justify-between"><h3 className="font-black">Khẩu phần</h3><span className="text-xs font-bold text-brand">{selectedItem.sizes.length > 1 ? "Chọn một cỡ" : "Một lựa chọn"}</span></div>
                <div className="mt-3 grid grid-cols-3 gap-2">
                  {selectedItem.sizes.length === 1 ? <div className="col-span-3 flex items-center justify-between rounded-2xl border border-brand/30 bg-brand/5 p-3"><span className="text-sm font-black text-brand">{selectedItem.sizes[0].name}</span><span className="text-sm font-bold">{formatPrice(selectedItem.sizes[0].price)}</span></div> : selectedItem.sizes.map(({name:size,price}) => (
                    <button key={size} onClick={() => setSelectedSize(size)} className={`rounded-2xl border p-3 text-left transition ${selectedSize === size ? "border-brand bg-brand/5 ring-2 ring-brand/10" : "border-slate-200"}`}>
                      <span className={`block text-sm font-black ${selectedSize === size ? "text-brand" : ""}`}>{size}</span>
                      <span className="mt-1 block text-[11px] text-slate-400">{formatPrice(price)}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-6">
                <div className="flex justify-between"><h3 className="font-black">Món thêm</h3><span className="text-xs text-slate-400">Tùy chọn</span></div>
                {selectedItem.extras.length ? <div className="mt-2 space-y-1">
                  {selectedItem.extras.map(({name:extra,price}) => {
                    const checked = extras.includes(extra);
                    return (
                      <button key={extra} onClick={() => setExtras((current) => checked ? current.filter((value) => value !== extra) : [...current, extra])} className="flex w-full items-center justify-between rounded-xl px-1 py-3 text-sm">
                        <span className="flex items-center gap-3"><span className={`grid h-5 w-5 place-items-center rounded-md border ${checked ? "border-brand bg-brand text-white" : "border-slate-300"}`}>{checked && <Check size={13} />}</span>{extra}</span>
                        <span className="text-slate-500">+{formatPrice(price)}</span>
                      </button>
                    );
                  })}
                </div> : <p className="mt-2 rounded-xl bg-slate-50 px-3 py-3 text-xs leading-5 text-slate-500">Món này chưa có lựa chọn thêm.</p>}
              </div>

              <label className="mt-5 block"><span className="font-black">Yêu cầu riêng cho món này</span><textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Ví dụ: không hành, ít cay..." className="mt-3 min-h-20 w-full resize-none rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm outline-none focus:border-brand" /></label>
              <div className="mt-6 flex items-center gap-3"><QuantityControl value={detailQuantity} onChange={(value) => setDetailQuantity(Math.max(1, value))} /><button disabled={!canOrder} onClick={addSelectedItem} className="h-12 flex-1 rounded-2xl bg-brand px-4 text-sm font-black text-white shadow-lg shadow-brand/20 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none">{canOrder ? `Thêm vào giỏ · ${formatPrice(selectedPrice * detailQuantity)}` : 'Chưa thể gọi món'}</button></div>
          {!canOrder && <p className="mt-2 text-xs leading-5 text-amber-800">Bàn đang chờ nhân viên hỗ trợ hoặc hoàn tất thanh toán. Bạn vui lòng báo nhân viên nhé.</p>}
            </div>
          </div>
        </div>
      )}

      {cartOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm xl:hidden" role="dialog" aria-modal="true" aria-label="Giỏ hàng">
          <div className="ml-auto h-full w-full max-w-md overflow-y-auto bg-white shadow-2xl">
            <button onClick={() => setCartOpen(false)} className="absolute right-4 top-4 z-10 grid h-10 w-10 place-items-center rounded-full bg-slate-100" aria-label="Đóng giỏ hàng"><X size={18} /></button>
            {cartPanel}
          </div>
        </div>
      )}

      {orderPlaced && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-slate-950/55 p-5 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Đặt món thành công">
          <div className="w-full max-w-sm rounded-[32px] bg-white p-7 text-center shadow-2xl">
            <div className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-emerald-100 text-emerald-600"><CheckCircle2 size={40} /></div>
            <h2 className="mt-5 text-2xl font-black">Nhà hàng đã nhận món!</h2>
            <p className="mt-2 text-sm leading-6 text-slate-500">{orderCode ? `Mã đơn #${orderCode} · ` : ""}{tableName}. Món bạn chọn đã được gửi đến bếp. Chúc bạn có một bữa ăn thật ngon!</p>
            <div className="mt-5 flex items-center justify-center gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-bold text-amber-700"><ChefHat size={18} /> Đơn đang được chuyển đến bếp</div>
            <button onClick={() => setOrderPlaced(false)} className="mt-5 h-12 w-full rounded-2xl bg-brand font-black text-white">Tiếp tục xem thực đơn</button>
            <button onClick={() => { setOrderPlaced(false); setOrdersOpen(true); }} className="mt-3 h-12 w-full rounded-2xl border border-brand font-black text-brand">Xem đơn của tôi</button>
          </div>
        </div>
      )}
    </main>
  );
}

function CartPanel({ tableName, cart, subtotal, canOrder, onQuantityChange, onOrder, isOrdering, orderError, customerNote, onCustomerNoteChange }: {
  tableName:string;
  cart:CartItem[];
  subtotal:number;
  canOrder:boolean;
  onQuantityChange:(key:string, quantity:number)=>void;
  onOrder:()=>void;
  isOrdering:boolean;
  orderError:string|null;
  customerNote:string;
  onCustomerNoteChange:(note:string)=>void;
}) {
  return (
    <div className="sticky top-0 flex min-h-screen flex-col px-5 py-6">
      <div className="pr-12 xl:pr-0">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-brand">{tableName}</p>
        <div className="mt-1 flex items-center justify-between"><h2 className="text-2xl font-black">Giỏ hàng</h2><span className="rounded-full bg-brand/10 px-3 py-1 text-xs font-bold text-brand">{cart.reduce((sum, item) => sum + item.quantity, 0)} món</span></div>
      </div>

      {cart.length ? (
        <>
          <div className="mt-6 space-y-3">
            {cart.map((cartItem) => (
              <article key={cartItem.key} className="rounded-2xl border border-slate-200 p-3">
                <div className="flex gap-3">
                  <FoodArtwork item={cartItem.item} />
                  <div className="min-w-0 flex-1">
                    <p className="font-black leading-5">{cartItem.item.name}</p>
                    <p className="mt-1 truncate text-xs text-slate-400">Khẩu phần {cartItem.size}{cartItem.extras.length ? ` · ${cartItem.extras.join(", ")}` : ""}</p>
                    {cartItem.note && <p className="mt-1 truncate text-xs text-slate-500">Ghi chú: {cartItem.note}</p>}
                    <div className="mt-3 flex items-center justify-between"><span className="font-black text-brand">{formatPrice(cartItem.unitPrice)}</span><QuantityControl value={cartItem.quantity} onChange={(value) => onQuantityChange(cartItem.key, value)} /></div>
                  </div>
                </div>
              </article>
            ))}
          </div>
          <label className="mt-5 block"><span className="text-sm font-black">Lời nhắn cho nhà hàng</span><textarea value={customerNote} onChange={event=>onCustomerNoteChange(event.target.value)} maxLength={1000} placeholder="Ví dụ: phục vụ món nóng trước" className="mt-2 min-h-20 w-full resize-none rounded-2xl border border-slate-200 bg-slate-50 p-3 text-sm outline-none focus:border-brand" /><span className="mt-1 block text-right text-[11px] text-slate-400">{customerNote.length}/1000 · Nhà hàng sẽ nhận được lời nhắn này</span></label>
          <div className="mt-5 rounded-2xl bg-slate-50 p-4">
            <div className="flex justify-between text-sm text-slate-500"><span>Tạm tính</span><span>{formatPrice(subtotal)}</span></div>
            <div className="mt-2 flex justify-between text-sm text-slate-500"><span>Phí phục vụ</span><span className="text-emerald-600">0đ</span></div>
            <div className="mt-4 flex justify-between border-t border-slate-200 pt-4"><span className="font-black">Tổng cộng</span><span className="text-xl font-black text-brand">{formatPrice(subtotal)}</span></div>
          </div>
          {orderError && <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{orderError}</p>}
          <button disabled={isOrdering || !canOrder} onClick={onOrder} className="mt-5 w-full rounded-2xl bg-brand px-4 py-3.5 font-black text-white shadow-lg shadow-brand/20 disabled:cursor-not-allowed disabled:opacity-60">{isOrdering ? "Đang gửi món..." : canOrder ? "Xác nhận gọi món" : "Vui lòng báo nhân viên"}</button>
          <p className={`mt-3 text-center text-xs leading-5 ${canOrder ? 'text-slate-400' : 'text-amber-800'}`}>{canOrder ? "Bạn có thể gọi thêm món bất cứ lúc nào trong bữa ăn." : "Bàn đang chờ nhân viên hỗ trợ. Bạn vui lòng liên hệ nhân viên tại quán nhé."}</p>
        </>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center py-16 text-center">
          <div className="grid h-20 w-20 place-items-center rounded-full bg-slate-100 text-slate-300"><ShoppingBag size={34} /></div>
          <h3 className="mt-5 text-lg font-black">Giỏ hàng đang trống</h3>
          <p className="mt-2 max-w-xs text-sm leading-6 text-slate-500">{canOrder ? `Chọn món bạn yêu thích để bắt đầu bữa ăn tại ${tableName}.` : 'Bạn vẫn có thể xem thực đơn. Nhân viên sẽ hỗ trợ bạn gọi món tại bàn.'}</p>
        </div>
      )}
    </div>
  );
}
