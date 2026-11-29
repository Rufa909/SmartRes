export type ChatMenuItem = {
  id: number;
  name: string;
  description: string | null;
  price: number | string;
  category: string;
};

export type ChatSuggestion = {
  id: number;
  name: string;
  price: number;
  description: string;
  reason: string;
};

export type ChatReply = { reply: string; suggestions: ChatSuggestion[] };

function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("vi").replace(/đ/g, "d");
}

const menuWords = (value: string) => normalize(value).replace(/[^a-z0-9]+/g, " ").trim();
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const formatPrice = (price: number) => `${new Intl.NumberFormat("vi-VN").format(price)}đ`;

function budgetLimit(text: string) {
  const matches = [...text.matchAll(/\b(duoi|thap hon|it hon|toi da|khong qua|khong vuot|chi co|ngan sach)\s+(\d{1,3}(?:[., ]\d{3})+|\d+)\s*(nghin|ngan|dong|vnd|k|d)?(?![\w.,]\d|\w)/g)]
    .filter(([, , amount, unit]) => unit || /[., ]/.test(amount) || Number(amount) >= 1000);
  if (matches.length !== 1) return undefined;
  const [, label, amount, unit] = matches[0];
  const value = Number(amount.replace(/[., ]/g, "")) * (/^(?:k|nghin|ngan)$/.test(unit ?? "") ? 1000 : 1);
  if (!Number.isSafeInteger(value * 100)) return undefined;
  return { value, exclusive: /^(?:duoi|thap hon|it hon)$/.test(label) };
}

export function answerFromMenu(
  message: string,
  menu: ChatMenuItem[],
  cartItemIds: number[] = [],
): ChatReply | undefined {
  const text = normalize(message);
  const words = menuWords(message);
  // Menu descriptions are not verified allergen or cross-contact data.
  if (/\bdi ung\b/.test(words)) return {
    reply: "Mình chưa có dữ liệu để xác nhận món phù hợp với người dị ứng. Bạn hỏi trực tiếp nhân viên về thành phần và nguy cơ nhiễm chéo trước khi gọi món nhé.",
    suggestions: [],
  };

  const budget = budgetLimit(text);
  const hasBudget = Boolean(budget) || /\bngan sach\b/.test(words);
  const hasOptions = /\b(?:(?:phan|mon|tuy chon) them|phu thu|(?:phan|size|khau phan) (?:lon|nho|vua)|them (?!vao gio\b|thong tin\b))\b/.test(words);
  if (hasBudget && hasOptions) return {
    reply: "Mình chưa đủ thông tin về khẩu phần hoặc món thêm để xác nhận tổng trong ngân sách. Bạn kiểm tra các tùy chọn và giá trong thực đơn nhé.",
    suggestions: [],
  };

  if (!menu.length || hasOptions || !(hasBudget || /\b(?:tong|tam tinh|het bao nhieu)\b/.test(words))) return undefined;

  const byName = new Map<string, ChatMenuItem | null>();
  for (const item of menu) {
    const name = menuWords(item.name);
    if (name.length >= 3) byName.set(name, byName.has(name) ? null : item);
  }
  if (!byName.size) return undefined;
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map(escapeRegex).join("|");
  const mentions = [...words.matchAll(new RegExp(`\\b(?:${names})\\b`, "g"))];
  if (mentions.length < 2 || mentions.length > 3 || new Set(mentions.map(([name]) => name)).size !== mentions.length) return undefined;

  const last = mentions[mentions.length - 1];
  const suffix = words.slice(last.index + last[0].length).trim();
  const priceQuestion = /^(?:tong(?: gia)?(?: la)?|tam tinh(?: la)?|het) bao nhieu(?: tien)?(?: neu moi mon (?:mot|1) (?:phan|suat|to|ly|dia|chen|cai))?(?: vay| nhe| nha)?$/;
  const budgetQuestion = /^(?:tong (?:la )?)?(?:duoi|thap hon|it hon|toi da|khong qua|khong vuot|ngan sach) \d+(?: \d{3})*(?: ?(?:k|nghin|ngan|dong|vnd|d))?(?: thi goi y(?: dung (?:hai|ba|2|3) mon do)?)?(?: vay| nhe| nha| khong)?$/;
  if (!priceQuestion.test(suffix) && !(budget && budgetQuestion.test(suffix))) return undefined;

  const oneEach = /\bmoi mon (?:mot|1) (?:phan|suat|to|ly|dia|chen|cai)\b/.test(suffix);
  const one = "(?:mot|1)(?: (?:phan|suat|to|ly|dia|chen|cai))?";
  if (!new RegExp(`^(?:(?:cho minh hoi|cho toi hoi|tinh giup minh|goi) )?(?:${one})${oneEach ? "?" : ""}$`)
    .test(words.slice(0, mentions[0].index).trim())) return undefined;

  for (let index = 1; index < mentions.length; index++) {
    const previous = mentions[index - 1];
    const between = words.slice(previous.index + previous[0].length, mentions[index].index).trim();
    if (!new RegExp(`^(?:va|voi|kem|cong)(?: ${one})${oneEach ? "?" : ""}$`).test(between)) return undefined;
  }

  const items = mentions.map(([name]) => byName.get(name));
  if (items.some((item) => !item || !Number.isFinite(Number(item.price)) || Number(item.price) < 0)) return undefined;
  const quoted = items.filter((item): item is ChatMenuItem => Boolean(item));
  const cents = quoted.reduce((sum, item) => sum + Math.round(Number(item.price) * 100), 0);
  if (!Number.isSafeInteger(cents)) return undefined;
  const total = cents / 100;
  const summary = `${quoted.map((item) => `${item.name} (${formatPrice(Number(item.price))})`).join(" và ")} tạm tính ${formatPrice(total)} theo giá cơ bản, mỗi món một suất.`;
  if (hasBudget && !budget) return { reply: `${summary} Bạn cho mình biết mức ngân sách tối đa nhé.`, suggestions: [] };
  if (budget && (budget.exclusive ? total >= budget.value : total > budget.value)) return {
    reply: `${summary} Tổ hợp này không đáp ứng mức ngân sách ${budget.exclusive ? "dưới" : "tối đa"} ${formatPrice(budget.value)}.`,
    suggestions: [],
  };

  return {
    reply: summary,
    suggestions: quoted.filter((item) => !cartItemIds.includes(item.id)).map((item) => ({
      id: item.id, name: item.name, price: Number(item.price),
      description: item.description?.trim() || item.category,
      reason: "Món trong phần tạm tính",
    })),
  };
}

export function replyToMenuQuestion(
  message: string,
  menu: ChatMenuItem[],
  cartItemIds: number[] = [],
  partySize?: number,
): ChatReply {
  const text = normalize(message.trim());
  if (budgetLimit(text) || /\bngan sach\b/.test(text)) return {
    reply: "Mình chưa thể kiểm tra các món phù hợp với ngân sách lúc này. Bạn có thể xem giá trong thực đơn hoặc hỏi nhân viên nhé.",
    suggestions: [],
  };
  const available = menu.filter((item) => !cartItemIds.includes(item.id));
  const mentioned = available.find((item) => {
    const name = normalize(item.name);
    return name.length >= 3 && (text.includes(name) || name.split(/\s+/).filter((word) => word.length > 2).every((word) => text.includes(word)));
  });

  if (!menu.length) return { reply: "Hiện thực đơn chưa có món đang bán. Bạn thử hỏi nhân viên giúp nhé.", suggestions: [] };

  if (mentioned) {
    const price = Number(mentioned.price);
    const description = mentioned.description?.trim();
    return {
      reply: `${mentioned.name} hiện có giá ${formatPrice(price)}.${description ? ` ${description}` : " Đây là món đang có trong thực đơn."}`,
      suggestions: [{ id: mentioned.id, name: mentioned.name, price, description: description || mentioned.category, reason: "Món bạn vừa hỏi" }],
    };
  }

  const wantsDrink = /nuoc|uong|tra|cafe|ca phe|giai khat/.test(text);
  const wantsVegetarian = /chay|rau|khong thit/.test(text);
  const wantsLight = /nhe|an vat|trang mieng|dessert|ngot/.test(text);
  const wantsSpicy = /cay|sa te/.test(text);
  const candidates = available.map((item) => {
    const haystack = normalize(`${item.name} ${item.description || ""} ${item.category}`);
    let score = 0;
    if (wantsDrink && /nuoc|uong|tra|cafe|ca phe|drink/.test(normalize(item.category + " " + item.name))) score += 5;
    if (wantsVegetarian && /rau|chay|nam|cu|dau/.test(haystack)) score += 4;
    if (wantsLight && /banh|kem|che|goi|salad|trang mieng|an vat/.test(haystack)) score += 4;
    if (wantsSpicy && /cay|sa te|ot/.test(haystack)) score += 3;
    if (/goi y|tu van|mon nao|an gi|phu hop|de xuat|recommend/.test(text)) score += 1;
    return { item, score };
  }).sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name, "vi"));

  const picks = candidates.slice(0, Math.min(3, candidates.length));
  const groupText = partySize ? `cho nhóm ${partySize} người` : "";
  const lead = wantsDrink ? "Nếu bạn muốn đồ uống" : wantsVegetarian ? "Nếu bạn đang tìm món chay hoặc nhiều rau" : wantsLight ? "Nếu muốn ăn nhẹ hoặc tráng miệng" : wantsSpicy ? "Nếu bạn thích vị cay" : "Mình gợi ý vài món đang bán";
  return {
    reply: `${lead} ${groupText}, bạn có thể tham khảo các món dưới đây. Mình chỉ gợi ý món đang có trong thực đơn; bạn chọn món để thêm vào giỏ nhé.`,
    suggestions: picks.map(({ item }) => ({
      id: item.id,
      name: item.name,
      price: Number(item.price),
      description: item.description?.trim() || item.category,
      reason: wantsDrink ? "Gợi ý đồ uống" : wantsVegetarian ? "Gợi ý món nhiều rau" : wantsLight ? "Gợi ý ăn nhẹ" : wantsSpicy ? "Dành cho khẩu vị cay" : "Đang có trong thực đơn",
    })),
  };
}
