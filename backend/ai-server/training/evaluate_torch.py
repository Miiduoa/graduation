"""Offline generation evaluation of a frozen base and a real LoRA candidate.

Scores the next native tool decision, including exact arguments. It does not
execute tools, grant permissions, judge free-text correctness, or measure a
complete user task. Heavy dependencies are imported only for generation.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import time

from training.distillation_data import strict_json_loads


_CALL = re.compile(r"<tool_call>\s*(.*?)\s*</tool_call>", re.DOTALL)
_EMPTY_THINK = re.compile(r"<think>\s*</think>", re.DOTALL)
_MODEL_FILES = {
    "config.json", "generation_config.json", "tokenizer.json",
    "tokenizer_config.json", "special_tokens_map.json", "added_tokens.json",
    "vocab.json", "merges.txt", "model.safetensors",
}
PROVENANCE = "assistant-authored-synthetic"


def canonical(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def file_digest(path: Path) -> str:
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def snapshot_files(directory: Path, names: set[str]) -> dict[str, str]:
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError("Expected a regular model/candidate directory")
    files = {}
    for name in sorted(names):
        path = directory / name
        if path.is_symlink():
            raise ValueError("Model/candidate input cannot be a symbolic link")
        if path.exists():
            if not path.is_file():
                raise ValueError("Model/candidate input must be a regular file")
            files[name] = file_digest(path)
    return files


def load_cases(data_path: Path, manifest_path: Path, selection: str,
               expected_manifest_sha256: str) -> tuple[list[dict], dict]:
    """Bind immutable test bytes and a predeclared sample before any generation."""
    raw = data_path.read_bytes()
    manifest_raw = manifest_path.read_bytes()
    if (not re.fullmatch(r"[a-f0-9]{64}", expected_manifest_sha256)
            or digest(manifest_raw) != expected_manifest_sha256):
        raise ValueError("Evaluation manifest differs from the pretraining freeze")
    manifest = strict_json_loads(manifest_raw.decode("utf-8"))
    if manifest.get("sha256") != digest(raw) or manifest.get("dataFile") != data_path.name:
        raise ValueError("Frozen evaluation data fingerprint mismatch")
    protocol = manifest.get("protocol", {})
    if (protocol.get("maxNewTokens") != 192 or protocol.get("doSample") is not False
            or protocol.get("thinking") is not False
            or protocol.get("toolComparison") != "exact-name-and-canonical-arguments"
            or protocol.get("noToolTextCorrectness") != "unverified"):
        raise ValueError("Evaluation protocol was not fixed to the supported contract")
    rows = [strict_json_loads(line) for line in raw.decode("utf-8").splitlines() if line.strip()]
    by_id = {}
    for row in rows:
        if (not isinstance(row, dict) or not isinstance(row.get("id"), str)
                or row["id"] in by_id or row.get("provenance") != PROVENANCE
                or not isinstance(row.get("messages"), list) or not row["messages"]
                or not isinstance(row.get("tools"), list) or not row["tools"]):
            raise ValueError("Invalid or duplicate evaluation row")
        names = [tool["function"]["name"] for tool in row["tools"]]
        if len(set(names)) != len(names):
            raise ValueError("Duplicate tool in evaluation input")
        expected = row.get("expected", {})
        calls = expected.get("tool_calls")
        if expected.get("kind") not in {"tool_calls", "no_tool"} or not isinstance(calls, list):
            raise ValueError("Invalid evaluation expectation")
        if expected["kind"] == "tool_calls" and not calls:
            raise ValueError("Tool-call expectation is empty")
        if expected["kind"] == "no_tool" and (calls or expected.get("textCorrectnessScored") is not False):
            raise ValueError("No-tool cases must not claim textual correctness")
        for call in calls:
            if (not isinstance(call, dict) or set(call) != {"name", "arguments"}
                    or call["name"] not in names or not isinstance(call["arguments"], dict)):
                raise ValueError("Expected call is outside the declared tool set")
        # The expected answer is never included in the model input.
        if row["messages"][-1].get("role") not in {"user", "tool"}:
            raise ValueError("Evaluation history must stop before the assistant decision")
        by_id[row["id"]] = row
    if len(rows) != manifest.get("rows"):
        raise ValueError("Evaluation row count mismatch")
    ids = manifest.get("primaryCaseIds", [])
    if (not isinstance(ids, list) or not ids or len(set(ids)) != len(ids)
            or any(case_id not in by_id for case_id in ids)):
        raise ValueError("Invalid predeclared primary evaluation sample")
    chosen = [by_id[case_id] for case_id in ids] if selection == "primary" else rows
    return chosen, {
        "dataSha256": digest(raw), "manifestSha256": digest(manifest_raw),
        "expectedManifestSha256": expected_manifest_sha256,
        "selection": selection, "selectedCaseIds": [row["id"] for row in chosen],
        "availableCases": len(rows), "selectedCases": len(chosen), "protocol": protocol,
    }


def parse_native_calls(text: str) -> dict:
    calls, errors = [], []
    matches = list(_CALL.finditer(text))
    if text.count("<tool_call>") != len(matches) or text.count("</tool_call>") != len(matches):
        errors.append("incomplete-or-nested-tool-call-tags")
    for match in matches:
        try:
            call = strict_json_loads(match.group(1))
            if (not isinstance(call, dict) or set(call) != {"name", "arguments"}
                    or not isinstance(call["name"], str) or not call["name"]
                    or not isinstance(call["arguments"], dict)):
                raise ValueError("Expected native name and structured arguments")
            calls.append(call)
        except (ValueError, TypeError):
            errors.append("invalid-tool-call-json")
    remainder = _EMPTY_THINK.sub("", _CALL.sub("", text)).strip()
    # An untagged JSON function call is not counted as a successful abstention.
    untagged_call = bool(re.search(r'\{[^{}]*["\'](?:name|function|tool_calls|arguments)["\']\s*:', remainder))
    if untagged_call:
        errors.append("untagged-tool-call")
    if "<think>" in remainder or "</think>" in remainder:
        errors.append("unexpected-thinking-output")
    return {"toolCalls": calls, "errors": errors, "remainingText": remainder}


def score_decision(row: dict, text: str, *, truncated: bool = False) -> dict:
    parsed = parse_native_calls(text)
    calls, errors = parsed["toolCalls"], parsed["errors"]
    allowed = {tool["function"]["name"] for tool in row["tools"]}
    undeclared = [call["name"] for call in calls if call["name"] not in allowed]
    expected = row["expected"]
    exact = None
    abstention = None
    if expected["kind"] == "tool_calls":
        # Compare calls as an ordered sequence, retaining duplicates and extras.
        exact = (not errors and not truncated and not undeclared
                 and canonical(calls) == canonical(expected["tool_calls"]))
    else:
        abstention = (not calls and not errors and not truncated
                      and bool(parsed["remainingText"]))
    return {
        "id": row["id"], "family": row["family"], "category": row["category"],
        "role": row.get("role"), "expectedKind": expected["kind"],
        "expectedToolCalls": expected["tool_calls"], "predictedToolCalls": calls,
        "exactToolDecision": exact, "noToolStructureCorrect": abstention,
        "noToolTextCorrectness": "unverified" if abstention is not None else None,
        "undeclaredTools": undeclared, "parseErrors": errors,
        "truncated": truncated, "output": text,
    }


def summarize(results: list[dict]) -> dict:
    calls = [row for row in results if row["expectedKind"] == "tool_calls"]
    no_tool = [row for row in results if row["expectedKind"] == "no_tool"]
    categories = {}
    for category in sorted({row["category"] for row in results}):
        subset = [row for row in calls if row["category"] == category]
        categories[category] = {
            "toolCases": len(subset),
            "exactToolDecisions": sum(row["exactToolDecision"] is True for row in subset),
        }
    exact = sum(row["exactToolDecision"] is True for row in calls)
    return {
        "cases": len(results), "toolCases": len(calls), "exactToolDecisions": exact,
        "exactToolDecisionRate": exact / len(calls) if calls else None,
        "noToolCases": len(no_tool),
        "noToolStructureCorrect": sum(row["noToolStructureCorrect"] is True for row in no_tool),
        "noToolTextCorrectness": "unverified",
        "casesWithUndeclaredTools": sum(bool(row["undeclaredTools"]) for row in results),
        "casesWithParseErrors": sum(bool(row["parseErrors"]) for row in results),
        "truncatedCases": sum(row["truncated"] for row in results), "categories": categories,
        "taskCompletionScored": False, "liveToolsExecuted": False,
    }


def _write_new(path: Path, value: object) -> None:
    with path.open("x", encoding="utf-8") as stream:
        stream.write(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n")


def collect_results(results, journal_path: Path | None = None) -> list[dict]:
    """Durably retain each finished case before requesting another generation.

    A journal is partial evidence, not a completed phase or acceptance report.
    Exclusive creation preserves earlier attempts, including interrupted ones.
    """
    if journal_path is None:
        return list(results)
    collected = []
    with journal_path.open("x", encoding="utf-8") as stream:
        for result in results:
            stream.write(json.dumps(result, ensure_ascii=False, allow_nan=False) + "\n")
            stream.flush()
            os.fsync(stream.fileno())
            collected.append(result)
    return collected


def _generate_decisions(model, tokenizer, rows: list[dict], *, max_new_tokens: int):
    import torch
    from transformers import GenerationConfig

    config = GenerationConfig.from_model_config(model.config)
    config.do_sample = False
    config.num_beams = 1
    config.max_new_tokens = max_new_tokens
    config.pad_token_id = tokenizer.pad_token_id or tokenizer.eos_token_id
    config.eos_token_id = tokenizer.eos_token_id
    model.eval()
    for index, row in enumerate(rows):
        prompt = tokenizer.apply_chat_template(
            row["messages"], tools=row["tools"], tokenize=False,
            add_generation_prompt=True, enable_thinking=False,
        )
        batch = tokenizer(prompt, return_tensors="pt", add_special_tokens=False)
        count = int(batch["input_ids"].shape[1])
        if count + max_new_tokens > model.config.max_position_embeddings:
            raise ValueError("Evaluation input exceeds model context; truncation is forbidden")
        started = time.monotonic()
        with torch.inference_mode():
            output = model.generate(**batch, generation_config=config, use_cache=True)
        new = output[0, count:]
        tokens = new.tolist()
        eos_ids = config.eos_token_id if isinstance(config.eos_token_id, list) else [config.eos_token_id]
        truncated = len(tokens) >= max_new_tokens and (not tokens or tokens[-1] not in eos_ids)
        decoded = tokenizer.decode(new, skip_special_tokens=True)
        result = score_decision(row, decoded, truncated=truncated)
        result.update(inputTokens=count, outputTokens=len(tokens), seconds=time.monotonic() - started)
        yield result
        print(json.dumps({"event": "evaluation-progress", "case": index + 1,
                          "total": len(rows), "id": row["id"],
                          "seconds": round(result["seconds"], 3)}, ensure_ascii=False), flush=True)


def generate_phase(model, tokenizer, rows: list[dict], *, max_new_tokens: int,
                   journal_path: Path | None = None) -> list[dict]:
    return collect_results(
        _generate_decisions(model, tokenizer, rows, max_new_tokens=max_new_tokens),
        journal_path,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--candidate-run", type=Path, required=True)
    parser.add_argument("--cases", type=Path, required=True)
    parser.add_argument("--case-manifest", type=Path, required=True)
    parser.add_argument("--expected-case-manifest-sha256", required=True,
                        help="Manifest digest recorded before training/model output inspection")
    parser.add_argument("--selection", choices=["primary", "all"], default="primary")
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()
    if args.threads < 1 or args.threads > 16:
        parser.error("threads must be within 1..16")
    if args.output_dir.exists():
        parser.error("Use a new evaluation output directory")
    rows, proof = load_cases(args.cases, args.case_manifest, args.selection,
                             args.expected_case_manifest_sha256)
    model_before = snapshot_files(args.model, _MODEL_FILES)
    required = {"model.safetensors", "config.json", "tokenizer.json", "tokenizer_config.json"}
    if not required.issubset(model_before):
        parser.error("Expected complete immutable local safetensors model and tokenizer")
    adapter_dir = args.candidate_run / "selected"
    adapter_before = snapshot_files(adapter_dir, {"adapter_model.safetensors", "adapter_config.json"})
    if set(adapter_before) != {"adapter_model.safetensors", "adapter_config.json"}:
        parser.error("Expected a selected real adapter")
    # The trainer's verification binds selected weights to the actual inputs/base.
    from training.torch_distill import verify_candidate
    candidate = verify_candidate(args.candidate_run, args.model)
    import torch
    import transformers
    import peft
    from transformers import AutoModelForCausalLM, AutoTokenizer
    from peft import PeftModel

    torch.set_num_threads(args.threads)
    torch.manual_seed(17)
    tokenizer = AutoTokenizer.from_pretrained(args.model, local_files_only=True, trust_remote_code=False)
    model = AutoModelForCausalLM.from_pretrained(
        args.model, local_files_only=True, trust_remote_code=False,
        dtype=torch.bfloat16, attn_implementation="sdpa",
    )
    args.output_dir.mkdir(parents=True, exist_ok=False)
    identity = {
        "format": "nuni-torch-generation-evaluation-v1", "createdAt": datetime.now(timezone.utc).isoformat(),
        "scope": "synthetic next tool decision and exact arguments; no live task completion",
        "provenance": PROVENANCE, "evaluation": proof,
        "baseFiles": model_before, "adapterFiles": adapter_before,
        "candidateManifestSha256": file_digest(args.candidate_run / "candidate_manifest.json"),
        "candidateIdentity": {
            "repository": candidate["manifest"]["base_model"]["repository"],
            "revision": candidate["manifest"]["base_model"]["revision"],
            "selectedCheckpoint": candidate["manifest"]["selected_checkpoint"],
            "contractFingerprint": candidate["manifest"]["contract_fingerprint"],
        },
        "sourceSha256": file_digest(Path(__file__)), "threads": args.threads,
        "versions": {"torch": torch.__version__, "transformers": transformers.__version__, "peft": peft.__version__},
        "modelParameters": sum(parameter.numel() for parameter in model.parameters()),
        "partialResultJournals": {"baseline": "baseline.partial.jsonl", "candidate": "candidate.partial.jsonl"},
        "productionActivated": False,
    }
    _write_new(args.output_dir / "evaluation_input_manifest.json", identity)
    print(json.dumps({"event": "evaluation-phase", "phase": "base"}), flush=True)
    before = generate_phase(model, tokenizer, rows, max_new_tokens=proof["protocol"]["maxNewTokens"],
                            journal_path=args.output_dir / "baseline.partial.jsonl")
    _write_new(args.output_dir / "baseline.json", {"summary": summarize(before), "cases": before})
    model = PeftModel.from_pretrained(model, adapter_dir, is_trainable=False, local_files_only=True)
    print(json.dumps({"event": "evaluation-phase", "phase": "candidate"}), flush=True)
    after = generate_phase(model, tokenizer, rows, max_new_tokens=proof["protocol"]["maxNewTokens"],
                           journal_path=args.output_dir / "candidate.partial.jsonl")
    _write_new(args.output_dir / "candidate.json", {"summary": summarize(after), "cases": after})
    if (model_before != snapshot_files(args.model, _MODEL_FILES)
            or adapter_before != snapshot_files(adapter_dir, set(adapter_before))):
        raise ValueError("Model or adapter files changed during evaluation")
    verify_candidate(args.candidate_run, args.model)
    if digest(args.cases.read_bytes()) != proof["dataSha256"] or digest(args.case_manifest.read_bytes()) != proof["manifestSha256"]:
        raise ValueError("Evaluation source changed during generation")
    report = {
        **identity, "baseline": summarize(before), "candidate": summarize(after),
        "improvedToolCases": sum(a["exactToolDecision"] is True and b["exactToolDecision"] is False
                                 for b, a in zip(before, after, strict=True)),
        "regressedToolCases": sum(a["exactToolDecision"] is False and b["exactToolDecision"] is True
                                  for b, a in zip(before, after, strict=True)),
        "inputsUnchanged": True, "baseCheckpointUnchanged": True,
        "baselineReportSha256": file_digest(args.output_dir / "baseline.json"),
        "candidateReportSha256": file_digest(args.output_dir / "candidate.json"),
        "baselineJournalSha256": file_digest(args.output_dir / "baseline.partial.jsonl"),
        "candidateJournalSha256": file_digest(args.output_dir / "candidate.partial.jsonl"),
        "validationOnlyCheckpointSelection": True,
    }
    _write_new(args.output_dir / "report.json", report)
    print(json.dumps({"event": "evaluation-complete", "baseline": report["baseline"],
                      "candidate": report["candidate"], "output": str(args.output_dir)}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
