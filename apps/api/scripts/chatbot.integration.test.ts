import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import { createChatbotRouter } from "../src/routes/chatbot.routes.js";
import type { ChatMenuItem, ChatReply } from "../src/services/chatbot.service.js";

test("Chatbot uses menu prices and suppresses unverified cards before the AI call", async (t) => {
  const fixture = new URL("../../ai-service/training/chatbot-cases.json", import.meta.url);
  const { test: { menu } } = JSON.parse(await readFile(fixture, "utf8")) as { test: { menu: ChatMenuItem[] } };
  const app = express();
  app.use(express.json());
  let aiCalls = 0;
  let aiAvailable = true;
  app.post("/ai/chatbot/recommend", (_req, res) => {
    aiCalls++;
    if (!aiAvailable) {
      res.sendStatus(503);
      return;
    }
    res.json({ reply: "Mình gợi ý Trà lài.", suggested_ids: [45] });
  });

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  app.use("/chatbot", createChatbotRouter({ findAvailableMenu: async () => menu }, `${base}/ai`));

  const ask = async (message: string, cartItemIds: number[] = []) => {
    const response = await fetch(`${base}/chatbot/message`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, cartItemIds }),
    });
    assert.equal(response.status, 200);
    return await response.json() as ChatReply & { provider: string };
  };
  const ids = (answer: ChatReply) => answer.suggestions.map(({ id }) => id);

  await t.test("quotes the total and keeps both cards, excluding items already in the cart", async () => {
    const question = "Cá kho và một Trà lài tổng bao nhiêu nếu mỗi món một phần?";
    const quote = await ask(question);
    assert.equal(quote.provider, "rule-based");
    assert.match(quote.reply, /100\.000đ/);
    assert.deepEqual(ids(quote), [42, 45]);
    assert.deepEqual(ids(await ask(question, [42])), [45]);
    assert.equal(aiCalls, 0);
  });

  await t.test("applies distinct exclusive and inclusive budget limits to the whole combo", async () => {
    const baseQuestion = "Một phần Cá kho và một Trà lài";
    const over = await ask(`${baseQuestion} dưới 90k thì gợi ý đúng hai món đó nha`);
    assert.match(over.reply, /100\.000đ/);
    assert.deepEqual(ids(over), []);
    assert.deepEqual(ids(await ask(`${baseQuestion} dưới 100 nghìn`)), []);
    assert.deepEqual(ids(await ask(`${baseQuestion} tối đa 100.000đ`)), [42, 45]);
    assert.equal(aiCalls, 0);
  });

  await t.test("keeps cards hidden when an add-on price or allergen information is unknown", async () => {
    const addOn = await ask("Cá kho thêm cơm, chọn giúp mình nếu tổng không quá 85k");
    assert.match(addOn.reply, /chưa đủ thông tin/);
    assert.deepEqual(ids(addOn), []);
    const allergy = await ask("Banh hap co the dung cho nguoi di ung sua chu?");
    assert.match(allergy.reply, /hỏi trực tiếp nhân viên/);
    assert.deepEqual(ids(allergy), []);
    assert.equal(aiCalls, 0);
  });

  await t.test("delegates ambiguous combos and general advice to AI", async () => {
    const before = aiCalls;
    for (const question of [
      "Cá kho và Trà lài và pizza tổng bao nhiêu nếu mỗi món một phần?",
      "Hai Cá kho và một Trà lài tổng bao nhiêu?",
      "Đổi sang đồ uống khác, mình đã chọn Nước sấu",
    ]) {
      assert.equal((await ask(question)).provider, "gemini");
    }
    assert.equal(aiCalls - before, 3);
  });

  await t.test("fallback avoids unchecked budget suggestions when AI is down", async () => {
    aiAvailable = false;
    const answer = await ask("Mình có ngân sách 40 nghìn, chọn giúp một món chay");
    assert.equal(answer.provider, "rule-based");
    assert.match(answer.reply, /chưa thể kiểm tra/);
    assert.deepEqual(ids(answer), []);
    const ordinary = await ask("Cá kho giá bao nhiêu?");
    assert.deepEqual(ids(ordinary), [42]);
  });
});
