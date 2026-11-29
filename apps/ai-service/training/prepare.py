import argparse
import json
from pathlib import Path

from app.schemas import ChatbotRecommendRequest, ChatbotRecommendResponse
from app.services.gemini_chatbot import build_recommendation_prompt
from training.synthetic_cases import synthetic_training_groups


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate and export SmartRes chatbot examples.")
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()
    source = Path(__file__).with_name("chatbot-cases.json")
    splits = json.loads(source.read_text(encoding="utf-8"))
    questions: set[str] = set()
    examples = {"train": [], "test": []}
    groups = [("train", splits["train"]), *(("train", group) for group in synthetic_training_groups()), ("test", splits["test"])]
    for split, data in groups:
        for case in data["cases"]:
            request = ChatbotRecommendRequest(
                message=case["question"],
                menu=data["menu"],
                cart_item_ids=case.get("cart", []),
                party_size=case.get("party_size"),
            )
            expected = ChatbotRecommendResponse(reply=case["reply"], suggested_ids=case["ids"])
            question = request.message.strip().casefold()
            menu_ids = {item.id for item in request.menu}
            cart_ids = set(request.cart_item_ids)
            suggestions = set(expected.suggested_ids)
            if not question or question in questions:
                raise ValueError(f"Blank or duplicate question: {request.message!r}")
            if len(menu_ids) != len(request.menu) or not cart_ids <= menu_ids:
                raise ValueError(f"Invalid menu or cart: {request.message!r}")
            if len(suggestions) != len(expected.suggested_ids) or not suggestions <= menu_ids - cart_ids:
                raise ValueError(f"Invalid expected suggestions: {request.message!r}")
            if not 1 <= len(expected.reply.strip()) <= 600:
                raise ValueError(f"Invalid expected reply: {request.message!r}")
            questions.add(question)
            examples[split].append({"contents": [
                {"role": "user", "parts": [{"text": build_recommendation_prompt(request)}]},
                {"role": "model", "parts": [{"text": expected.model_dump_json()}]},
            ]})

    args.output_dir.mkdir(parents=True, exist_ok=True)
    for split, rows in examples.items():
        path = args.output_dir / f"{split}.jsonl"
        path.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8")
        print(f"{split}: {len(rows)} examples -> {path}")


if __name__ == "__main__":
    main()
