import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import type { Pool } from "mysql2/promise";
import { createStaffApp } from "../src/staff-app.js";
import { createToken } from "../src/auth.js";
import { createChatbotRouter } from "../src/routes/chatbot.routes.js";
import { answerOrderingQuestion, replyToMenuQuestion, type ChatContext, type ChatMenuItem, type ChatReply } from "../src/services/chatbot.service.js";

test("Rule-based chatbot distinguishes spicy, mild and non-spicy requests", () => {
  const menu: ChatMenuItem[] = [
    { id: 1, name: "Lẩu cay", description: "Vị cay sa tế", category: "Món chính", price: 120000 },
    { id: 2, name: "Gà nướng", description: "Muối ớt cay nhẹ", category: "Món chính", price: 90000 },
    { id: 3, name: "Cơm nấm", description: "Nấm và rau củ, không cay", category: "Món chính", price: 50000 },
    { id: 4, name: "haha", description: null, category: "Đồ uống", price: 15000 },
    { id: 5, name: "Cánh gà", description: "Sốt ớt", category: "Món chính", price: 65000 },
  ];
  const answer = (message: string) => replyToMenuQuestion(message, menu);
  const ids = (message: string) => answer(message).suggestions.map(({ id }) => id);

  assert.deepEqual(ids("t hỏi món nào không cay mà"), [3]);
  assert.deepEqual(ids("món nào ít cay?"), [2, 3]);
  assert.equal(ids("mình muốn ăn cay")[0], 1);
  assert.doesNotMatch(answer("t hỏi món nào không cay mà").reply, /thích vị cay/);
  assert.match(answer("món nào ít cay?").reply, /yêu cầu ít cay/);
  assert.equal(answer("món nào ít cay?").suggestions[0].reason, "Theo thực đơn: cay nhẹ");
  assert.match(answer("Lẩu cay có không cay không?").reply, /mức cay: cay/);
  assert.deepEqual(ids("Lẩu cay có không cay không?"), []);
  assert.match(answer("haha có cay không?").reply, /chưa ghi rõ độ cay/);
  assert.deepEqual(ids("haha có cay không?"), []);
  assert.deepEqual(ids("Lẩu cay giá bao nhiêu?"), [1]);
});

test("Staff chatbot requires staff authorization and provides staff-specific help", async (t) => {
  const accounts = new Map([
    [7, { id: 7, username: "staff-test", displayName: "Staff test", role: "staff", sessionVersion: 0 }],
    [8, { id: 8, username: "kitchen-test", displayName: "Kitchen test", role: "kitchen", sessionVersion: 0 }],
  ]);
  const database = {
    query: async (_sql: string, values: unknown[]) => {
      const account = accounts.get(Number(values[0]));
      return [[...(account ? [account] : [])], []];
    },
  } as unknown as Pool;
  const app = createStaffApp(database);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/staff/chatbot/message`;
  const staffToken = createToken({ id: 7, username: "staff-test", displayName: "Staff test", role: "staff", sessionVersion: 0 });
  const kitchenToken = createToken({ id: 8, username: "kitchen-test", displayName: "Kitchen test", role: "kitchen", sessionVersion: 0 });
  const ask = (authorization?: string) => fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json", ...(authorization ? { authorization: `Bearer ${authorization}` } : {}) },
    body: JSON.stringify({ message: "Xem đơn của bàn ở đâu?" }),
  });

  assert.equal((await ask()).status, 401);
  assert.equal((await ask(kitchenToken)).status, 403);
  const response = await ask(staffToken);
  assert.equal(response.status, 200);
  const result = await response.json() as ChatReply;
  assert.match(result.reply, /Sơ đồ bàn/);
});

test("Chatbot uses menu prices and suppresses unverified cards before the AI call", async (t) => {
  const fixture = new URL("../../ai-service/training/chatbot-cases.json", import.meta.url);
  const { test: { menu } } = JSON.parse(await readFile(fixture, "utf8")) as { test: { menu: ChatMenuItem[] } };
  const app = express();
  app.use(express.json());
  let aiCalls = 0;
  let aiAvailable = true;
  let lastAiAudience = "";
  app.post("/ai/chatbot/recommend", (req, res) => {
    aiCalls++;
    lastAiAudience = req.body.audience;
    if (!aiAvailable) {
      res.sendStatus(504);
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
  app.use("/staff-chatbot", createChatbotRouter({ findAvailableMenu: async () => menu }, `${base}/ai`, "staff"));

  const ask = async (message: string, cartItemIds: number[] = [], context?: ChatContext) => {
    const response = await fetch(`${base}/chatbot/message`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, cartItemIds, context }),
    });
    assert.equal(response.status, 200);
    return await response.json() as ChatReply & { provider: string; context?: ChatContext };
  };
  const askStaff = async (message: string) => {
    const response = await fetch(`${base}/staff-chatbot/message`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message }),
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

  await t.test("answers common ordering questions and quotes configured options without Gemini", async () => {
    const fish = menu.find(({ id }) => id === 42)!;
    fish.sizes = [{ name: "Vừa", price: 78000 }, { name: "Lớn", price: 99000 }];
    fish.extras = [{ name: "Cơm", price: 12000 }];
    assert.match((await ask("Cá kho có khẩu phần nào?")).reply, /Lớn: 99\.000đ/);
    assert.match((await ask("Cá kho món thêm bao nhiêu?")).reply, /Cơm: \+12\.000đ/);
    assert.deepEqual(ids(await ask("Cá kho giá bao nhiêu?", [42])), []);
    assert.match((await ask("Xem đơn của tôi")).reply, /Đơn của tôi/);
    assert.match((await ask("Thời gian ra món khoảng bao lâu?")).reply,/theo dõi trạng thái từng món/);
    assert.match(answerOrderingQuestion("Xem đơn của bàn ở đâu?", "staff")?.reply ?? "", /Sơ đồ bàn/);
    assert.equal(aiCalls, 0);
  });

  await t.test("staff assistant gives staff workflow guidance and menu recommendations", async () => {
    const workflow = await askStaff("Xem đơn của bàn ở đâu?");
    assert.equal(workflow.provider, "rule-based");
    assert.match(workflow.reply, /Sơ đồ bàn/);
    const recommendation = await askStaff("Khách muốn đồ uống lạnh nên gợi ý gì?");
    assert.equal(recommendation.provider, "gemini");
    assert.deepEqual(ids(recommendation), [45]);
    assert.equal(lastAiAudience, "staff");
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

  await t.test("keeps the last preference and avoids repeating cards across follow-ups", async () => {
    menu.push(...[51, 52, 53, 54].map((id) => ({
      id, name: `Món ${id}`, description: "Không cay", category: "Món chính", price: 50000,
    })));
    const before = aiCalls;
    const question = "t hỏi món nào không cay mà";
    const first = await ask(question);
    assert.deepEqual(ids(first), [51, 52, 53]);
    assert.equal(first.provider, "rule-based");
    const second = await ask("Còn món nào khác?", [], first.context);
    assert.deepEqual(ids(second), [54]);
    assert.equal(second.context?.question, question);
    assert.deepEqual(ids(await ask("Gợi ý món khác đi", [], second.context)), []);
    assert.deepEqual(ids(await ask("Còn món nào khác?")), []);
    assert.deepEqual(ids(await ask(question, [51], second.context)), [52, 53, 54]);
    assert.equal(aiCalls, before);
  });

  await t.test("fallback avoids unchecked budget suggestions when AI is down", async () => {
    aiAvailable = false;
    const before = aiCalls;
    const answer = await ask("Mình có ngân sách 40 nghìn, chọn giúp một món chay");
    assert.equal(answer.provider, "rule-based");
    assert.match(answer.reply, /chưa thể kiểm tra/);
    assert.deepEqual(ids(answer), []);
    const ordinary = await ask("Cá kho giá bao nhiêu?");
    assert.deepEqual(ids(ordinary), [42]);
    assert.equal((await ask("Thủ đô nước Pháp là gì?")).suggestions.length, 0);
    assert.equal(aiCalls - before, 1);
  });
});
