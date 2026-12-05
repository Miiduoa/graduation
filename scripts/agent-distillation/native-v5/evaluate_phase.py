"""One immutable offline native generation phase; never executes live tools.

Use a fresh process/output directory for each model. Reuses the native scorer
and generation protocol; retains every raw decision before starting the next.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import importlib.metadata
import json
import os
from pathlib import Path
import sys
import time

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend/ai-server"))
from training import distillation_data, evaluate_torch, torch_distill

REPOSITORY = "Qwen/Qwen3-0.6B"
REVISION = "c1899de289a04d12100db370d81485cdf75e47ca"
PACKAGES = ("torch", "transformers", "peft", "tokenizers", "safetensors",
            "numpy", "huggingface-hub", "accelerate")


def sources():
    return {name: torch_distill.sha_file(Path(path)) for name, path in {
        "phase": __file__, "torch_distill": torch_distill.__file__,
        "evaluate_torch": evaluate_torch.__file__,
        "distillation_data": distillation_data.__file__,
        "native_read_tools": distillation_data.SCHEMA_PATH,
    }.items()}


IMPORTED_SOURCES = sources()


def write_new(path, value):
    with path.open("x", encoding="utf-8") as stream:
        stream.write(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n")
        stream.flush()
        os.fsync(stream.fileno())


def read_cases(args):
    if args.kind == "acceptance":
        rows, proof = evaluate_torch.load_cases(
            args.cases, args.manifest, "primary", args.manifest_sha)
        return rows, proof
    raw = args.cases.read_bytes()
    manifest_raw = args.manifest.read_bytes()
    manifest = distillation_data.strict_json_loads(manifest_raw.decode())
    if (evaluate_torch.digest(manifest_raw) != args.manifest_sha
            or manifest.get("format") != "nuni-development-tool-order-v1"
            or manifest.get("developmentOnly") is not True
            or manifest.get("acceptanceEligible") is not False
            or manifest.get("dataDigest") != "sha256:" + evaluate_torch.digest(raw)):
        raise ValueError("Development suite scope or fingerprints changed")
    rows = [distillation_data.strict_json_loads(line) for line in raw.decode().splitlines()]
    if (type(manifest.get("rows")) is not int or manifest["rows"] < 1
            or len(rows) != manifest["rows"]
            or len({row["id"] for row in rows}) != len(rows)):
        raise ValueError("Invalid development case inventory")
    for row in rows:
        messages = row.get("messages")
        if (not isinstance(messages, list) or not messages
                or not isinstance(messages[-1], dict)
                or messages[-1].get("role") not in {"user", "tool"}):
            raise ValueError("Development history must stop before the assistant decision")
    return rows, {"rows": len(rows), "developmentOnly": True, "acceptanceEligible": False}


def run(args):
    started = time.monotonic()
    if not 1 <= args.threads <= 16:
        raise ValueError("Expected 1..16 CPU threads")
    for path in (args.cases, args.manifest, args.model, args.output, args.candidate_run):
        if path is not None and any(p.is_symlink() for p in (path, *path.parents)):
            raise ValueError("Input and output paths may not contain symbolic links")
    if args.output.exists():
        raise FileExistsError("Each phase needs a new output directory")
    data_sha = torch_distill.sha_file(args.cases)
    manifest_sha = torch_distill.sha_file(args.manifest)
    if manifest_sha != args.manifest_sha or sources() != IMPORTED_SOURCES:
        raise ValueError("Input manifest or imported sources changed")
    base = torch_distill.identify_base(args.model, REPOSITORY, REVISION)
    candidate = None
    if args.candidate_run is not None:
        candidate = torch_distill.verify_candidate(args.candidate_run, args.model)["manifest"]
        if candidate["base_model"] != base:
            raise ValueError("Adapter belongs to another base")
    # Selection/weights/source/data are recorded before parsing heldout cases.
    args.output.mkdir(parents=True, exist_ok=False)
    identity = {
        "format": "nuni-offline-native-phase-v1", "label": args.label,
        "createdAt": datetime.now(timezone.utc).isoformat(), "kind": args.kind,
        "base": base, "candidate": candidate, "sources": IMPORTED_SOURCES,
        "casesSha256": data_sha, "manifestSha256": manifest_sha,
        "python": sys.version,
        "versions": {name: importlib.metadata.version(name) for name in PACKAGES},
        "protocol": {"threads": args.threads, "dtype": "bfloat16", "seed": 17,
                     "maxNewTokens": 192, "doSample": False, "thinking": False,
                     "attentionImplementation": "sdpa", "freshBase": True,
                     "trustRemoteCode": False, "localFilesOnly": True},
        "liveToolsExecuted": False, "productionActivated": False,
    }
    write_new(args.output / "identity.json", identity)
    rows, proof = read_cases(args)
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer
    from peft import PeftModel
    torch.set_num_threads(args.threads)
    torch.manual_seed(17)
    tokenizer = AutoTokenizer.from_pretrained(args.model, local_files_only=True, trust_remote_code=False)
    model = AutoModelForCausalLM.from_pretrained(
        args.model, local_files_only=True, trust_remote_code=False,
        dtype=torch.bfloat16, attn_implementation="sdpa")
    if getattr(model, "peft_config", None) or getattr(model, "_hf_peft_config_loaded", False):
        raise ValueError("Base already contains an adapter")
    if candidate is not None:
        model = PeftModel.from_pretrained(model, args.candidate_run / "selected",
                                        is_trainable=False, local_files_only=True)
        if len(model.peft_config) != 1 or len(model.active_adapters) != 1:
            raise ValueError("Expected exactly one active adapter")
    results = []
    with (args.output / "raw.jsonl").open("x", encoding="utf-8") as journal:
        for index, row in enumerate(rows):
            result = evaluate_torch.generate_phase(model, tokenizer, [row], max_new_tokens=192)[0]
            journal.write(json.dumps(result, ensure_ascii=False, allow_nan=False) + "\n")
            journal.flush()
            os.fsync(journal.fileno())
            results.append(result)
            print(json.dumps({"event": "phase-progress", "phase": args.label,
                              "completed": index + 1, "total": len(rows)}), flush=True)
    if (sources() != IMPORTED_SOURCES or torch_distill.sha_file(args.cases) != data_sha
            or torch_distill.sha_file(args.manifest) != manifest_sha
            or torch_distill.identify_base(args.model, REPOSITORY, REVISION) != base):
        raise ValueError("Source, data, or base changed during generation")
    if candidate is not None and torch_distill.verify_candidate(args.candidate_run, args.model)["manifest"] != candidate:
        raise ValueError("Candidate changed during generation")
    report = {"identitySha256": torch_distill.sha_file(args.output / "identity.json"),
              "rawSha256": torch_distill.sha_file(args.output / "raw.jsonl"),
              "summary": evaluate_torch.summarize(results), "proof": proof,
              "seconds": time.monotonic() - started, "inputsUnchanged": True,
              "completed": True, "liveToolsExecuted": False, "productionActivated": False}
    write_new(args.output / "report.json", report)
    print(json.dumps({"event": "phase-complete", **report}, ensure_ascii=False), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--candidate-run", type=Path)
    parser.add_argument("--cases", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--manifest-sha", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--label", required=True)
    parser.add_argument("--kind", choices=("acceptance", "order-probe"), required=True)
    parser.add_argument("--threads", type=int, default=8)
    args = parser.parse_args()
    run(args)


if __name__ == "__main__":
    main()
