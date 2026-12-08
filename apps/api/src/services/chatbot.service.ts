export type ChatMenuItem = {
  id: number;
  name: string;
  description: string | null;
  price: number | string;
  category: string;
  sizes?: { name: string; price: number }[];
  extras?: { name: string; price: number }[];
};

export type ChatSuggestion = {
  id: number;
  name: string;
  price: number;
  description: string;
  reason: string;
};

export type ChatReply = { reply: string; suggestions: ChatSuggestion[] };
export type ChatContext = { question: string; shownItemIds: number[] };

function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("vi").replace(/đ/g, "d");
}

const menuWords = (value: string) => normalize(value).replace(/[^a-z0-9]+/g, " ").trim();
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const formatPrice = (price: number) => `${new Intl.NumberFormat("vi-VN").format(price)}đ`;

type SpicePreference = "spicy" | "mild" | "not-spicy";
const mildSpice = /\b(?:it cay|cay it|cay nhe|hoi cay|khong qua cay)\b/;

function spicePreference(value: string): SpicePreference | undefined {
  const words = menuWords(value);
  if (/\b(?:khong|ko|k|chang|dung|tranh|ne) (?:thich )?(?:an )?(?:duoc )?(?:vi )?cay\b/.test(words)) return "not-spicy";
  if (mildSpice.test(words)) return "mild";
  if (/\b(?:cay|sa te)\b/.test(words)) return "spicy";
}

function itemSpiceLevel(item: ChatMenuItem): SpicePreference | undefined {
  const description = menuWords(item.description ?? "");
  const name = menuWords(item.name);
  if (mildSpice.test(description) || mildSpice.test(name)) return "mild";
  const noSpice = /\b(?:khong cay|vi khong cay)\b/;
  const markers = /\b(?:cay|sa te|ot(?! chuong\b))\b/;
  // Chili in the name or description makes an otherwise ambiguous item unsuitable for non-spicy requests.
  if ([name, description].some((words) => markers.test(words.replace(/\bkhong cay\b/g, "").replace(/\bkhong (?:co |dung |them )?(?:ot|sa te)\b/g, "")))) return "spicy";
  if (noSpice.test(description) || noSpice.test(name)) return "not-spicy";
}

export function asksForOtherSuggestions(message: string) {
  return /^(?:(?:con|co|cho minh|goi y|doi sang|thu|tim|them) )*(?:mon|do uong|lua chon)(?: nao)? khac(?: (?:khong|di|nhe|nha|khong vay|thi sao))?$/.test(menuWords(message));
}

function namedItems(message: string, menu: ChatMenuItem[]) {
  const words = menuWords(message);
  return menu.filter((item) => {
    const name = menuWords(item.name);
    return name.length >= 3 && new RegExp(`\\b${escapeRegex(name)}\\b`).test(words);
  });
}

const spiceLabel = { spicy: "cay", mild: "cay nhẹ", "not-spicy": "không cay" };

function isVegetarian(item: ChatMenuItem) {
  const description = menuWords(item.description ?? "");
  return /\b(?:mon chay|thuan chay|bun chay|com chay)\b/.test(description.replace(/\bkhong phai mon chay\b/g, ""));
}

function suggestion(item: ChatMenuItem, reason: string): ChatSuggestion {
  return { id: item.id, name: item.name, price: Number(item.price), description: item.description?.trim() || item.category, reason };
}

export function answerOrderingQuestion(message: string, audience: "customer" | "staff"): ChatReply | undefined {
  const words = menuWords(message);
  let reply: string | undefined;
  if (/\b(?:don cua toi|kiem tra don|xem don|trang thai don|mon (?:da gui|da goi)|bao gio co mon|mon den dau|mon xong chua|mon da xong chua)\b/.test(words)) {
    reply = audience === "staff"
      ? "Mở Sơ đồ bàn và chọn bàn cần kiểm tra. Chi tiết bàn hiển thị từng món từ Chờ bếp đến Đã phục vụ."
      : "Mở Đơn của tôi để xem món đã gửi và tiến độ từng món trong lượt bàn hiện tại. Món còn trong giỏ sẽ hiện sau khi bạn xác nhận gửi đơn.";
  } else if (/\b(?:thoi gian ra mon|bao lau (?:co|ra|xong) mon|mat bao lau (?:de )?(?:ra|lam) mon|thoi gian cho mon|mon lam bao lau)\b/.test(words)) {
    reply = audience === "staff"
      ? "Thời gian tùy món và lượng đơn đang chờ. Mở Sơ đồ bàn để xem trạng thái từng món; món nào chờ lâu có thể báo bếp kiểm tra."
      : "Thời gian ra món tùy món và lượng đơn đang chờ nên mình chưa thể hẹn chính xác. Bạn mở Đơn của tôi để theo dõi trạng thái từng món nhé.";
  } else if (/\b(?:thanh toan|tinh tien|tinh bill|tra tien)\b/.test(words)) {
    reply = audience === "staff"
      ? "Mở chi tiết bàn, kiểm tra đơn rồi chọn Yêu cầu thanh toán. Thu ngân sẽ xử lý hóa đơn của bàn."
      : "Mở Đơn của tôi, tìm mục Thanh toán cho bàn này rồi chọn tiền mặt hoặc chuyển khoản nếu có. Bạn cũng có thể gọi nhân viên để được hỗ trợ.";
  } else if (/\b(?:goi nhan vien|bao nhan vien|gap nhan vien)\b/.test(words)) {
    reply = audience === "staff"
      ? "Bạn có thể kiểm tra yêu cầu hỗ trợ của khách trong app nhân viên."
      : "Chạm Gọi nhân viên trên trang thực đơn để gửi yêu cầu hỗ trợ tới bàn của bạn.";
  } else if (/^(?:cach goi mon|goi mon (?:sao|the nao|nhu the nao)|(?:lam sao|lam the nao) de (?:goi mon|gui don)|cach gui don)$/.test(words)) {
    reply = audience === "staff"
      ? "Chọn bàn rồi mở Gọi thêm món. Chọn món, kiểm tra giỏ và xác nhận gửi bếp."
      : "Chọn món trong thực đơn, thêm vào giỏ rồi mở giỏ để kiểm tra và xác nhận gọi món.";
  }
  return reply ? { reply, suggestions: [] } : undefined;
}

export function answerItemPrice(message: string, menu: ChatMenuItem[], excluded: number[]): ChatReply | undefined {
  const named = namedItems(message, menu);
  if (named.length !== 1 || budgetLimit(normalize(message))) return;
  const [item] = named;
  const question = menuWords(message).replace(new RegExp(`\\b${escapeRegex(menuWords(item.name))}\\b`, "g"), " ").replace(/\s+/g, " ").trim();
  if (!/^(?:(?:cho minh hoi|cho toi hoi) )?(?:gia(?: co ban)?(?: la)? bao nhieu(?: tien)?|bao nhieu(?: tien)?|co (?:nhung )?(?:khau phan|size|mon them)(?: nao)?|(?:gia )?(?:khau phan|size|mon them)(?: gia)? bao nhieu(?: tien)?)(?: (?:vay|nhe|nha))?$/.test(question)) return;
  const prices = (item.sizes ?? []).map(({ name, price }) => `${name}: ${formatPrice(price)}`);
  const extras = (item.extras ?? []).map(({ name, price }) => `${name}: +${formatPrice(price)}`);
  const asksExtras = /\bmon them\b/.test(question);
  const details = asksExtras
    ? extras.length ? `Món thêm: ${extras.join(", ")}.` : "Thực đơn hiện chưa liệt kê món thêm cho món này."
    : prices.length ? `Giá theo khẩu phần: ${prices.join(", ")}.` : `Giá cơ bản: ${formatPrice(Number(item.price))}.`;
  return {
    reply: `${item.name}. ${details}`,
    suggestions: excluded.includes(item.id) ? [] : [suggestion(item, "Xem món trong thực đơn")],
  };
}

export function answerSpiceQuestion(
  message: string, menu: ChatMenuItem[], cartItemIds: number[] = [], shownItemIds: number[] = [],
): ChatReply | undefined {
  const named = namedItems(message, menu);
  let words = menuWords(message);
  for (const item of named) {
    words = words.replace(new RegExp(`\\b${escapeRegex(menuWords(item.name))}\\b`, "g"), " ");
  }
  const preference = spicePreference(words);
  if (!preference) return;

  if (/\b(?:ngan sach|tong|tam tinh|bao nhieu tien|gia)\b/.test(words) || budgetLimit(normalize(message))) return {
    reply: "Mình chưa thể kiểm tra đồng thời độ cay và mức giá theo yêu cầu này. Bạn có thể hỏi độ cay của một món cụ thể hoặc xem giá trong thực đơn nhé.",
    suggestions: [],
  };

  const matches = (level: SpicePreference | undefined) =>
    level === preference || (preference === "mild" && level === "not-spicy") || (preference === "spicy" && level === "mild");

  if (named.length === 1 && shownItemIds.length === 0) {
    const item = named[0];
    const level = itemSpiceLevel(item);
    return {
      reply: level
        ? `Theo thông tin trong thực đơn, ${item.name} có mức cay: ${spiceLabel[level]}.`
        : `Thực đơn chưa ghi rõ độ cay của ${item.name}. Bạn hỏi nhân viên về cách chế biến nhé.`,
      suggestions: level && matches(level) && !cartItemIds.includes(item.id)
        ? [suggestion(item, `Theo thực đơn: ${spiceLabel[level]}`)] : [],
    };
  }

  const excluded = new Set([...cartItemIds, ...shownItemIds]);
  const wantsDrink = /\b(?:do uong|thuc uong|nuoc uong|giai khat)\b/.test(words);
  const wantsVegetarian = /\b(?:chay|khong thit)\b/.test(words);
  const picks = menu.flatMap((item) => {
    if (excluded.has(item.id)) return [];
    if (wantsDrink && !/\b(?:do uong|thuc uong)\b/.test(menuWords(item.category))) return [];
    if (wantsVegetarian && !isVegetarian(item)) return [];
    const level = itemSpiceLevel(item);
    return level && matches(level) ? [{ item, level }] : [];
  }).sort((a, b) => Number(b.level === preference) - Number(a.level === preference)).slice(0, 3);

  if (!picks.length) return {
    reply: `Mình chưa tìm được ${shownItemIds.length ? "lựa chọn khác" : "món"} có thông tin độ cay phù hợp. Bạn có thể hỏi nhân viên về món có thể chế biến theo khẩu vị nhé.`,
    suggestions: [],
  };
  const request = preference === "mild" ? "ít cay" : spiceLabel[preference];
  return {
    reply: `Với yêu cầu ${request}, bạn có thể xem các món dưới đây. Mức cay dựa trên thông tin trong thực đơn.`,
    suggestions: picks.map(({ item, level }) => suggestion(item, `Theo thực đơn: ${spiceLabel[level]}`)),
  };
}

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
    reply: "Mình chưa thể xác nhận món an toàn cho người dị ứng. Bạn vui lòng hỏi trực tiếp nhân viên về thành phần và cách chế biến trước khi gọi món nhé.",
    suggestions: [],
  };

  const budget = budgetLimit(text);
  const hasBudget = Boolean(budget) || /\bngan sach\b/.test(words);
  const hasOptions = /\b(?:(?:phan|mon|tuy chon) them|phu thu|(?:phan|size|khau phan) (?:lon|nho|vua)|them (?!vao gio\b|thong tin\b))\b/.test(words);
  if (hasBudget && hasOptions) return {
    reply: "Mình chưa đủ thông tin về giá khẩu phần hoặc món thêm để xác nhận tổng trong ngân sách. Bạn xem các lựa chọn trong thực đơn để biết tổng tiền chính xác nhé.",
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
  const summary = `${quoted.map((item) => `${item.name} (${formatPrice(Number(item.price))})`).join(" và ")} có giá tổng cộng ${formatPrice(total)} theo khẩu phần cơ bản, mỗi món một phần.`;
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
  shownItemIds: number[] = [],
): ChatReply {
  const text = normalize(message.trim());
  if (budgetLimit(text) || /\bngan sach\b/.test(text)) return {
    reply: "Mình chưa thể kiểm tra món phù hợp với mức chi này. Bạn xem giá trong thực đơn hoặc nhờ nhân viên tư vấn thêm nhé.",
    suggestions: [],
  };
  const spiceAnswer = answerSpiceQuestion(message, menu, cartItemIds, shownItemIds);
  if (spiceAnswer) return spiceAnswer;
  const available = menu.filter((item) => !cartItemIds.includes(item.id) && !shownItemIds.includes(item.id));
  const mentioned = shownItemIds.length ? undefined : namedItems(message, available).sort((a, b) => b.name.length - a.name.length)[0];

  if (!menu.length) return { reply: "Thực đơn hiện chưa có món để gợi ý. Bạn vui lòng hỏi nhân viên để được hỗ trợ nhé.", suggestions: [] };

  if (mentioned) {
    const price = Number(mentioned.price);
    const description = mentioned.description?.trim();
    return {
      reply: `${mentioned.name} có giá ${formatPrice(price)}.${description ? ` ${description}` : " Món này hiện có trong thực đơn."}`,
      suggestions: [{ id: mentioned.id, name: mentioned.name, price, description: description || mentioned.category, reason: "Món bạn vừa hỏi" }],
    };
  }

  const wantsDrink = /\b(?:do uong|thuc uong|nuoc uong|giai khat|cafe|ca phe|tra sua|uong gi)\b/.test(text);
  const wantsVegetarian = /\b(?:chay|khong thit)\b/.test(text);
  const wantsLight = /\b(?:an nhe|an vat|trang mieng|dessert|ngot)\b/.test(text);
  if (!(wantsDrink || wantsVegetarian || wantsLight || /\b(?:goi y mon|mon nao|an gi|mon de an|nhom dong|mon chinh|tu van mon)\b/.test(text))) {
    return { reply: "Bạn muốn hỏi giá món nào, tìm món theo khẩu vị hay cần hướng dẫn gọi món?", suggestions: [] };
  }
  const picks = available.filter((item) => {
    const category = menuWords(item.category);
    if (wantsDrink && !/\b(?:do uong|thuc uong)\b/.test(category)) return false;
    if (wantsVegetarian && !isVegetarian(item)) return false;
    if (wantsLight && !/\b(?:khai vi|an vat|trang mieng)\b/.test(category)) return false;
    return true;
  }).slice(0, 3);
  const groupText = partySize ? ` cho nhóm ${partySize} người` : "";
  if (!picks.length) return {
    reply: "Mình chưa tìm được món phù hợp trong thực đơn. Bạn muốn xem loại món nào?",
    suggestions: [],
  };
  const lead = wantsDrink ? "Mình có vài gợi ý đồ uống" : wantsVegetarian ? "Mình có vài gợi ý món chay" : wantsLight ? "Mình có vài gợi ý món ăn nhẹ" : "Mình có vài gợi ý từ thực đơn";
  return {
    reply: `${lead}${groupText}. Bạn có thể xem các món dưới đây nhé.`,
    suggestions: picks.map((item) => suggestion(item, "Đang có trong thực đơn")),
  };
}
