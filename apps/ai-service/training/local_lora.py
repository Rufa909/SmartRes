import argparse
import hashlib
import json
import math
from pathlib import Path
from random import Random
from time import perf_counter

import torch
from peft import LoraConfig, TaskType, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer
from training.menu_selection import SelectionExample, make_selection_example, selection_ids


BASE_MODEL = "Qwen/Qwen2.5-0.5B-Instruct"
BASE_REVISION = "7ae557604adf67be50417f59c2c2f167def9a775"
SEED = 42


def read_examples(path: Path) -> list[tuple[str, str]]:
    examples = []
    for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        contents = json.loads(line)["contents"]
        if [message["role"] for message in contents] != ["user", "model"]:
            raise ValueError(f"Expected a user/model pair in {path}:{line_number}")
        prompt, answer = (message["parts"][0]["text"] for message in contents)
        if parse_reply(answer) is None:
            raise ValueError(f"Invalid expected JSON in {path}:{line_number}")
        examples.append((prompt, answer))
    if not examples:
        raise ValueError(f"No examples in {path}")
    return examples


def parse_reply(text: str) -> dict | None:
    raw = text.strip()
    if raw.startswith("```") and raw.endswith("```"):
        raw = raw.split("\n", 1)[-1][:-3].strip()
    try:
        result = json.loads(raw)
    except (TypeError, json.JSONDecodeError):
        return None
    if not isinstance(result, dict) or not isinstance(result.get("reply"), str) or not result["reply"].strip():
        return None
    ids = result.get("suggested_ids")
    if not isinstance(ids, list) or len(ids) > 3 or any(type(item_id) is not int for item_id in ids):
        return None
    return result if len(set(ids)) == len(ids) else None


def prompt_ids(tokenizer, prompt: str) -> list[int]:
    messages = [{"role": "user", "content": prompt}]
    return tokenizer.apply_chat_template(messages, tokenize=True, add_generation_prompt=True, return_dict=False)


def encode_examples(tokenizer, examples: list[tuple[str, str]], max_tokens: int) -> list[tuple[list[int], int]]:
    encoded = []
    for prompt, answer in examples:
        prefix = prompt_ids(tokenizer, prompt)
        target = tokenizer.encode(answer, add_special_tokens=False) + [tokenizer.eos_token_id]
        ids = prefix + target
        if len(ids) > max_tokens:
            raise ValueError(f"Found an example with {len(ids)} tokens; raise --max-tokens to avoid truncation.")
        encoded.append((ids, len(target)))
    return encoded


def train(model, examples: list[tuple[list[int], int]], epochs: int, device: str) -> list[dict]:
    model.train()
    model.config.use_cache = False
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
    optimizer = torch.optim.AdamW((p for p in model.parameters() if p.requires_grad), lr=2e-4)
    rng = Random(SEED)
    accumulation = 4
    indices = list(range(len(examples)))
    history = []

    for epoch in range(1, epochs + 1):
        rng.shuffle(indices)
        total_loss = 0.0
        started = perf_counter()
        optimizer.zero_grad(set_to_none=True)
        for step, index in enumerate(indices, start=1):
            ids, target_length = examples[index]
            sequence = torch.tensor([ids], dtype=torch.long, device=device)
            output = model(input_ids=sequence[:, :-1], logits_to_keep=target_length, use_cache=False)
            # The last prefix token predicts the first response token. Ignore prompt loss.
            loss = torch.nn.functional.cross_entropy(
                output.logits.float().flatten(0, 1), sequence[0, -target_length:],
            )
            value = loss.item()
            if not math.isfinite(value):
                raise RuntimeError(f"Non-finite loss at epoch {epoch}, step {step}")
            group_size = min(accumulation, len(indices) - ((step - 1) // accumulation) * accumulation)
            (loss / group_size).backward()
            if step % accumulation == 0 or step == len(indices):
                torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
                optimizer.step()
                optimizer.zero_grad(set_to_none=True)
            total_loss += value
            if step % 20 == 0 or step == len(indices):
                print(f"epoch {epoch}/{epochs} | {step}/{len(indices)} | loss {total_loss / step:.4f}", flush=True)
        history.append({"epoch": epoch, "training_loss": total_loss / len(indices), "seconds": perf_counter() - started})
    model.gradient_checkpointing_disable()
    return history


@torch.inference_mode()
def evaluate(model, tokenizer, examples: list[tuple[str, str]], device: str, label: str,
             selections: list[SelectionExample] | None = None) -> dict:
    model.eval()
    rows = []
    for index, (prompt, expected) in enumerate(examples, start=1):
        selection = selections[index - 1] if selections else None
        if selection:
            prompt = selection.prompt
        input_ids = torch.tensor([prompt_ids(tokenizer, prompt)], dtype=torch.long, device=device)
        start = perf_counter()
        output = model.generate(
            input_ids=input_ids, attention_mask=torch.ones_like(input_ids), max_new_tokens=24 if selection else 160,
            do_sample=False, temperature=None, top_p=None, top_k=None, use_cache=True,
            pad_token_id=tokenizer.pad_token_id,
        )
        reply = tokenizer.decode(output[0, input_ids.shape[1]:], skip_special_tokens=True).strip()
        if selection:
            actual_ids = selection_ids(reply, selection.ids_by_code)
        else:
            actual = parse_reply(reply)
            actual_ids = actual["suggested_ids"] if actual is not None else None
        expected_ids = json.loads(expected)["suggested_ids"]
        correct_ids = actual_ids is not None and set(actual_ids) == set(expected_ids)
        rows.append({
            "case": index, "valid_json": actual_ids is not None, "correct_ids": correct_ids,
            "expected_ids": expected_ids, "actual_ids": actual_ids, "expected": json.loads(expected), "generated": reply,
            "seconds": perf_counter() - start,
        })
        print(f"{label} | {index}/{len(examples)} | JSON={actual_ids is not None} IDs={correct_ids}", flush=True)
    return {"valid_json": sum(row["valid_json"] for row in rows),
            "correct_ids": sum(row["correct_ids"] for row in rows), "cases": rows}


def main() -> None:
    parser = argparse.ArgumentParser(description="Fine-tune a Qwen adapter on SmartRes examples and compare with the base model.")
    parser.add_argument("--train", type=Path, required=True)
    parser.add_argument("--test", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--cache-dir", type=Path, required=True)
    parser.add_argument("--base-dir", type=Path, help="Use a local copy of the pinned Qwen model.")
    parser.add_argument("--epochs", type=int, default=2)
    parser.add_argument("--max-tokens", type=int, default=1536)
    parser.add_argument("--device", choices=("cuda", "cpu"), default="cuda")
    parser.add_argument("--task", choices=("reply", "select"), default="reply")
    args = parser.parse_args()
    if args.epochs < 1 or args.max_tokens < 1:
        parser.error("--epochs and --max-tokens must be positive")
    if args.output_dir.exists():
        parser.error("Choose a new output directory to preserve previous runs")
    if args.device == "cuda" and not torch.cuda.is_available():
        parser.error("CUDA is unavailable. Install a CUDA build of PyTorch or pass --device cpu.")
    train_rows, test_rows = read_examples(args.train), read_examples(args.test)
    if {prompt for prompt, _ in train_rows} & {prompt for prompt, _ in test_rows}:
        parser.error("Train and test data overlap")

    torch.manual_seed(SEED)
    dtype = torch.float32
    if args.device == "cuda":
        dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    print(f"Loading {BASE_MODEL} | {args.device} | {dtype} | train={len(train_rows)}, test={len(test_rows)}", flush=True)
    source = str(args.base_dir.resolve()) if args.base_dir else BASE_MODEL
    download = {"cache_dir": args.cache_dir, "revision": BASE_REVISION, "trust_remote_code": False,
                "local_files_only": args.base_dir is not None}
    tokenizer = AutoTokenizer.from_pretrained(source, **download)
    base = AutoModelForCausalLM.from_pretrained(
        source, dtype=dtype, use_safetensors=True, attn_implementation="sdpa", **download,
    ).to(args.device)
    model = get_peft_model(base, LoraConfig(
        task_type=TaskType.CAUSAL_LM, target_modules=["q_proj", "v_proj"], r=8, lora_alpha=16, lora_dropout=0.05,
    ))
    trainable, total = model.get_nb_trainable_parameters()
    print(f"LoRA parameters: {trainable:,}/{total:,}", flush=True)
    selections = None
    training_pairs = train_rows
    if args.task == "select":
        train_rng = Random(SEED)
        test_rng = Random(SEED + 1)
        variants = [make_selection_example(prompt, answer, train_rng) for _ in range(2) for prompt, answer in train_rows]
        training_pairs = [(item.prompt, item.answer) for item in variants]
        selections = [make_selection_example(prompt, answer, test_rng) for prompt, answer in test_rows]
    encoded = encode_examples(tokenizer, training_pairs, args.max_tokens)
    history = train(model, encoded, args.epochs, args.device)
    if not any(torch.count_nonzero(p).item() for name, p in model.named_parameters() if "lora_B" in name):
        raise RuntimeError("LoRA weights did not update")

    args.output_dir.mkdir(parents=True)
    adapter = args.output_dir / "adapter"
    model.peft_config["default"].base_model_name_or_path = BASE_MODEL
    model.peft_config["default"].revision = BASE_REVISION
    model.save_pretrained(adapter, save_embedding_layers=False)
    tokenizer.save_pretrained(adapter)
    report = {"base_model": BASE_MODEL, "revision": BASE_REVISION, "train_examples": len(train_rows),
              "test_examples": len(test_rows), "task": args.task, "training_pairs": len(training_pairs),
              "seed": SEED, "trainable_parameters": trainable,
              "train_sha256": hashlib.sha256(args.train.read_bytes()).hexdigest(),
              "test_sha256": hashlib.sha256(args.test.read_bytes()).hexdigest(),
              "total_parameters": total, "device": args.device, "dtype": str(dtype), "history": history}
    report_path = args.output_dir / "metrics.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Saved adapter to {adapter}", flush=True)
    with model.disable_adapter():
        report["base"] = evaluate(model, tokenizer, test_rows, args.device, "base", selections)
    report["tuned"] = evaluate(model, tokenizer, test_rows, args.device, "tuned", selections)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Correct IDs: base {report['base']['correct_ids']}/{len(test_rows)}, tuned {report['tuned']['correct_ids']}/{len(test_rows)}")


if __name__ == "__main__":
    main()
