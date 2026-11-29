import json
from dataclasses import dataclass
from random import Random
from string import ascii_uppercase


@dataclass(frozen=True)
class SelectionExample:
    prompt: str
    answer: str
    ids_by_code: dict[str, int]


def make_selection_example(prompt: str, answer: str, rng: Random) -> SelectionExample:
    _, marker, context = prompt.partition("\nCâu hỏi khách: ")
    if not marker:
        raise ValueError("Input must use the prompt exported by training.prepare")
    question, context = context.split("\nSố người (nếu có): ", 1)
    party, context = context.split("\nID món đã có trong giỏ: ", 1)
    cart_text, raw_menu = context.split("\nThực đơn hiện đang bán (JSON): ", 1)
    menu = json.loads(raw_menu)
    if len(menu) > len(ascii_uppercase):
        raise ValueError("Selection examples support at most 26 items")
    rng.shuffle(menu)
    cart = set(json.loads(cart_text))
    chosen = set(json.loads(answer)["suggested_ids"])
    ids_by_code = {code: item["id"] for code, item in zip(ascii_uppercase, menu)}
    rows = []
    for code, item in zip(ids_by_code, menu):
        price = f"{item['price']:g}đ" if item.get("price") is not None else "chưa rõ giá"
        description = item.get("description") or "chưa rõ thành phần"
        in_cart = " | đã có trong giỏ" if item["id"] in cart else ""
        rows.append(f"{code}. {item['name']} | {item['category']} | {price} | {description}{in_cart}")
    selection_prompt = (
        "Chọn tối đa 3 món phù hợp từ menu. Chỉ trả mảng mã JSON (ví dụ [\"A\"]). "
        "Loại món đã có trong giỏ. Ngân sách xét tổng theo số suất. "
        "Nếu vượt ngân sách, thiếu giá tùy chọn có giới hạn tiền hoặc không xác minh được dị ứng, trả []. "
        "Nếu khách chỉ hỏi giá món có tên cụ thể, chọn món được hỏi để họ xem.\n"
        f"Số người: {party}\nMenu:\n" + "\n".join(rows) + f"\nKhách hỏi: {question}"
    )
    target = [code for code, item_id in ids_by_code.items() if item_id in chosen]
    return SelectionExample(selection_prompt, json.dumps(target, separators=(",", ":")), ids_by_code)


def selection_ids(text: str, ids_by_code: dict[str, int]) -> list[int] | None:
    try:
        codes = json.loads(text)
    except json.JSONDecodeError:
        return None
    if not isinstance(codes, list) or len(codes) > 3:
        return None
    if any(not isinstance(code, str) or code not in ids_by_code for code in codes):
        return None
    return [ids_by_code[code] for code in codes] if len(set(codes)) == len(codes) else None
