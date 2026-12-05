#!/usr/bin/env python3
"""Verify a completed native-v4 100+100 experiment without model inference.

Default: verify only and print a summary. Publishing requires --write-selection.
An incomplete/missing run fails before expensive work and NEVER creates selection.
No heldout/evaluation cases, predictions, or reserved datasets are opened.

Example after both runs complete (use the pinned torch-venv Python):
  python -B verify_experiment_v2.py --r1 runs/native-v4-r1 --r2 runs/native-v4-r2
  python -B verify_experiment_v2.py --r1 runs/native-v4-r1 --r2 runs/native-v4-r2 \
      --write-selection

Torch is used only to deserialize already hash-verified optimizer/RNG tensors and
compare their values. AutoTokenizer only re-encodes frozen training/calibration
prefixes. No model is instantiated; no forward/backward/optimizer step is run.
"""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import importlib
import importlib.metadata
import json
import math
import os
from pathlib import Path
import random
import re
import stat
import subprocess
import sys
import uuid

sys.dont_write_bytecode = True
ROOT = Path(__file__).absolute().parent
DEFAULT_REPO = ROOT.parent / "graduation-native-v4"
SOURCE_COMMIT = "57c0b0f66f40a0ed74a3ebbd05c8c8deac31108f"
PLAN_SHA256 = "70e0eafdec0bcd4bbe873fcf9ea5259e9103b1cb0cf3a5829f3f26ca0ec774e6"
PACKAGE = Path("scripts/agent-distillation/native-v4")
VERSIONS = {"torch": "2.15.0+cpu", "transformers": "5.25.1", "peft": "0.22.0",
            "tokenizers": "0.23.3", "safetensors": "0.8.0", "numpy": "2.5.5",
            "huggingface-hub": "2.5.0", "accelerate": "1.16.0"}
DATA_FILES = {"build_data.py", "data/train.jsonl", "data/valid.jsonl", "data/manifest.json",
              "data/prefix-metadata.jsonl", "data/validation.json", "data/encode-only.json"}
SOURCE_FILES = {"backend/ai-server/training/torch_distill.py",
                "backend/ai-server/training/distillation_data.py",
                "backend/ai-server/training/native_read_tools.json",
                "apps/web/src/lib/nuni/assistantV2/tools.ts",
                "apps/web/src/lib/nuni/assistantV2/contracts.ts",
                "apps/web/src/lib/nuni/assistantV2/fixtures.ts"}
ADAPTER_FILES = ("adapter_config.json", "adapter_model.safetensors")
EVIDENCE = {}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def digest(payload):
    return hashlib.sha256(payload).hexdigest()


def unique_keys(items):
    result = {}
    for key, value in items:
        require(key not in result, "Duplicate JSON key")
        result[key] = value
    return result


def reject_constant(value):
    raise ValueError(f"Non-finite JSON number: {value}")


def decode(payload):
    return json.loads(payload, object_pairs_hook=unique_keys, parse_constant=reject_constant)


def unlinked(path, *, directory=False):
    path = Path(path).absolute()
    for part in (path, *path.parents):
        require(not part.is_symlink(), f"Symbolic links are not accepted: {part}")
    mode = path.stat().st_mode
    require(stat.S_ISDIR(mode) if directory else stat.S_ISREG(mode), f"Unexpected file type: {path}")
    return path


def record(path):
    path = unlinked(path)
    h = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(8 * 1024 * 1024), b""):
            h.update(chunk)
    result = {"sha256": h.hexdigest(), "bytes": path.stat().st_size}
    old = EVIDENCE.setdefault(str(path), result)
    require(old == result, f"Evidence changed while being read: {path}")
    return result


def read_json(path):
    info = record(path)
    payload = Path(path).read_bytes()
    require(digest(payload) == info["sha256"], f"JSON changed during read: {path}")
    return decode(payload)


def fingerprint(value):
    return digest(canonical({k: v for k, v in value.items() if k != "fingerprint"}))


def verify_fingerprint(value, label):
    require(value.get("fingerprint") == fingerprint(value), f"Fingerprint mismatch: {label}")


def git_bytes(repo, relative):
    return subprocess.check_output(["git", "show", f"{SOURCE_COMMIT}:{relative}"], cwd=repo,
                                   stderr=subprocess.PIPE)


def verify_committed_file(repo, relative, expected=None):
    path = repo / relative
    actual = record(path)["sha256"]
    committed = digest(git_bytes(repo, relative))
    require(actual == committed, f"Worktree source differs from frozen experiment commit: {relative}")
    if expected is not None:
        require(actual == expected, f"Frozen source digest differs: {relative}")
    return actual


def ensure_completed(run, before, end):
    """Fast gate before imports, base hashing, tokenization, or any output write."""
    run = unlinked(run, directory=True)
    require(run.parent == (ROOT / "runs"), "Run must be under this experiment's runs directory")
    report = read_json(run / "training_report.json")
    require(report.get("status") == "completed" and report.get("stop_reason") == "requested_steps",
            f"Run is not a completed requested-step segment: {run.name}")
    require((report.get("steps_before_run"), report.get("steps_this_run"), report.get("completed_steps"))
            == (before, 100, end), f"Expected exactly {before} + 100 -> {end}: {run.name}")
    require((run / "candidate_manifest.json").is_file(), f"No finalized candidate manifest: {run.name}")
    require(len(report.get("training_history", [])) == 100, f"Expected 100 recorded optimizer steps: {run.name}")
    return report


def expected_config(plan):
    p = plan["trainingConfig"]
    return {"seed": p["seed"], "rank": p["rank"], "lora_alpha": p["loraAlpha"],
            "lora_dropout": p["loraDropout"], "target_modules": p["targetModules"],
            "batch_size": p["batchSize"], "learning_rate": p["learningRate"],
            "weight_decay": .01, "clip_grad_norm": 1.0, "dtype": p["dtype"], "threads": p["threads"],
            "max_seq_length": p["maxSequenceLength"], "valid_limit": p["validationLimit"],
            "eval_every": p["evaluateEvery"], "checkpoint_every": p["checkpointEvery"],
            "validation_sampling": "deterministic family-balanced round-robin",
            "assistant_only_loss": p["assistantOnlyLoss"], "enable_thinking": p["enableThinking"],
            "input_truncation": p["truncation"], "gradient_checkpointing": True, "attention_implementation": "sdpa"}


def nll_history(report, before, end):
    history = report.get("validation_history")
    require(isinstance(history, list) and len(history) == 2, "Only fixed starting/final calibration points are allowed")
    for item, step, kind in zip(history, (before, end), ("starting_model", "trained_checkpoint")):
        require(item.get("step") == step and item.get("kind") == kind, "Unexpected calibration point")
        value = item.get("nll")
        require(type(value) in (int, float) and math.isfinite(value) and value >= 0, "Invalid calibration NLL")
    require(report.get("starting_validation_nll") == history[0]["nll"], "Starting calibration report differs")
    return history[0]["nll"], history[1]["nll"]


def verify_command(trainer, manifest, run, repo, r1, base, resume, plan):
    command = manifest.get("command", [])
    require(len(command) > 3 and command[1:3] == ["-m", "training.torch_distill"], "Unexpected training command")
    require(Path(command[0]).resolve() == Path(plan["environment"]["python"]).resolve(), "Unexpected Python executable")
    parsed = trainer.build_parser().parse_args(command[3:])
    require(parsed.steps == 100 and parsed.max_seconds == 1200 and not parsed.encode_only, "Wrong per-segment step/time budget")
    require(parsed.output.absolute() == run and parsed.model.absolute() == base, "Training command output/base differs")
    require(parsed.repository == plan["base"]["repository"] and parsed.revision == plan["base"]["revision"], "Base revision differs")
    expected_resume = resume.absolute() if resume else None
    require((parsed.resume.absolute() if parsed.resume else None) == expected_resume, "Command resumed the wrong checkpoint")
    for key, name in (("train", "train.jsonl"), ("valid", "valid.jsonl"), ("dataset_manifest", "dataset_manifest.json")):
        original = repo / PACKAGE / "data" / ("manifest.json" if key == "dataset_manifest" else name)
        allowed = {original, r1 / "inputs" / name, run / "inputs" / name}
        require(getattr(parsed, key).absolute() in allowed, f"Unexpected input path in {key}; refusing to follow it")
    for key, value in {"rank": 8, "learning_rate": .0002, "threads": 8, "seed": 17, "dtype": "bfloat16",
                       "max_seq_length": 1536, "checkpoint_every": 100, "eval_every": 100, "valid_limit": 64}.items():
        require(getattr(parsed, key) == value, f"Command changes frozen setting: {key}")


def verify_run(trainer, run, report, repo, plan, r1, base, base_identity, before, end, resume):
    candidate = trainer.verify_candidate(run, base)["manifest"]
    manifest = trainer.verify_input_manifest(run)
    record(run / "training_input_manifest.json")
    record(run / "candidate_manifest.json")
    require(manifest["training_config"] == expected_config(plan), "Input configuration differs from frozen plan")
    require(manifest["versions"] == VERSIONS and report["versions"] == VERSIONS, "Training dependency versions differ")
    require(manifest["base_model"] == base_identity, "Run base/tokenizer inventory differs")
    require(manifest.get("requested_steps_this_run") == 100 and manifest.get("max_seconds") == 1200,
            "Input manifest changes the fixed segment budget")
    require(manifest.get("heldout_read") is False and report.get("heldout_read") is False
            and report.get("selection_uses_heldout") is False, "Heldout involvement is not explicitly excluded")
    require(report.get("validation_row_indices") == list(range(64)), "Calibration does not use all 64 frozen validation rows")
    require(report.get("validation_selection") == "minimum token-weighted assistant NLL", "Unexpected selection metric")
    require(report.get("trainable_parameters") == 1146880, "Unexpected trainable parameter count")
    require(report.get("initial_noop_max_error") == 0.0 and report.get("base_checkpoint_unchanged") is True,
            "Initial no-op or immutable-base evidence missing")
    if resume is None:
        require(manifest.get("resume_checkpoint") is None, "First segment must start a fresh LoRA")
    else:
        evidence = manifest.get("resume_checkpoint", {})
        require(Path(evidence.get("path", "")).absolute() == resume, "Resume path identity differs")
        require(evidence.get("manifest_sha256") == record(resume / "checkpoint_manifest.json")["sha256"],
                "Resume checkpoint manifest identity differs")
    fixed = {"train.jsonl": "data/train.jsonl", "valid.jsonl": "data/valid.jsonl",
             "dataset_manifest.json": "data/manifest.json"}
    for filename, reference in fixed.items():
        require(record(run / "inputs" / filename)["sha256"] == plan["frozenInputs"][reference],
                f"Run changed frozen data: {filename}")
    for filename in ("torch_distill.py", "distillation_data.py", "native_read_tools.json"):
        require(record(run / "inputs" / filename)["sha256"] == plan["sourceFiles"][f"backend/ai-server/training/{filename}"],
                f"Executed original trainer/source differs: {filename}")
    for filename in ADAPTER_FILES:
        require(record(run / "selected" / filename)["sha256"] == candidate["adapter_files"][filename], "Selected artifact changed")
    verify_command(trainer, manifest, run, repo, r1, base, resume, plan)
    start_nll, end_nll = nll_history(report, before, end)
    return {"run": run, "report": report, "input": manifest, "candidate": candidate,
            "starting_nll": start_nll, "final_nll": end_nll}


def tensor_bytes(value, torch):
    return value.detach().cpu().contiguous().view(torch.uint8).numpy().tobytes()


def tensor_tree_equal(a, b, torch):
    if isinstance(a, torch.Tensor):
        return isinstance(b, torch.Tensor) and a.dtype == b.dtype and a.shape == b.shape and torch.equal(a, b)
    if type(a) is not type(b):
        return False
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(tensor_tree_equal(a[k], b[k], torch) for k in a)
    if isinstance(a, (list, tuple)):
        return len(a) == len(b) and all(tensor_tree_equal(x, y, torch) for x, y in zip(a, b))
    return a == b


def optimizer_summary(path, step, torch):
    record(path)  # File integrity must be checked before restricted deserialization.
    value = torch.load(path, map_location="cpu", weights_only=True)
    require(isinstance(value, dict) and set(value) == {"optimizer", "rng", "step"}, "Unexpected optimizer snapshot structure")
    require(type(value["step"]) is int and value["step"] == step, "Optimizer snapshot step differs")
    rng = value["rng"]
    require(isinstance(rng, torch.Tensor) and rng.dtype == torch.uint8 and rng.ndim == 1, "Invalid Torch RNG state")
    optimizer = value["optimizer"]
    require(set(optimizer) == {"state", "param_groups"} and len(optimizer["param_groups"]) == 1, "Unexpected optimizer parameter groups")
    group = optimizer["param_groups"][0]
    require(group["lr"] == .0002 and group["weight_decay"] == .01, "Optimizer restored a different learning rate or weight decay")
    require(len(group["params"]) == 112 and set(group["params"]) == set(optimizer["state"]), "Optimizer does not cover all LoRA tensors")
    for state_value in optimizer["state"].values():
        counter = state_value.get("step")
        require(isinstance(counter, torch.Tensor) and counter.numel() == 1 and counter.item() == step,
                "Adam state does not establish the required update count")
        for key in ("exp_avg", "exp_avg_sq"):
            require(key in state_value and bool(torch.isfinite(state_value[key]).all()), "Invalid Adam accumulator")
    return value, {"step": step, "stateEntries": len(optimizer["state"]),
                   "rngSha256": digest(tensor_bytes(rng, torch)), "rngBytes": rng.numel()}


def adapter_fingerprint(path, torch):
    from safetensors import safe_open
    h = hashlib.sha256()
    tensors = []
    with safe_open(path, framework="pt", device="cpu") as handle:
        for stored_name in handle.keys():
            require(re.search(r"\.lora_[AB]\.weight$", stored_name) is not None, "Adapter contains a non-LoRA tensor")
            name = stored_name.replace(".lora_A.weight", ".lora_A.default.weight").replace(".lora_B.weight", ".lora_B.default.weight")
            tensor = handle.get_tensor(stored_name)
            require(tensor.dtype == torch.float32 and bool(torch.isfinite(tensor).all()), "Unexpected/non-finite LoRA tensor")
            tensors.append((name, tensor))
    require(len(tensors) == 112 and sum(t.numel() for _, t in tensors) == 1146880, "Adapter shape/count differs from fixed Qwen rank-8 q/v LoRA")
    for name, tensor in sorted(tensors):
        h.update(name.encode())
        h.update(str((tuple(tensor.shape), str(tensor.dtype))).encode())
        h.update(tensor_bytes(tensor, torch))
    return h.hexdigest()


def checkpoint(trainer, segment, step, nll, torch):
    run = segment["run"]
    folder = run / "checkpoints" / f"step-{step:06d}"
    manifest = trainer.verify_resume(folder, segment["input"]["contract_fingerprint"])
    record(folder / "checkpoint_manifest.json")
    require(manifest["input_manifest_sha256"] == record(run / "training_input_manifest.json")["sha256"], "Checkpoint points to a different run input manifest")
    require(manifest["step"] == step and manifest["validation_nll"] == nll, "Checkpoint step/NLL differs from the measured point")
    for name in (*ADAPTER_FILES, "optimizer.pt"):
        require(record(folder / name)["sha256"] == manifest["files"][name], "Checkpoint file changed")
    config = read_json(folder / "adapter_config.json")
    require(config.get("r") == 8 and config.get("lora_alpha") == 16 and config.get("lora_dropout") == 0,
            "Adapter configuration differs")
    require(set(config.get("target_modules", [])) == {"q_proj", "v_proj"}, "Adapter target modules differ")
    weight_sha = adapter_fingerprint(folder / "adapter_model.safetensors", torch)
    opt, summary = optimizer_summary(folder / "optimizer.pt", step, torch)
    return {"path": folder, "manifest": manifest, "weight_fingerprint": weight_sha,
            "optimizer": opt, "optimizer_summary": summary}


def token_stats(encoded):
    return {"rows": len(encoded), "max_tokens": max(len(x.input_ids) for x in encoded),
            "total_input_tokens": sum(len(x.input_ids) for x in encoded),
            "total_target_tokens": sum(x.target_tokens for x in encoded),
            "exact_prefix_alignment": True, "truncated_rows": 0}


def verify_history(segment, expected_indices, encoded, metadata, plan, before, end):
    report = segment["report"]
    history = report["training_history"]
    require([r["step"] for r in history] == list(range(before + 1, end + 1)), "Optimizer steps are missing or out of sequence")
    require([r["train_row"] for r in history] == expected_indices[before:end], "Frozen seed-17 sample sequence differs")
    for item in history:
        example = encoded[item["train_row"]]
        require(item["input_tokens"] == len(example.input_ids) and item["target_tokens"] == example.target_tokens,
                "Recorded per-step input/target tokens differ from frozen tokenizer")
        for name in ("loss", "gradient_norm", "seconds"):
            value = item.get(name)
            require(type(value) in (int, float) and math.isfinite(value) and value >= 0, f"Invalid step evidence: {name}")
        require(item["seconds"] > 0, "Non-positive measured step duration")
    seen = expected_indices[:end]
    require(len(set(seen)) == end and report["unique_train_rows_seen"] == end, "Repeated or missing training prefix")
    input_count = sum(len(encoded[n].input_ids) for n in seen)
    target_count = sum(encoded[n].target_tokens for n in seen)
    require(report["input_tokens_seen"] == input_count and report["target_tokens_seen"] == target_count,
            "Cumulative input/target token evidence differs")
    selected = [metadata[n] for n in seen]
    counts = {"uniquePrefixes": len(set(seen)), "rowIndices": seen,
              "decisionKindCounts": dict(sorted(Counter(m["decision_kind"] for m in selected).items())),
              "goldToolCounts": dict(sorted(Counter(m["gold_tool"] for m in selected if m["gold_tool"]).items())),
              "familyCounts": dict(sorted(Counter(m["family"] for m in selected).items())),
              "authorityCases": [{"id": m["id"], "case": m["authority_case"], "step": n + 1,
                                  "rowIndex": seen[n], "decisionKind": m["decision_kind"]}
                                 for n, m in enumerate(selected) if m["authority_case"]]}
    require(len(counts["familyCounts"]) == 16, "Completed segment does not cover all 16 training recipes")
    require(counts == plan["preFitCurriculum"]["selectionPointCoverage"][str(end)], "Actual prefix coverage differs from pre-fit frozen curriculum")
    return {**counts, "inputTokensSeen": input_count, "targetTokensSeen": target_count}


def verify_progress(check, coverage):
    expected = {"train_row_indices_seen": sorted(coverage["rowIndices"]),
                "input_tokens_seen": coverage["inputTokensSeen"], "target_tokens_seen": coverage["targetTokensSeen"]}
    require(check["manifest"].get("progress") == expected, "Checkpoint cumulative sample/token progress differs")


def publish_exclusive(path, payload):
    """fsync staging bytes, publish with exclusive hard-link, then fsync directory."""
    path = path.absolute()
    require(path.parent == ROOT and path.name == "experiment-selection.json", "Selection must be a new experiment-root artifact")
    unlinked(ROOT, directory=True)
    require(not path.exists() and not path.is_symlink(), "Selection already exists; refusing to replace it")
    temporary = ROOT / f".selection-{uuid.uuid4().hex}.temporary"
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(temporary, flags, 0o600)
    try:
        with os.fdopen(fd, "wb") as target:
            target.write(payload)
            target.flush()
            os.fsync(target.fileno())
        os.link(temporary, path, follow_symlinks=False)  # FileExistsError is fatal; no overwrite.
        directory_fd = os.open(ROOT, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try:
            os.fsync(directory_fd)
            temporary.unlink()
            os.fsync(directory_fd)
        finally:
            os.close(directory_fd)
    finally:
        if temporary.exists():
            temporary.unlink()


def verify(args):
    # Capture this executable before hashing/tokenization/deserialization so a
    # mid-verification edit cannot be attributed to code that already executed.
    record(Path(__file__))
    r1, r2 = Path(args.r1).absolute(), Path(args.r2).absolute()
    require(r1 != r2, "The two segments must use different output directories")
    report1 = ensure_completed(r1, 0, 100)
    report2 = ensure_completed(r2, 100, 200)
    repo = unlinked(args.repo, directory=True)
    plan_path = repo / PACKAGE / "training-plan.json"
    require(record(plan_path)["sha256"] == PLAN_SHA256, "Frozen training plan changed")
    verify_committed_file(repo, (PACKAGE / "training-plan.json").as_posix(), PLAN_SHA256)
    plan = read_json(plan_path)
    require(set(plan["frozenInputs"]) == DATA_FILES and set(plan["sourceFiles"]) == SOURCE_FILES, "Unexpected input/source inventory")
    require(plan["selection"]["eligibleSteps"] == [100, 200] and plan["selection"]["tieRule"] == "earlier checkpoint",
            "Frozen checkpoint selection policy differs")
    for relative, expected in plan["frozenInputs"].items():
        verify_committed_file(repo, (PACKAGE / relative).as_posix(), expected)
    for relative, expected in plan["sourceFiles"].items():
        verify_committed_file(repo, relative, expected)
    verify_committed_file(repo, "backend/ai-server/training/download_base.py")
    source = repo / "backend/ai-server"
    sys.path.insert(0, str(source))
    trainer = importlib.import_module("training.torch_distill")
    download = importlib.import_module("training.download_base")
    require(Path(trainer.__file__).absolute() == source / "training/torch_distill.py", "Imported an unexpected trainer module")
    actual_versions = {name: importlib.metadata.version(name) for name in VERSIONS}
    require(actual_versions == VERSIONS, "Verifier runtime must use the pinned training dependency environment")
    base = unlinked(plan["base"]["localPath"], directory=True)
    download.verify_snapshot(base)
    for filename in (*download.BASE_FILES, download.MANIFEST):
        record(base / filename)
    base_identity = trainer.identify_base(base, plan["base"]["repository"], plan["base"]["revision"])
    first = verify_run(trainer, r1, report1, repo, plan, r1, base, base_identity, 0, 100, None)
    second = verify_run(trainer, r2, report2, repo, plan, r1, base, base_identity, 100, 200,
                        r1 / "checkpoints/step-000100")
    require(first["input"]["contract_fingerprint"] == second["input"]["contract_fingerprint"], "Segments use different training contracts")
    require(first["final_nll"] == second["starting_nll"], "Step-100 resume NLL differs from the completed first segment")
    require(report1["final_adapter_sha256"] == report2["initial_adapter_sha256"], "Reported starting adapter differs from first segment final weights")
    import torch
    torch.set_num_threads(1)
    c100a = checkpoint(trainer, first, 100, first["final_nll"], torch)
    c100b = checkpoint(trainer, second, 100, second["starting_nll"], torch)
    c200 = checkpoint(trainer, second, 200, second["final_nll"], torch)
    require(c100a["weight_fingerprint"] == c100b["weight_fingerprint"] == report1["final_adapter_sha256"], "Actual resume adapter tensors differ")
    require(c200["weight_fingerprint"] == report2["final_adapter_sha256"], "Actual step-200 adapter differs from training report")
    require(c100a["weight_fingerprint"] != c200["weight_fingerprint"], "Second segment did not change LoRA weights")
    # v2: PEFT serializes target_modules from a set; ordering is not semantic.
    # Weight bytes remain exact. Every other configuration field remains strict.
    weight_bytes_equal = (c100a["manifest"]["files"]["adapter_model.safetensors"] ==
                          c100b["manifest"]["files"]["adapter_model.safetensors"])
    require(weight_bytes_equal, "Step-100 adapter weight bytes changed at resume")
    config_a = read_json(c100a["path"] / "adapter_config.json")
    config_b = read_json(c100b["path"] / "adapter_config.json")
    for config in (config_a, config_b):
        modules = config.get("target_modules")
        require(isinstance(modules, list) and all(isinstance(name, str) for name in modules)
                and len(modules) == len(set(modules)), "Adapter target_modules must be a unique string list")
    require(set(config_a["target_modules"]) == set(config_b["target_modules"]),
            "Adapter target_modules changed across resume")
    require(canonical({k: v for k, v in config_a.items() if k != "target_modules"}) ==
            canonical({k: v for k, v in config_b.items() if k != "target_modules"}),
            "Adapter configuration changed outside target_modules ordering")
    config_bytes_equal = (c100a["manifest"]["files"]["adapter_config.json"] ==
                          c100b["manifest"]["files"]["adapter_config.json"])
    config_diff = ({"target_modules": {"r1": config_a["target_modules"], "r2": config_b["target_modules"]}}
                   if config_a["target_modules"] != config_b["target_modules"] else {})
    require(tensor_tree_equal(c100a["optimizer"], c100b["optimizer"], torch), "Optimizer/RNG resume state is not identical")
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    from transformers import AutoTokenizer
    tokenizer = AutoTokenizer.from_pretrained(base, local_files_only=True, trust_remote_code=False)
    data = repo / PACKAGE / "data"
    _, rows = trainer.read_frozen_inputs(data / "train.jsonl", data / "valid.jsonl", data / "manifest.json")
    require(len(rows["train"]) == 256 and len(rows["valid"]) == 64, "Unexpected frozen corpus sizes")
    manifest = read_json(data / "manifest.json")
    require(trainer.select_validation_indices(manifest["splits"]["valid"], 64, 64, 17) == list(range(64)), "Frozen calibration selection differs")
    encoded = {split: [trainer.encode_example(tokenizer, row, 1536) for row in rows[split]] for split in ("train", "valid")}
    stats = {split: token_stats(values) for split, values in encoded.items()}
    for segment in (first, second):
        require(segment["input"]["tokenization"] == stats == segment["report"]["tokenization"], "Recorded tokenization totals differ from exact re-encoding")
    meta = [decode(line) for line in (data / "prefix-metadata.jsonl").read_bytes().splitlines() if line.strip()]
    meta = [m for m in meta if m["split"] == "train"]
    require(len(meta) == 256, "Missing training prefix provenance")
    for n, (row, item) in enumerate(zip(rows["train"], meta)):
        require(item["record_sha256"] == digest(canonical(row)), "Metadata does not identify its training row")
        require(item["id"] == manifest["splits"]["train"]["prefixIds"][n]
                and item["family"] == manifest["splits"]["train"]["prefixFamilies"][n], "Prefix-to-family mapping differs")
        target = row["messages"][-1]
        calls = target.get("tool_calls", [])
        require(bool(calls) == (item["decision_kind"] == "tool_call"), "Decision class differs from actual native target")
        if calls:
            require(len(calls) == 1 and calls[0]["function"] == {"name": item["gold_tool"], "arguments": item["gold_arguments"]}, "Metadata gold differs from actual target")
    expected_indices = []
    for step in range(200):
        order = list(range(256))
        random.Random(17 + step // 256).shuffle(order)
        expected_indices.append(order[step % 256])
    require(len(set(expected_indices)) == 200, "Expected continuous schedule contains duplicates")
    cover100 = verify_history(first, expected_indices, encoded["train"], meta, plan, 0, 100)
    cover200 = verify_history(second, expected_indices, encoded["train"], meta, plan, 100, 200)
    for check in (c100a, c100b):
        verify_progress(check, cover100)
    verify_progress(c200, cover200)
    eligible = [{"step": 100, "validation_nll": first["final_nll"], "run": str(r1),
                 "checkpoint": str(c100a["path"]), "adapter_tensor_fingerprint": c100a["weight_fingerprint"]},
                {"step": 200, "validation_nll": second["final_nll"], "run": str(r2),
                 "checkpoint": str(c200["path"]), "adapter_tensor_fingerprint": c200["weight_fingerprint"]}]
    chosen = min(eligible, key=lambda item: (item["validation_nll"], item["step"]))
    require(second["candidate"]["selected_checkpoint"]["step"] == chosen["step"]
            and second["candidate"]["selected_checkpoint"]["validation_nll"] == chosen["validation_nll"],
            "Second segment's selected artifact does not match global fixed-point NLL selection")
    # The final candidate must bind the completed 200-step experiment, including
    # its comparison of both eligible points. Even when step 100 wins, use r2's
    # finalized selected/ and candidate manifest; eligible[] retains the original
    # r1 step-100 calibration/checkpoint provenance.
    chosen_segment = second
    chosen_run = r2
    chosen_checkpoint = r2 / "checkpoints" / f"step-{chosen['step']:06d}"
    require(adapter_fingerprint(chosen_run / "selected/adapter_model.safetensors", torch) == chosen["adapter_tensor_fingerprint"],
            "Selected adapter tensors differ from the chosen eligible checkpoint")
    # Take and recheck evidence snapshots before publishing; no report is edited.
    record(Path(__file__))
    for name, original in list(EVIDENCE.items()):
        require(record(Path(name)) == original, f"Evidence changed before publication: {name}")
    result = {"format": "nuni-native-v4-experiment-selection-v1", "verifiedAt": datetime.now(timezone.utc).isoformat(),
              "experimentSourceCommit": SOURCE_COMMIT, "inheritedCoreSourceCommit": plan["sourceCommit"],
              "trainingPlanSha256": PLAN_SHA256, "contractFingerprint": first["input"]["contract_fingerprint"],
              "status": "completed-100-plus-100-verified", "optimizerSteps": 200,
              "modelInferencePerformedByVerifier": False, "trainingPerformedByVerifier": False,
              "heldoutRead": False, "generationOutputsRead": False, "productionActivated": False,
              "versions": actual_versions, "base": base_identity,
              "selection": {"metric": "token-weighted assistant NLL over all 64 frozen calibration rows",
                            "eligibleSteps": [100, 200], "tieRule": "earlier checkpoint", "eligible": eligible,
                            "selected": {**chosen, "run": str(chosen_run), "checkpoint": str(chosen_checkpoint),
                                         "calibrationOriginRun": chosen["run"],
                                         "calibrationOriginCheckpoint": chosen["checkpoint"],
                                         "adapterPath": str(chosen_run / "selected"),
                                         "candidateManifestPath": str(chosen_run / "candidate_manifest.json"),
                                         "candidateManifestSha256": record(chosen_run / "candidate_manifest.json")["sha256"],
                                         "adapterFiles": chosen_segment["candidate"]["adapter_files"]},
                            "usesIndependentEvaluation": False},
              "resumeIdentity": {"r1FinalNllEqualsR2StartingNll": True,
                                 "adapterWeightBytesEqual": weight_bytes_equal,
                                 "adapterConfigurationBytesEqual": config_bytes_equal,
                                 "adapterConfigurationSemanticallyEqual": True,
                                 "adapterConfigurationRawDiff": config_diff,
                                 "adapterConfigurationHashes": {
                                     "r1": c100a["manifest"]["files"]["adapter_config.json"],
                                     "r2": c100b["manifest"]["files"]["adapter_config.json"]},
                                 "adapterTensorsEqual": True, "optimizerAndRngStateEqual": True,
                                 "optimizerBytesEqual": c100a["manifest"]["files"]["optimizer.pt"] == c100b["manifest"]["files"]["optimizer.pt"],
                                 "r1Step100": c100a["optimizer_summary"], "r2Starting100": c100b["optimizer_summary"],
                                 "r2Step200": c200["optimizer_summary"]},
              "actualPrefixCoverage": {"100": cover100, "200": cover200}, "tokenization": stats,
              "reports": {segment["run"].name: {"path": str(segment["run"] / "training_report.json"),
                            **record(segment["run"] / "training_report.json"),
                            "inputManifestSha256": record(segment["run"] / "training_input_manifest.json")["sha256"],
                            "candidateManifestSha256": record(segment["run"] / "candidate_manifest.json")["sha256"]}
                          for segment in (first, second)},
              "externalAcceptanceFreezeReferences": plan["externalAcceptanceFreezeReferences"],
              "budgetCaveat": "This verifies training evidence, not whole-experiment external wall time or subsequent evaluation completion; parent enforces the 3600-second global cap.",
              "verifier": {"path": str(Path(__file__).absolute()), "sha256": record(Path(__file__))["sha256"],
                           "revision": "v2-target-module-order-only",
                           "previousVerifierSha256": "4ace5845ad917bb1cdc8b6655c3e7dd556b07f11d95500bbef1f735e8b85a92f",
                           "includedInExperimentSourceCommit": False},
              "evidenceFiles": dict(sorted(EVIDENCE.items()))}
    result["fingerprint"] = fingerprint(result)
    verify_fingerprint(result, "experiment selection")
    if args.write_selection:
        publish_exclusive(Path(args.output), json.dumps(result, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False).encode() + b"\n")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--r1", type=Path, required=True)
    parser.add_argument("--r2", type=Path, required=True)
    parser.add_argument("--repo", type=Path, default=DEFAULT_REPO)
    parser.add_argument("--output", type=Path, default=ROOT / "experiment-selection.json")
    parser.add_argument("--write-selection", action="store_true", help="Publish only after every completed-run check passes; never overwrite")
    args = parser.parse_args()
    try:
        result = verify(args)
    except (OSError, ValueError, KeyError, TypeError, ImportError, RuntimeError, subprocess.CalledProcessError) as exc:
        state = "selection path exists; inspect its status" if args.output.exists() else "no selection published"
        parser.exit(2, f"Experiment evidence rejected; {state}: {exc}\n")
    print(json.dumps({"verified": True, "published": args.write_selection,
                      "sourceCommit": SOURCE_COMMIT, "selectedStep": result["selection"]["selected"]["step"],
                      "validationNll": result["selection"]["selected"]["validation_nll"],
                      "fingerprint": result["fingerprint"],
                      "output": str(args.output.absolute()) if args.write_selection else None}, indent=2))


if __name__ == "__main__":
    main()
