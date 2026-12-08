import { Router } from "express";
import { z } from "zod";
import type { MenuRepository } from "../repositories/menu.repository.js";
import { answerFromMenu, answerItemPrice, answerOrderingQuestion, answerSpiceQuestion, asksForOtherSuggestions, replyToMenuQuestion, type ChatReply } from "../services/chatbot.service.js";

const messageSchema = z.object({
  message: z.string().trim().min(1).max(400),
  tableId: z.number().int().positive().optional(),
  tableCode: z.string().trim().min(1).max(16).optional(),
  cartItemIds: z.array(z.number().int().positive()).max(50).default([]),
  partySize: z.number().int().min(1).max(99).optional(),
  context: z.object({
    question: z.string().trim().min(1).max(400),
    shownItemIds: z.array(z.number().int().positive()).max(30),
  }).optional(),
});

export function createChatbotRouter(
  menuRepository: Pick<MenuRepository, "findAvailableMenu">,
  aiServiceUrl: string,
  audience: "customer" | "staff" = "customer",
  answerStaffTable?: (tableId:number,message:string,tableCode?:string)=>Promise<ChatReply|undefined>,
) {
  const router = Router();
  let aiUnavailableUntil = 0;
  router.post("/message", async (req, res, next) => {
    try {
      const input = messageSchema.parse(req.body);
      if(audience==='staff' && answerStaffTable) {
        const tableAnswer=await answerStaffTable(input.tableId ?? 0,input.message,input.tableCode);
        if(tableAnswer) { res.json({...tableAnswer,provider:'rule-based'}); return; }
      }
      const isFollowUp = asksForOtherSuggestions(input.message);
      const previous = isFollowUp ? input.context : undefined;
      if (isFollowUp && !previous) {
        res.json({ reply: "Bạn muốn xem thêm món theo khẩu vị hoặc loại món nào?", suggestions: [], provider: "rule-based" });
        return;
      }
      const question = previous?.question ?? input.message;
      const shownItemIds = previous?.shownItemIds ?? [];
      const send = (answer: ChatReply, provider: "gemini" | "rule-based") => {
        res.json({
          ...answer,
          provider,
          context: { question, shownItemIds: [...new Set([...shownItemIds, ...answer.suggestions.map(({ id }) => id)])].slice(-30) },
        });
      };
      const orderingAnswer = answerOrderingQuestion(question, audience);
      if (orderingAnswer) {
        send(orderingAnswer, "rule-based");
        return;
      }
      const menu = await menuRepository.findAvailableMenu();
      const menuItems = menu as Parameters<typeof replyToMenuQuestion>[1];
      const excluded = [...new Set([...input.cartItemIds, ...shownItemIds])];
      const localAnswer = answerFromMenu(question, menuItems, excluded)
        ?? answerSpiceQuestion(question, menuItems, input.cartItemIds, shownItemIds)
        ?? answerItemPrice(question, menuItems, excluded);
      if (localAnswer) {
        send(localAnswer, "rule-based");
        return;
      }
      const fallback = () => replyToMenuQuestion(question, menuItems, input.cartItemIds, input.partySize, shownItemIds);
      const simpleSuggestion = /^(?:(?:gợi ý|cho mình|có) )?(?:đồ uống|món chay|món ăn nhẹ)(?: (?:gì|nào|không|nhé))*[?.!]*$/iu;
      if (simpleSuggestion.test(question) || !menuItems.length || Date.now() < aiUnavailableUntil) {
        send(fallback(), "rule-based");
        return;
      }
      const aiMenu = menuItems.filter(({ id }) => !shownItemIds.includes(id)).slice(0, 100);
      try {
        const aiResponse = await fetch(`${aiServiceUrl.replace(/\/$/, "")}/chatbot/recommend`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(45000),
          body: JSON.stringify({
            message: question,
            audience,
            cart_item_ids: input.cartItemIds,
            party_size: input.partySize,
            menu: aiMenu.map(({ id, name, description, category, price }) => ({
              id, name, description, category, price: Number(price),
            })),
          }),
        });
        if (!aiResponse.ok) {
          if (aiResponse.status === 429 || aiResponse.status >= 500) aiUnavailableUntil = Date.now() + 20_000;
          await aiResponse.body?.cancel();
          send(fallback(), "rule-based");
          return;
        }
        const generated = z.object({ reply: z.string().trim().min(1).max(600), suggested_ids: z.array(z.number().int()).max(3) }).parse(await aiResponse.json());
        const allowed = new Map(aiMenu.filter((item) => !excluded.includes(item.id)).map((item) => [item.id, item]));
        const suggestions = [...new Set(generated.suggested_ids)].flatMap((id) => {
          const item = allowed.get(id);
          if (!item) return [];
          return { id: item.id, name: item.name, price: Number(item.price), description: item.description?.trim() || item.category, reason: "Gợi ý theo yêu cầu của bạn" };
        });
        if (previous && !suggestions.length) {
          send(fallback(), "rule-based");
          return;
        }
        send({ reply: generated.reply, suggestions }, "gemini");
      } catch (error) {
        if (error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError")) {
          aiUnavailableUntil = Date.now() + 20_000;
        }
        send(fallback(), "rule-based");
      }
    } catch (error) {
      next(error);
    }
  });
  return router;
}
