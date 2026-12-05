"""Bounded CPU LoRA on immutable local pretrained checkpoints.

Training reads only frozen train/validation assistant prefixes. The native
tokenizer template must have an exact character AND token prefix boundary.
No prompt token is supervised; no input or target is truncated. Candidates are
selected by validation NLL, never activated or evaluated on held-out tasks here.
Heavy optional packages are imported only by run_training().
"""
from __future__ import annotations

import argparse
from copy import deepcopy
from dataclasses import dataclass
import hashlib
import importlib.metadata
import json
import math
import os
from pathlib import Path
import random
import re
import resource
import shutil
import signal
import sys
import time

from . import distillation_data
from .distillation_data import _normalize_trajectory, native_tool_schemas, strict_json_loads


INPUT_MANIFEST = "training_input_manifest.json"
CANDIDATE_MANIFEST = "candidate_manifest.json"
ADAPTER_FILES = ("adapter_config.json", "adapter_model.safetensors")
_SHA = re.compile(r"[a-f0-9]{64}\Z")


def canonical(value: object) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def sha_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def sha_file(path: Path) -> str:
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"Expected a regular, unlinked file: {path.name}")
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(8 * 1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def checked_file(root: Path, relative: str) -> Path:
    path = Path(relative)
    if path.is_absolute() or ".." in path.parts or not path.parts:
        raise ValueError("Artifact path must remain inside its root")
    result = root / path
    for current in (result, *result.parents):
        if current == root.parent:
            break
        if current.is_symlink():
            raise ValueError("Artifact paths cannot use symbolic links")
    if not result.is_file():
        raise ValueError(f"Missing artifact: {relative}")
    return result


def atomic_json(path: Path, value: object) -> None:
    temporary = path.with_name(path.name + ".temporary")
    if path.is_symlink() or temporary.is_symlink():
        raise ValueError("Output cannot be a symbolic link")
    temporary.write_text(json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False) + "\n")
    temporary.replace(path)


def with_fingerprint(value: dict) -> dict:
    return {**value, "fingerprint": sha_bytes(canonical(value))}


def verify_fingerprint(value: dict) -> None:
    if not isinstance(value, dict) or value.get("fingerprint") != sha_bytes(canonical({
        key: item for key, item in value.items() if key != "fingerprint"
    })):
        raise ValueError("Artifact fingerprint mismatch")


def identify_base(model_dir: Path, repository: str, revision: str) -> dict:
    """Bind the actual safetensors/tokenizer/config files to a pinned download."""
    if model_dir.is_symlink() or not model_dir.is_dir() or not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise ValueError("A local model directory and immutable 40-character revision are required")
    download = strict_json_loads(checked_file(model_dir, "download_manifest.json").read_text())
    if download.get("repository") != repository or download.get("revision") != revision:
        raise ValueError("Local download identity differs from the requested base")
    files = download.get("files")
    required = {"config.json", "tokenizer_config.json", "tokenizer.json", "model.safetensors"}
    if not isinstance(files, dict) or not required.issubset(files):
        raise ValueError("Local snapshot is missing model or tokenizer inputs")
    inventory = {path.name for path in model_dir.iterdir()}
    if inventory != set(files) | {"download_manifest.json"}:
        raise ValueError("Unexpected local model files outside the pinned download inventory")
    actual = {}
    for name, expected in sorted(files.items()):
        if Path(name).name != name or not isinstance(expected, dict):
            raise ValueError("Invalid base file entry")
        path = checked_file(model_dir, name)
        digest = sha_file(path)
        if digest != expected.get("sha256") or path.stat().st_size != expected.get("bytes"):
            raise ValueError(f"Base snapshot file changed: {name}")
        actual[name] = {"sha256": digest, "bytes": path.stat().st_size}
    actual["download_manifest.json"] = {"sha256": sha_file(model_dir / "download_manifest.json"),
                                        "bytes": (model_dir / "download_manifest.json").stat().st_size}
    return with_fingerprint({"repository": repository, "revision": revision, "files": actual})


def normalize_prefix(row: dict) -> dict:
    if not isinstance(row, dict) or set(row) != {"messages", "tools"}:
        raise ValueError("Expected native messages/tools assistant-prefix records")
    messages = row["messages"]
    if not isinstance(messages, list) or not messages or messages[-1].get("role") != "assistant":
        raise ValueError("Each training record must finish with an assistant decision")
    # Reuse the existing strict read-schema/turn validator. An unfinished final
    # native call gets temporary synthetic results ONLY for structural checking;
    # they are removed before the actual tokenizer sees this record.
    checked = deepcopy(messages)
    calls = checked[-1].get("tool_calls", [])
    if calls:
        if not isinstance(calls, list) or any(not isinstance(call, dict) for call in calls):
            raise ValueError("Invalid final tool calls")
        checked.extend({"role": "tool", "tool_call_id": call.get("id"), "content": "{}"} for call in calls)
        checked.append({"role": "assistant", "content": "Structural validation sentinel."})
    normalized = _normalize_trajectory({
        "trajectory_id": "prefix-validation", "scenario_family": "prefix-validation",
        "provenance": "assistant-authored-synthetic", "messages": checked, "tools": row["tools"],
    }, native_tool_schemas())
    return {"messages": normalized["messages"][:len(messages)], "tools": normalized["tools"]}


@dataclass(frozen=True)
class EncodedExample:
    input_ids: tuple[int, ...]
    prompt_tokens: int

    @property
    def target_tokens(self) -> int:
        return len(self.input_ids) - self.prompt_tokens


def encode_example(tokenizer, row: dict, max_seq_length: int) -> EncodedExample:
    row = normalize_prefix(row)
    options = {"tools": row["tools"], "tokenize": False, "enable_thinking": False}
    prompt = tokenizer.apply_chat_template(row["messages"][:-1], add_generation_prompt=True, **options)
    complete = tokenizer.apply_chat_template(row["messages"], add_generation_prompt=False, **options)
    if not complete.startswith(prompt):
        raise ValueError("Native assistant character prefix does not align; refusing to guess a mask")
    prompt_ids = tokenizer.encode(prompt, add_special_tokens=False)
    input_ids = tokenizer.encode(complete, add_special_tokens=False)
    if not prompt_ids or input_ids[:len(prompt_ids)] != prompt_ids:
        raise ValueError("Native assistant token prefix does not align; refusing to train on prompt tokens")
    if len(input_ids) <= len(prompt_ids):
        raise ValueError("Native assistant target is empty")
    if len(input_ids) > max_seq_length:
        raise ValueError(f"Input has {len(input_ids)} tokens > {max_seq_length}; truncation is forbidden")
    return EncodedExample(tuple(input_ids), len(prompt_ids))


def read_frozen_inputs(train: Path, valid: Path, manifest: Path) -> tuple[dict[str, bytes], dict[str, list[dict]]]:
    if train.resolve() == valid.resolve():
        raise ValueError("Training and validation inputs must be different files")
    paths = {"train.jsonl": train, "valid.jsonl": valid, "dataset_manifest.json": manifest}
    payloads = {name: checked_file(path.parent, path.name).read_bytes() for name, path in paths.items()}
    metadata = strict_json_loads(payloads["dataset_manifest.json"].decode())
    if metadata.get("provenance") != "assistant-authored-synthetic":
        raise ValueError("Training requires explicitly synthetic provenance")
    rows, groups = {}, {}
    for split in ("train", "valid"):
        info = metadata.get("splits", {}).get(split, {})
        source = payloads[f"{split}.jsonl"]
        if info.get("sha256") != sha_bytes(source):
            raise ValueError(f"Frozen {split} file does not match its dataset manifest")
        rows[split] = [strict_json_loads(line) for line in source.decode().splitlines() if line.strip()]
        if not rows[split] or len(rows[split]) != info.get("assistantDecisions"):
            raise ValueError(f"Frozen {split} row count differs from its dataset manifest")
        families = info.get("scenarioFamilies")
        if not isinstance(families, list) or not families or any(not isinstance(x, str) for x in families):
            raise ValueError("Each split needs explicit scenario families")
        groups[split] = set(families)
    if groups["train"] & groups["valid"]:
        raise ValueError("Scenario family leakage between train and validation")
    train_keys = {sha_bytes(canonical(row)) for row in rows["train"]}
    if any(sha_bytes(canonical(row)) in train_keys for row in rows["valid"]):
        raise ValueError("Identical assistant prefix occurs in train and validation")
    return payloads, rows


def select_validation_indices(info: dict, row_count: int, limit: int, seed: int) -> list[int]:
    """Choose a fixed family-balanced subset before any model result exists."""
    mapping = info.get("prefixFamilies")
    families = info.get("scenarioFamilies")
    if (not isinstance(mapping, list) or len(mapping) != row_count or not isinstance(families, list) or
            not families or any(not isinstance(family, str) for family in mapping) or set(mapping) != set(families)):
        raise ValueError("Validation needs a complete prefix-to-family mapping")
    if limit < len(set(families)):
        raise ValueError("Validation limit must cover every scenario family")
    groups = {family: [index for index, current in enumerate(mapping) if current == family]
              for family in sorted(set(families))}
    for family, indices in groups.items():
        local_seed = int(hashlib.sha256(f"{seed}:{family}".encode()).hexdigest(), 16)
        random.Random(local_seed).shuffle(indices)
    chosen, depth = [], 0
    while len(chosen) < min(limit, row_count):
        for indices in groups.values():
            if depth < len(indices) and len(chosen) < min(limit, row_count):
                chosen.append(indices[depth])
        depth += 1
    return sorted(chosen)


def verify_input_manifest(run_dir: Path) -> dict:
    manifest = strict_json_loads(checked_file(run_dir, INPUT_MANIFEST).read_text())
    verify_fingerprint(manifest)
    if manifest.get("format") != "nuni-torch-training-input-v1":
        raise ValueError("Unsupported Torch training input manifest")
    expected = {"inputs/train.jsonl", "inputs/valid.jsonl", "inputs/dataset_manifest.json",
                "inputs/torch_distill.py", "inputs/distillation_data.py", "inputs/native_read_tools.json"}
    if "distillation" in manifest["training_config"]:
        expected.update({"inputs/teacher_loss.py", "inputs/teacher_manifest.json", "inputs/teacher.safetensors"})
    if set(manifest.get("files", {})) != expected:
        raise ValueError("Training input inventory differs from the complete expected input set")
    for name, record in manifest["files"].items():
        if sha_file(checked_file(run_dir, name)) != record.get("sha256"):
            raise ValueError(f"Training input changed: {name}")
    contract = {key: manifest[key] for key in ("base_model", "files", "training_config", "versions")}
    if manifest.get("contract_fingerprint") != sha_bytes(canonical(contract)):
        raise ValueError("Training contract fingerprint mismatch")
    return manifest


def verify_candidate(run_dir: Path, model_dir: Path) -> dict:
    """Pure-stdlib verification for the independent task-generation evaluator."""
    run_dir, model_dir = Path(run_dir), Path(model_dir)
    if run_dir.is_symlink():
        raise ValueError("Candidate root cannot be linked")
    candidate = strict_json_loads(checked_file(run_dir, CANDIDATE_MANIFEST).read_text())
    verify_fingerprint(candidate)
    if (candidate.get("format") != "nuni-torch-candidate-v1" or
            candidate.get("evaluation_status") != "awaiting_evaluation" or
            candidate.get("production_activated") is not False):
        raise ValueError("Expected an inactive Torch candidate awaiting independent evaluation")
    inputs = verify_input_manifest(run_dir)
    if (sha_file(run_dir / INPUT_MANIFEST) != candidate.get("inputs_manifest_sha256") or
            inputs["contract_fingerprint"] != candidate.get("contract_fingerprint") or
            inputs["base_model"] != candidate.get("base_model")):
        raise ValueError("Candidate training inputs do not match")
    identity = identify_base(model_dir, inputs["base_model"]["repository"], inputs["base_model"]["revision"])
    if identity != inputs["base_model"]:
        raise ValueError("Candidate uses a different base/tokenizer checkpoint")
    if set(candidate.get("adapter_files", {})) != set(ADAPTER_FILES):
        raise ValueError("Candidate must bind both PEFT adapter files")
    for name, digest in candidate["adapter_files"].items():
        if sha_file(checked_file(run_dir, f"selected/{name}")) != digest:
            raise ValueError(f"Candidate adapter changed: {name}")
    report_path = checked_file(run_dir, "training_report.json")
    if sha_file(report_path) != candidate.get("report_sha256"):
        raise ValueError("Candidate training report changed")
    report = strict_json_loads(report_path.read_text())
    if (not isinstance(report, dict) or report.get("format") != "nuni-torch-training-report-v1" or
            report.get("status") not in {"completed", "bounded_stop"} or
            report.get("contract_fingerprint") != inputs["contract_fingerprint"] or
            report.get("training_config") != inputs["training_config"] or report.get("versions") != inputs["versions"]):
        raise ValueError("Candidate report is not a completed run of its training contract")
    before, steps, completed = (report.get(key) for key in ("steps_before_run", "steps_this_run", "completed_steps"))
    if (any(type(value) is not int for value in (before, steps, completed)) or
            before < 0 or steps < 1 or completed != before + steps):
        raise ValueError("Candidate report lacks positive, consistent optimizer steps")
    initial, final = (report.get(key) for key in ("initial_adapter_sha256", "final_adapter_sha256"))
    if (not isinstance(initial, str) or not isinstance(final, str) or not _SHA.fullmatch(initial) or
            not _SHA.fullmatch(final) or initial == final or report.get("initial_noop_max_error") != 0.0 or
            report.get("base_checkpoint_unchanged") is not True or report.get("heldout_read") is not False or
            report.get("selection_uses_heldout") is not False or report.get("production_activated") is not False):
        raise ValueError("Candidate report does not establish an inactive, updated LoRA over an unchanged base")
    selected = candidate.get("selected_checkpoint", {})
    if (type(selected.get("step")) is not int or not 0 < selected["step"] <= completed or
            type(selected.get("validation_nll")) not in (int, float) or
            not math.isfinite(selected["validation_nll"]) or selected["validation_nll"] < 0):
        raise ValueError("Candidate lacks a trained validation-selected checkpoint")
    history = report.get("validation_history")
    if not isinstance(history, list) or not history:
        raise ValueError("Candidate selection lacks a validation history")
    eligible = []
    for measurement in history:
        if (not isinstance(measurement, dict) or type(measurement.get("step")) is not int or
                type(measurement.get("nll")) not in (int, float) or not math.isfinite(measurement["nll"]) or
                measurement["nll"] < 0 or measurement.get("kind") not in {"starting_model", "trained_checkpoint"}):
            raise ValueError("Invalid validation history measurement")
        measured_step = measurement["step"]
        if ((measurement["kind"] == "starting_model" and measured_step != before) or
                (measurement["kind"] == "trained_checkpoint" and not before < measured_step <= completed)):
            raise ValueError("Validation measurement is outside its optimizer run")
        if measurement["kind"] == "trained_checkpoint" or (before > 0 and measured_step == before):
            eligible.append(measurement)
    if not eligible:
        raise ValueError("No trained validation checkpoint is eligible for selection")
    best = min(eligible, key=lambda item: item["nll"])
    if (selected["step"] != best["step"] or selected["validation_nll"] != best["nll"] or
            report.get("selected_step") != selected["step"] or
            report.get("selected_validation_nll") != selected["validation_nll"]):
        raise ValueError("Selected checkpoint is not the recorded minimum validation NLL")
    checkpoint = checked_file(run_dir, selected.get("relative_path", "") + "/checkpoint_manifest.json")
    checkpoint_manifest = strict_json_loads(checkpoint.read_text())
    verify_fingerprint(checkpoint_manifest)
    if checkpoint_manifest.get("contract_fingerprint") != inputs["contract_fingerprint"]:
        raise ValueError("Selected checkpoint training contract differs")
    if (checkpoint_manifest.get("step") != selected["step"] or
            checkpoint_manifest.get("validation_nll") != selected["validation_nll"]):
        raise ValueError("Selected checkpoint step or validation NLL differs")
    for name in ADAPTER_FILES:
        if checkpoint_manifest["files"].get(name) != candidate["adapter_files"][name]:
            raise ValueError("Selected adapter does not match the measured checkpoint")
    return {"manifest": candidate, "adapter_path": run_dir / "selected", "model_path": model_dir}


def _tensor_fingerprint(named_parameters) -> str:
    digest = hashlib.sha256()
    for name, value in sorted(named_parameters):
        digest.update(name.encode())
        digest.update(str((tuple(value.shape), str(value.dtype))).encode())
        digest.update(value.detach().cpu().contiguous().view(__import__("torch").uint8).numpy().tobytes())
    return digest.hexdigest()


def assistant_logits(model, example: EncodedExample, torch):
    """Return causal predictions aligned to the assistant target, including end of message."""
    ids = torch.tensor([example.input_ids], dtype=torch.long)
    targets = ids[:, example.prompt_tokens:]
    logits = model(input_ids=ids, logits_to_keep=example.target_tokens + 1, use_cache=False).logits
    if logits.shape[1] != example.target_tokens + 1:
        raise ValueError("Model does not support exact target-only causal projection")
    return logits[:, :-1].reshape(-1, logits.shape[-1]).float(), targets.reshape(-1)


def assistant_loss(model, example: EncodedExample, torch):
    return torch.nn.functional.cross_entropy(*assistant_logits(model, example, torch))


def verify_resume(checkpoint: Path, contract_fingerprint: str) -> dict:
    manifest = strict_json_loads(checked_file(checkpoint, "checkpoint_manifest.json").read_text())
    verify_fingerprint(manifest)
    if manifest.get("format") != "nuni-torch-checkpoint-v1" or manifest.get("contract_fingerprint") != contract_fingerprint:
        raise ValueError("Resume checkpoint uses a different training contract")
    if set(manifest.get("files", {})) != {*ADAPTER_FILES, "optimizer.pt"}:
        raise ValueError("Resume checkpoint inventory is incomplete")
    for name, digest in manifest["files"].items():
        if sha_file(checked_file(checkpoint, name)) != digest:
            raise ValueError(f"Resume checkpoint changed: {name}")
    if type(manifest.get("step")) is not int or manifest["step"] <= 0:
        raise ValueError("Invalid checkpoint step")
    return manifest


def run_training(args: argparse.Namespace) -> dict:
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer
    from peft import LoraConfig, PeftModel, get_peft_model

    if (args.steps < 1 or args.max_seconds <= 0 or args.max_seq_length < 16 or
            args.valid_limit < 1 or args.eval_every < 1 or args.checkpoint_every < 1 or
            args.rank < 1 or not math.isfinite(args.learning_rate) or args.learning_rate <= 0 or
            not 1 <= args.threads <= (os.cpu_count() or 1)):
        raise ValueError("Invalid bounded training settings")
    if args.output.exists() or args.output.is_symlink():
        raise ValueError("Use a new --output directory; existing run evidence must not be overwritten")
    if args.dtype == "bfloat16" and "avx512_bf16" not in Path("/proc/cpuinfo").read_text():
        raise ValueError("CPU BF16 support was not established; choose float32 explicitly")
    torch.set_num_threads(args.threads)
    torch.set_num_interop_threads(1)
    torch.manual_seed(args.seed)
    torch.use_deterministic_algorithms(True)
    dtype = torch.bfloat16 if args.dtype == "bfloat16" else torch.float32
    # Capture source before expensive hashing/tokenization. A source edit during
    # encoding must not be recorded as the source that produced earlier tokens.
    sources = {"torch_distill.py": Path(__file__), "distillation_data.py": Path(distillation_data.__file__),
               "native_read_tools.json": distillation_data.SCHEMA_PATH}
    cache = getattr(args, "teacher_cache", None)
    if cache is not None:
        from . import teacher_loss
        sources["teacher_loss.py"] = Path(teacher_loss.__file__)
    source_payloads = {name: path.read_bytes() for name, path in sources.items()}
    base_identity = identify_base(args.model, args.repository, args.revision)
    payloads, rows = read_frozen_inputs(args.train, args.valid, args.dataset_manifest)
    tokenizer = AutoTokenizer.from_pretrained(args.model, local_files_only=True, trust_remote_code=False)
    encoded = {split: [encode_example(tokenizer, row, args.max_seq_length) for row in records]
               for split, records in rows.items()}
    for name, path in sources.items():
        if sha_file(path) != sha_bytes(source_payloads[name]):
            raise ValueError(f"Source changed during input preparation: {name}")
    lengths = {split: {"rows": len(values), "max_tokens": max(len(x.input_ids) for x in values),
                       "total_input_tokens": sum(len(x.input_ids) for x in values),
                       "total_target_tokens": sum(x.target_tokens for x in values),
                       "exact_prefix_alignment": True, "truncated_rows": 0}
               for split, values in encoded.items()}
    if args.encode_only:
        print(json.dumps({"tokenization": lengths, "training_started": False}), flush=True)
        return {"tokenization": lengths, "training_started": False}
    payloads.update(source_payloads)
    versions = {name: importlib.metadata.version(name) for name in (
        "torch", "transformers", "peft", "tokenizers", "safetensors", "numpy", "huggingface-hub", "accelerate",
    )}
    config = {"seed": args.seed, "rank": args.rank, "lora_alpha": args.rank * 2, "lora_dropout": 0.0,
              "target_modules": ["q_proj", "v_proj"], "batch_size": 1, "learning_rate": args.learning_rate,
              "weight_decay": 0.01, "clip_grad_norm": 1.0, "dtype": args.dtype, "threads": args.threads,
              "max_seq_length": args.max_seq_length, "valid_limit": args.valid_limit,
              "eval_every": args.eval_every, "checkpoint_every": args.checkpoint_every,
              "validation_sampling": "deterministic family-balanced round-robin",
              "assistant_only_loss": True, "enable_thinking": False, "input_truncation": False,
              "gradient_checkpointing": True, "attention_implementation": "sdpa"}
    teacher = None
    if cache is not None:
        for name in ("teacher_manifest.json", "teacher.safetensors"):
            payloads[name] = checked_file(cache, name).read_bytes()
        teacher, config["distillation"] = teacher_loss.load_teacher(
            payloads["teacher_manifest.json"], payloads["teacher.safetensors"], base_identity,
            sha_bytes(payloads["train.jsonl"]), encoded["train"], args.kd_weight, torch,
        )
        config["gradient_checkpointing"] = False
    file_records = {f"inputs/{name}": {"sha256": sha_bytes(payload), "bytes": len(payload)}
                    for name, payload in payloads.items()}
    contract = {"base_model": base_identity, "files": file_records, "training_config": config, "versions": versions}
    contract_fingerprint = sha_bytes(canonical(contract))
    resume = verify_resume(args.resume, contract_fingerprint) if args.resume else None
    args.output.mkdir(parents=True)
    (args.output / "inputs").mkdir()
    for name, payload in payloads.items():
        (args.output / "inputs" / name).write_bytes(payload)
    input_manifest = with_fingerprint({
        "format": "nuni-torch-training-input-v1", **contract,
        "contract_fingerprint": contract_fingerprint,
        "command": [sys.executable, "-m", "training.torch_distill", *sys.argv[1:]],
        "requested_steps_this_run": args.steps, "max_seconds": args.max_seconds,
        "resume_checkpoint": ({"path": str(args.resume.resolve()), "manifest_sha256":
                              sha_file(args.resume / "checkpoint_manifest.json")} if args.resume else None),
        "tokenization": lengths, "heldout_read": False,
    })
    atomic_json(args.output / INPUT_MANIFEST, input_manifest)
    input_manifest_sha = sha_file(args.output / INPUT_MANIFEST)
    verify_input_manifest(args.output)
    for name, path in sources.items():
        if sha_file(path) != sha_bytes(source_payloads[name]):
            raise ValueError(f"Source changed before model loading: {name}")

    started = time.monotonic()
    base = AutoModelForCausalLM.from_pretrained(args.model, dtype=dtype, device_map="cpu", local_files_only=True,
                                              trust_remote_code=False, attn_implementation="sdpa")
    base.config.use_cache = False
    probe = torch.tensor([encoded["train"][0].input_ids[:64]], dtype=torch.long)
    autocast = lambda: torch.autocast("cpu", dtype=dtype, enabled=args.dtype == "bfloat16")
    base.eval()
    with torch.no_grad(), autocast():
        baseline_probe = base(input_ids=probe, logits_to_keep=1).logits.float().clone()
    model = get_peft_model(base, LoraConfig(r=args.rank, lora_alpha=args.rank * 2, lora_dropout=0.0,
                                          target_modules=["q_proj", "v_proj"], bias="none", task_type="CAUSAL_LM"))
    model.eval()
    with torch.no_grad(), autocast():
        noop_error = (model(input_ids=probe, logits_to_keep=1).logits.float() - baseline_probe).abs().max().item()
    if noop_error != 0.0:
        raise ValueError(f"Fresh LoRA is not a verified no-op: {noop_error}")
    if args.resume:
        model = model.unload()
        model = PeftModel.from_pretrained(model, args.resume, is_trainable=True, local_files_only=True)
    if config["gradient_checkpointing"]:
        model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
        model.enable_input_require_grads()
    trainable = [(name, value) for name, value in model.named_parameters() if value.requires_grad]
    if not trainable or any("lora_" not in name for name, _ in trainable):
        raise ValueError("Only LoRA parameters may be trainable")
    initial_adapter_sha = _tensor_fingerprint(trainable)
    optimizer = torch.optim.AdamW([value for _, value in trainable], lr=args.learning_rate, weight_decay=0.01)
    step = 0
    progress = {"input_tokens_seen": 0, "target_tokens_seen": 0, "train_row_indices_seen": []}
    if resume:
        state = torch.load(checked_file(args.resume, "optimizer.pt"), map_location="cpu", weights_only=True)
        if state.get("step") != resume["step"]:
            raise ValueError("Resume optimizer step differs from the checkpoint manifest")
        optimizer.load_state_dict(state["optimizer"])
        torch.set_rng_state(state["rng"])
        step, progress = resume["step"], deepcopy(resume["progress"])
    first_step = step
    seen = set(progress["train_row_indices_seen"])
    dataset_metadata = strict_json_loads(payloads["dataset_manifest.json"].decode())
    valid_indices = select_validation_indices(dataset_metadata["splits"]["valid"],
                                              len(encoded["valid"]), args.valid_limit, args.seed)
    validation_data = [encoded["valid"][index] for index in valid_indices]
    stop_requested = [False]
    old_handlers = {sig: signal.getsignal(sig) for sig in (signal.SIGINT, signal.SIGTERM)}
    for sig in old_handlers:
        signal.signal(sig, lambda _sig, _frame: stop_requested.__setitem__(0, True))
    history, evaluations = [], []
    best = None
    last_checkpoint = None

    def evaluate_nll():
        model.eval()
        weighted, tokens = 0.0, 0
        with torch.no_grad(), autocast():
            for sample in validation_data:
                value = assistant_loss(model, sample, torch).item()
                if not math.isfinite(value):
                    raise ValueError("Non-finite validation loss")
                weighted += value * sample.target_tokens
                tokens += sample.target_tokens
        return weighted / tokens

    def save_checkpoint(validation_nll=None):
        nonlocal last_checkpoint
        folder = args.output / "checkpoints" / f"step-{step:06d}"
        if folder.exists():
            manifest = strict_json_loads((folder / "checkpoint_manifest.json").read_text())
            if validation_nll is not None and manifest.get("validation_nll") != validation_nll:
                manifest.pop("fingerprint")
                manifest["validation_nll"] = validation_nll
                atomic_json(folder / "checkpoint_manifest.json", with_fingerprint(manifest))
            last_checkpoint = folder
            return folder
        temporary = folder.with_name(folder.name + ".temporary")
        temporary.mkdir(parents=True)
        model.save_pretrained(temporary, safe_serialization=True)
        torch.save({"optimizer": optimizer.state_dict(), "rng": torch.get_rng_state(), "step": step}, temporary / "optimizer.pt")
        manifest = with_fingerprint({
            "format": "nuni-torch-checkpoint-v1", "contract_fingerprint": contract_fingerprint,
            "input_manifest_sha256": input_manifest_sha, "step": step,
            "validation_nll": validation_nll,
            "progress": {**progress, "train_row_indices_seen": sorted(seen)},
            "files": {name: sha_file(temporary / name) for name in (*ADAPTER_FILES, "optimizer.pt")},
        })
        atomic_json(temporary / "checkpoint_manifest.json", manifest)
        temporary.replace(folder)
        last_checkpoint = folder
        return folder

    def write_progress(status):
        report = {"format": "nuni-torch-training-report-v1", "status": status,
                  "contract_fingerprint": contract_fingerprint, "versions": versions, "training_config": config,
                  "tokenization": lengths, "trainable_parameters": sum(value.numel() for _, value in trainable),
                  "total_parameters": sum(value.numel() for value in model.parameters()),
                  "initial_noop_max_error": noop_error, "initial_adapter_sha256": initial_adapter_sha,
                  "steps_before_run": first_step, "completed_steps": step, "steps_this_run": step - first_step,
                  "unique_train_rows_seen": len(seen), "input_tokens_seen": progress["input_tokens_seen"],
                  "target_tokens_seen": progress["target_tokens_seen"],
                  "validation_row_indices": valid_indices, "validation_selection": "minimum token-weighted assistant NLL",
                  "training_history": history, "validation_history": evaluations,
                  "elapsed_seconds": time.monotonic() - started,
                  "max_rss_kib": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                  "heldout_read": False, "production_activated": False}
        atomic_json(args.output / "training_report.json", report)
        return report

    try:
        initial_validation = evaluate_nll()
        evaluations.append({"step": step, "nll": initial_validation, "kind": "starting_model"})
        if resume:
            folder = save_checkpoint(initial_validation)
            best = (initial_validation, step, folder)
        print(json.dumps({"event": "training_started", "step": step, "validation_nll": initial_validation,
                          "trainable_parameters": sum(value.numel() for _, value in trainable), "tokenization": lengths}), flush=True)
        write_progress("training")
        while step - first_step < args.steps and not stop_requested[0]:
            if time.monotonic() - started >= args.max_seconds:
                break
            order = list(range(len(encoded["train"])))
            random.Random(args.seed + step // len(order)).shuffle(order)
            index = order[step % len(order)]
            sample = encoded["train"][index]
            tick = time.monotonic()
            model.train()
            optimizer.zero_grad(set_to_none=True)
            components = {}
            with autocast():
                if teacher is None:
                    loss = assistant_loss(model, sample, torch)
                else:
                    logits, targets = assistant_logits(model, sample, torch)
                    loss, components = teacher_loss.loss_for_row(logits, targets, teacher, index, torch)
            if not torch.isfinite(loss):
                raise ValueError("Non-finite training loss")
            loss.backward()
            norm = torch.nn.utils.clip_grad_norm_([value for _, value in trainable], 1.0)
            if not torch.isfinite(norm):
                raise ValueError("Non-finite LoRA gradient")
            optimizer.step()
            step += 1
            seen.add(index)
            progress["input_tokens_seen"] += len(sample.input_ids)
            progress["target_tokens_seen"] += sample.target_tokens
            record = {"step": step, "train_row": index, "loss": loss.item(), "gradient_norm": norm.item(),
                      "input_tokens": len(sample.input_ids), "target_tokens": sample.target_tokens,
                      "seconds": time.monotonic() - tick, **components}
            history.append(record)
            if step % args.eval_every == 0 or step - first_step == args.steps or stop_requested[0]:
                nll = evaluate_nll()
                evaluations.append({"step": step, "nll": nll, "kind": "trained_checkpoint"})
                folder = save_checkpoint(nll)
                if best is None or nll < best[0]:
                    best = (nll, step, folder)
                print(json.dumps({"event": "validation", "step": step, "nll": nll}), flush=True)
            elif step % args.checkpoint_every == 0:
                save_checkpoint()
            if step % 10 == 0 or len(history) == 1:
                print(json.dumps({"event": "train_step", **record}), flush=True)
                write_progress("training")
        if not history:
            raise ValueError("Bound ended before any optimizer step; no trained candidate exists")
        if not evaluations or evaluations[-1]["step"] != step:
            nll = evaluate_nll()
            evaluations.append({"step": step, "nll": nll, "kind": "trained_checkpoint"})
            folder = save_checkpoint(nll)
            if best is None or nll < best[0]:
                best = (nll, step, folder)
        final_adapter_sha = _tensor_fingerprint(trainable)
        if final_adapter_sha == initial_adapter_sha:
            raise ValueError("Optimizer steps did not change LoRA weights")
        if identify_base(args.model, args.repository, args.revision) != base_identity:
            raise ValueError("Base checkpoint files changed during training")
        verify_input_manifest(args.output)
        for name, path in sources.items():
            if sha_file(path) != sha_bytes(payloads[name]):
                raise ValueError(f"Executed source changed during training: {name}")
        selected = args.output / "selected"
        selected.mkdir()
        for name in ADAPTER_FILES:
            shutil.copyfile(best[2] / name, selected / name)
        report = write_progress("completed" if step - first_step == args.steps else "bounded_stop")
        report.update({"final_adapter_sha256": final_adapter_sha, "base_checkpoint_unchanged": True,
                       "selected_step": best[1], "selected_validation_nll": best[0],
                       "starting_validation_nll": initial_validation, "validation_improved": best[0] < initial_validation,
                       "selection_uses_heldout": False, "stop_reason": "requested_steps" if step - first_step == args.steps
                       else "signal" if stop_requested[0] else "time_limit"})
        atomic_json(args.output / "training_report.json", report)
        candidate = with_fingerprint({
            "format": "nuni-torch-candidate-v1", "inputs_manifest_sha256": input_manifest_sha,
            "contract_fingerprint": contract_fingerprint, "base_model": base_identity,
            "selected_checkpoint": {"step": best[1], "validation_nll": best[0],
                                    "relative_path": best[2].relative_to(args.output).as_posix()},
            "adapter_files": {name: sha_file(selected / name) for name in ADAPTER_FILES},
            "report_sha256": sha_file(args.output / "training_report.json"),
            "evaluation_status": "awaiting_evaluation", "production_activated": False,
        })
        atomic_json(args.output / CANDIDATE_MANIFEST, candidate)
        verify_candidate(args.output, args.model)
        print(json.dumps({"event": "candidate_saved", "steps_this_run": step - first_step,
                          "selected_step": best[1], "selected_validation_nll": best[0],
                          "max_rss_kib": report["max_rss_kib"], "candidate_fingerprint": candidate["fingerprint"]}), flush=True)
        return report
    except BaseException:
        write_progress("failed")
        raise
    finally:
        for sig, handler in old_handlers.items():
            signal.signal(sig, handler)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--repository", default="Qwen/Qwen3-0.6B")
    parser.add_argument("--revision", default="c1899de289a04d12100db370d81485cdf75e47ca")
    parser.add_argument("--train", type=Path, required=True)
    parser.add_argument("--valid", type=Path, required=True)
    parser.add_argument("--dataset-manifest", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--steps", type=int, default=600, help="Additional optimizer steps in this bounded run")
    parser.add_argument("--max-seconds", type=float, default=3600)
    parser.add_argument("--max-seq-length", type=int, default=2048)
    parser.add_argument("--rank", type=int, default=8)
    parser.add_argument("--learning-rate", type=float, default=2e-4)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--seed", type=int, default=17)
    parser.add_argument("--dtype", choices=("bfloat16", "float32"), default="bfloat16")
    parser.add_argument("--checkpoint-every", type=int, default=100)
    parser.add_argument("--eval-every", type=int, default=100)
    parser.add_argument("--valid-limit", type=int, default=32)
    parser.add_argument("--resume", type=Path)
    parser.add_argument("--teacher-cache", type=Path, help="Frozen teacher distributions aligned to the training rows")
    parser.add_argument("--kd-weight", type=float, default=0.5, help="Teacher KL weight when using --teacher-cache")
    parser.add_argument("--encode-only", action="store_true")
    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    for name in ("model", "train", "valid", "dataset_manifest", "output", "resume"):
        value = getattr(args, name)
        if value is not None:
            setattr(args, name, value.absolute())
    try:
        run_training(args)
    except (OSError, ValueError, TypeError) as exc:
        parser.exit(2, f"CPU distillation rejected: {exc}\n")


if __name__ == "__main__":
    main()
