import json
import os
import re
from pathlib import Path
from statistics import median
from time import perf_counter

from google.genai.errors import APIError

from app.config import load_gemini_env
from app.schemas import ChatbotRecommendRequest
from app.services.gemini_chatbot import active_gemini_model, recommend_with_gemini


def quoted_amounts(reply: str) -> set[int]:
    pattern = r"(?<![\d.,])(\d{1,3}(?:[.,\s]\d{3})+|\d+)\s*(k|nghìn|ngàn|đồng|vnđ|vnd|đ|₫)(?!\w)"
    amounts = set()
    for number, unit in re.findall(pattern, reply.casefold()):
        amount = int(re.sub(r"\D", "", number))
        amounts.add(amount * 1000 if unit in {"k", "nghìn", "ngàn"} else amount)
    return amounts


def main() -> int:
    load_gemini_env()
    if not any(os.getenv(key, "").strip() for key in ("GEMINI_API_KEY", "GEMINI_TUNED_ENDPOINT")):
        print("Chưa có GEMINI_API_KEY hoặc GEMINI_TUNED_ENDPOINT.")
        return 2

    cases_path = Path(__file__).with_name("chatbot-cases.json")
    test = json.loads(cases_path.read_text(encoding="utf-8"))["test"]
    total = len(test["cases"])
    print(f"Model: {active_gemini_model()} | {total} câu kiểm thử giả lập", flush=True)

    latencies = []
    correct_ids = checked_prices = correct_prices = failed = 0
    for index, case in enumerate(test["cases"], start=1):
        request = ChatbotRecommendRequest(
            message=case["question"],
            menu=test["menu"],
            cart_item_ids=case.get("cart", []),
            party_size=case.get("party_size"),
        )
        print(f"\n[{index}/{total}] {request.message}", flush=True)
        start = perf_counter()
        try:
            result = recommend_with_gemini(request)
        except Exception as error:
            failed += 1
            # Provider error messages may include request details. Show only type and HTTP code.
            code = error.code if isinstance(error, APIError) else None
            detail = f"HTTP {code}" if code else type(error).__name__
            print(f"  Gọi Gemini lỗi: {detail} ({perf_counter() - start:.2f}s)")
            if code in {400, 401, 403, 404, 429} or isinstance(error, OSError):
                print("  Dừng lượt chạy này vì lỗi cấu hình, kết nối hoặc quota.")
                break
            continue

        elapsed = perf_counter() - start
        latencies.append(elapsed)
        ids_match = set(result.suggested_ids) == set(case["ids"])
        correct_ids += ids_match
        print(f"  ID {'đúng' if ids_match else 'lệch'}: {result.suggested_ids} | mong đợi: {case['ids']} | {elapsed:.2f}s")
        print(f"  Gemini: {result.reply}")
        print(f"  Đáp án tham chiếu: {case['reply']}")
        if expected_amounts := case.get("amounts"):
            checked_prices += 1
            has_amounts = set(expected_amounts) <= quoted_amounts(result.reply)
            correct_prices += has_amounts
            label = "có" if has_amounts else "thiếu"
            print(f"  Giá: {label} số tiền mong đợi {expected_amounts} VND")

    print(f"\nNhận phản hồi: {len(latencies)}/{total} | lỗi: {failed} | chưa chạy: {total - len(latencies) - failed}")
    print(f"Đúng tập ID: {correct_ids}/{len(latencies)} | có số tiền mong đợi: {correct_prices}/{checked_prices}")
    if latencies:
        print(f"Thời gian gọi model trung vị: {median(latencies):.2f}s")
        print("Đọc đối chiếu hai câu trả lời để chấm ngữ nghĩa, phép tính và cách xử lý thông tin thiếu.")
    return int(failed > 0 or not latencies)


if __name__ == "__main__":
    raise SystemExit(main())
