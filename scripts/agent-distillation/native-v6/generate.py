"""Generate raw next-turn predictions with a local MLX model and optional LoRA."""

import argparse
import hashlib
import json
from importlib.metadata import version
from pathlib import Path


MAX_NEW_TOKENS = 192


def file_sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def inference_inputs(data):
    """Project the case file onto the only two fields allowed in the prompt."""
    cases = []
    seen = set()
    for number, line in enumerate(data.splitlines(), 1):
        row = json.loads(line)
        case_id = row["id"]
        if not isinstance(case_id, str) or not case_id or case_id in seen:
            raise ValueError(f"Invalid or repeated case ID on line {number}")
        messages, tools = row["messages"], row["tools"]
        if not isinstance(messages, list) or not messages or not isinstance(tools, list):
            raise ValueError(f"Invalid messages/tools for {case_id}")
        cases.append((case_id, messages, tools))
        seen.add(case_id)
    if not cases:
        raise ValueError("The case file is empty")
    return cases


def model_files(model, adapter):
    files = {
        f"model/{path.name}": path for path in model.iterdir()
        if path.is_file() and path.suffix in {".safetensors", ".json", ".jinja", ".txt", ".model"}
    }
    if not any(name.endswith(".safetensors") for name in files) or "model/config.json" not in files:
        raise ValueError("A local MLX model directory with weights and configuration is required")
    if adapter is not None:
        for name in ("adapters.safetensors", "adapter_config.json"):
            files[f"adapter/{name}"] = adapter / name
    return {name: file_sha256(path) for name, path in sorted(files.items())}


def predict(model, tokenizer, messages, tools, context_limit, stream_generate, sampler):
    messages = [
        {**message, "content": ""} if message.get("role") == "assistant"
        and message.get("tool_calls") and message.get("content") is None else message
        for message in messages
    ]
    template = tokenizer.apply_chat_template(
        messages, tools=tools, add_generation_prompt=True, enable_thinking=False, tokenize=False,
    )
    prompt = tokenizer.encode(template, add_special_tokens=False)
    if not prompt or len(prompt) + MAX_NEW_TOKENS > context_limit:
        raise ValueError("Prompt would exceed the context budget. Input truncation is forbidden.")
    tokens = []
    finish = None
    for response in stream_generate(model, tokenizer, prompt, max_tokens=MAX_NEW_TOKENS, sampler=sampler):
        tokens.append(response.token)
        finish = response.finish_reason
    if not tokens or len(tokens) > MAX_NEW_TOKENS:
        raise ValueError("Generator returned an invalid token count")
    eos = tokens[-1] in tokenizer.eos_token_ids
    if (eos and finish != "stop") or (not eos and (finish != "length" or len(tokens) != MAX_NEW_TOKENS)):
        raise ValueError("Generator returned inconsistent termination evidence")
    decode_options = {"skip_special_tokens": False, "clean_up_tokenization_spaces": False}
    return {
        "output": tokenizer.decode(tokens[:-1] if eos else tokens, **decode_options),
        "truncated": not eos,
        "finish_reason": finish,
        "eos": eos,
        "raw_output": tokenizer.decode(tokens, **decode_options),
        "token_ids": tokens,
        "generated_tokens": len(tokens),
        "prompt_tokens": len(prompt),
        "prompt_sha256": hashlib.sha256(template.encode()).hexdigest(),
    }


def generate(args):
    import mlx.core as mx
    from mlx_lm import load, stream_generate
    from mlx_lm.sample_utils import make_sampler

    mx.set_memory_limit(8 * 1024**3)
    mx.set_cache_limit(128 * 1024**2)
    if args.output_dir.exists():
        raise FileExistsError(args.output_dir)
    case_bytes = args.cases.read_bytes()
    case_hash = hashlib.sha256(case_bytes).hexdigest()
    if args.expected_cases_sha256 and case_hash != args.expected_cases_sha256:
        raise ValueError("Case file differs from its frozen SHA-256")
    cases = inference_inputs(case_bytes)
    source_hash = file_sha256(Path(__file__))
    inputs = model_files(args.model, args.adapter)
    model, tokenizer, config = load(
        str(args.model.resolve()), adapter_path=str(args.adapter.resolve()) if args.adapter else None,
        return_config=True,
    )
    model.eval()
    sampler = make_sampler(temp=0)
    args.output_dir.mkdir(parents=True, exist_ok=False)
    partial = args.output_dir / "predictions.partial.jsonl"
    with partial.open("x", encoding="utf-8") as output:
        for index, (case_id, messages, tools) in enumerate(cases, 1):
            result = predict(model, tokenizer, messages, tools, config["max_position_embeddings"],
                             stream_generate, sampler)
            output.write(json.dumps({"id": case_id, **result}, ensure_ascii=False) + "\n")
            output.flush()
            print(f"{index}/{len(cases)} {case_id} {result['finish_reason']}", flush=True)
    if (inputs != model_files(args.model, args.adapter) or case_hash != file_sha256(args.cases)
            or source_hash != file_sha256(Path(__file__))):
        raise ValueError("Inference inputs changed during generation")
    predictions = args.output_dir / "predictions.jsonl"
    partial.rename(predictions)
    manifest = {
        "cases_sha256": case_hash, "cases": len(cases), "model_and_adapter_sha256": inputs,
        "adapter_loaded": args.adapter is not None, "generator_sha256": source_hash,
        "predictions_sha256": file_sha256(predictions), "max_new_tokens": MAX_NEW_TOKENS,
        "greedy": True, "enable_thinking": False, "eos_token_ids": sorted(tokenizer.eos_token_ids),
        "versions": {package: version(package) for package in ("mlx", "mlx-lm", "transformers")},
    }
    with (args.output_dir / "manifest.json").open("x", encoding="utf-8") as output:
        json.dump(manifest, output, ensure_ascii=False, indent=2)
        output.write("\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--adapter", type=Path)
    parser.add_argument("--cases", type=Path, required=True)
    parser.add_argument("--expected-cases-sha256")
    parser.add_argument("--output-dir", type=Path, required=True)
    generate(parser.parse_args())
