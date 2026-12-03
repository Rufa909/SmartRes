"use client";

import { LoaderCircle, MessageCircle, Send, UtensilsCrossed, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

type MenuItem = { id: number; name: string; price: number; description: string; category: string; color: string; symbol: string; imageUrl?: string | null };
type ChatLine = { id: number; role: "assistant" | "user"; text: string; provider?: "gemini" | "rule-based"; suggestions?: Array<{ id: number; name: string; price: number; description: string; reason: string }> };
type ChatContext = { question: string; shownItemIds: number[] };

const money = (value: number) => `${new Intl.NumberFormat("vi-VN").format(value)}đ`;

export function MenuChatbot({ cartItemIds, canOrder, open, onOpenChange, onAdd }: { cartItemIds: number[]; canOrder: boolean; open: boolean; onOpenChange: (open: boolean) => void; onAdd: (item: MenuItem) => boolean }) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<ChatLine[]>([{ id: 1, role: "assistant", text: "Chào bạn! Hôm nay bạn muốn thưởng thức món gì? Mình có thể gợi ý món chính, món ăn nhẹ hoặc đồ uống từ thực đơn của quán." }]);
  const endRef = useRef<HTMLDivElement>(null);
  const contextRef = useRef<ChatContext | undefined>(undefined);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [lines, open]);

  async function sendMessage(event?: FormEvent, suggestedText?: string) {
    event?.preventDefault();
    const message = (suggestedText ?? draft).trim();
    if (!message || busy) return;
    const userLine: ChatLine = { id: Date.now(), role: "user", text: message };
    setLines((current) => [...current, userLine]);
    setDraft("");
    setBusy(true);
    try {
      const response = await fetch("/api/customer/chatbot/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, cartItemIds, context: contextRef.current }),
      });
      const data = await response.json() as { reply?: string; suggestions?: ChatLine["suggestions"]; provider?: ChatLine["provider"]; context?: ChatContext };
      if (!response.ok) throw new Error("Mình chưa thể gợi ý món lúc này. Bạn thử lại sau nhé.");
      contextRef.current = data.context;
      setLines((current) => [...current, { id: Date.now() + 1, role: "assistant", text: data.reply || "Bạn nói rõ thêm một chút nhé.", suggestions: data.suggestions, provider: data.provider }]);
    } catch (error) {
      setLines((current) => [...current, { id: Date.now() + 1, role: "assistant", text: error instanceof Error ? error.message : "Mình chưa kết nối được. Bạn thử lại sau nhé." }]);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" onClick={() => onOpenChange(true)} className="fixed bottom-6 right-6 z-40 hidden items-center gap-2 rounded-full bg-slate-950 px-4 py-3 text-sm font-bold text-white shadow-xl shadow-slate-950/20 transition hover:bg-brand xl:inline-flex" aria-label="Mở gợi ý món">
      <MessageCircle size={18} /><span>Gợi ý món</span>
    </button>
    <button type="button" onClick={() => onOpenChange(true)} className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-40 grid h-12 w-12 place-items-center rounded-full bg-brand text-white shadow-xl shadow-brand/30 ring-4 ring-white/90 transition hover:bg-brand/90 xl:hidden" aria-label="Mở gợi ý món">
      <MessageCircle size={20} />
    </button>
    {open && <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/35 sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-label="Gợi ý món">
      <section className="flex h-[min(680px,92dvh)] w-full max-w-md flex-col overflow-hidden rounded-t-[28px] bg-white shadow-2xl sm:h-[min(680px,88dvh)] sm:rounded-[28px]">
        <header className="flex items-center justify-between bg-slate-950 px-5 py-4 text-white">
          <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-2xl bg-white/10 text-white"><UtensilsCrossed size={20} /></span><div><h2 className="font-black">Gợi ý món cho bạn</h2><p className="text-xs text-white/65">Chọn món hợp khẩu vị</p></div></div>
          <button type="button" onClick={() => onOpenChange(false)} className="grid h-9 w-9 place-items-center rounded-full bg-white/10" aria-label="Đóng cửa sổ gợi ý món"><X size={18} /></button>
        </header>
        <div className="flex-1 space-y-4 overflow-y-auto bg-[#f7f7fa] p-4" aria-live="polite">
          {lines.map((line) => <div key={line.id} className={`flex ${line.role === "user" ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[90%] rounded-2xl px-3.5 py-3 ${line.role === "user" ? "rounded-br-md bg-brand text-white" : "rounded-bl-md border border-slate-200 bg-white text-slate-800"}`}>
              <p className="whitespace-pre-wrap text-sm leading-5">{line.text}</p>
              {line.suggestions?.map((suggestion) => <article key={suggestion.id} className="mt-3 rounded-xl border border-slate-200 bg-white p-3 text-slate-900">
                <div className="flex items-start justify-between gap-2"><div><p className="text-sm font-black">{suggestion.name}</p><p className="mt-0.5 text-[11px] text-slate-500">{suggestion.reason}</p></div><span className="shrink-0 text-xs font-black text-brand">{money(suggestion.price)}</span></div>
                {suggestion.description && <p className="mt-2 line-clamp-2 text-xs leading-4 text-slate-500">{suggestion.description}</p>}
                <button type="button" disabled={!canOrder} onClick={() => { const added = onAdd({ ...suggestion, category: "", color: "#fff0eb", symbol: "🍽️" }); setLines((current) => [...current, { id: Date.now(), role: "assistant", text: added ? `Đã thêm ${suggestion.name} vào giỏ. Bạn có thể xem lại trước khi gọi món nhé.` : canOrder ? `Món ${suggestion.name} vừa hết, mình chưa thể thêm vào giỏ.` : 'Bạn vui lòng báo nhân viên để được hỗ trợ gọi món tại bàn nhé.' }]); }} className="mt-2 rounded-lg bg-brand/10 px-3 py-1.5 text-xs font-bold text-brand hover:bg-brand hover:text-white disabled:cursor-not-allowed disabled:opacity-50">{canOrder ? 'Thêm vào giỏ' : 'Báo nhân viên để gọi món'}</button>
              </article>)}
            </div>
          </div>)}
          {busy && <div className="inline-flex items-center gap-2 rounded-2xl bg-white px-3 py-2 text-xs text-slate-500"><LoaderCircle size={14} className="animate-spin" /> Đang tìm món hợp với bạn…</div>}
          <div ref={endRef} />
        </div>
        <div className="flex gap-2 overflow-x-auto border-t border-slate-100 px-4 py-2.5">
          {["Món nào dễ ăn?", "Có món chay không?", "Gợi ý đồ uống"].map((text) => <button key={text} type="button" disabled={busy} onClick={() => void sendMessage(undefined, text)} className="shrink-0 rounded-full border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 disabled:opacity-50">{text}</button>)}
        </div>
        <form onSubmit={(event) => void sendMessage(event)} className="flex items-center gap-2 border-t border-slate-100 p-3 pb-[max(12px,env(safe-area-inset-bottom))]">
          <input value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={400} placeholder="Ví dụ: Món nào ít cay?" className="h-11 min-w-0 flex-1 rounded-xl bg-slate-100 px-4 text-sm outline-none focus:ring-2 focus:ring-brand/30" />
          <button type="submit" disabled={!draft.trim() || busy} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand text-white disabled:opacity-50" aria-label="Gửi tin nhắn"><Send size={17} /></button>
        </form>
      </section>
    </div>}
  </>;
}
