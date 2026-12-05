"""Verify published inference evidence against the trained adapters and frozen inputs."""

import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RESULTS = ROOT / "results"
PHASES = {"base": ("student", None), "candidate": ("student", "kd-bounded"),
          "teacher": ("teacher", None), "gold-control": ("student", "gold-only"),
          "web-base": ("student", None), "web-candidate": ("student", "kd-bounded")}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def check_phase(name, directory, trained):
    model, run = PHASES[name]
    report = json.loads((directory / "manifest.json").read_bytes())
    # Published manifests explicitly label file checksums. Reconstruct the
    # exact generator manifest and check the digest saved at collection time.
    original = report.pop("original_manifest_sha256")
    hashes = report["model_and_adapter_sha256"]
    if not all(v.startswith("sha256:") for v in hashes.values()):
        raise ValueError(f"{name}: untyped model checksum")
    report["model_and_adapter_sha256"] = {k: v.removeprefix("sha256:") for k, v in hashes.items()}
    if sha((json.dumps(report, ensure_ascii=False, indent=2) + "\n").encode()) != original:
        raise ValueError(f"{name}: original manifest cannot be reconstructed")
    files = trained["models"][model]["files"]
    expected = {"model/" + k: v for k, v in files.items()}
    if run is not None:
        training = json.loads((RESULTS / run / "training-report.json").read_bytes())
        weights = (RESULTS / run / "adapters.safetensors").read_bytes()
        if sha(weights) != training["selected_adapter_sha256"]:
            raise ValueError(f"{name}: selected weight digest mismatch")
        expected["adapter/adapters.safetensors"] = "sha256:" + sha(weights)
        expected["adapter/adapter_config.json"] = "sha256:" + sha((RESULTS / run / "adapter_config.json").read_bytes())
    is_web = name.startswith("web-")
    cases = RESULTS / "web/web-probe.jsonl" if is_web else ROOT / "acceptance.jsonl"
    rows = [json.loads(line) for line in (directory / "predictions.jsonl").read_bytes().splitlines()]
    ids = [json.loads(line)["id"] for line in cases.read_bytes().splitlines()]
    eos = report["eos_token_ids"]
    vocab_size = trained["valid_output_ids"]  # The pinned Qwen3 tokenizer has contiguous IDs.
    for row in rows:
        tokens = row["token_ids"]
        if (not tokens or len(tokens) != row["generated_tokens"] or len(tokens) > 192
                or any(type(token) is not int or not 0 <= token < vocab_size for token in tokens)):
            raise ValueError(f"{name}: invalid generated token sequence")
        stopped = tokens[-1] in eos
        if (any(token in eos for token in tokens[:-1]) or row["eos"] != stopped
                or row["truncated"] == stopped or (not stopped and len(tokens) != 192)
                or row["finish_reason"] != ("stop" if stopped else "length")):
            raise ValueError(f"{name}: inconsistent token termination")
    conditions = (
        eos == [151645], vocab_size == 151669,
        hashes == expected, report["adapter_loaded"] == (run is not None),
        report["cases_sha256"] == sha(cases.read_bytes()), report["cases"] == len(ids),
        [r["id"] for r in rows] == ids,
        report["predictions_sha256"] == sha((directory / "predictions.jsonl").read_bytes()),
        report["generator_sha256"] == sha((ROOT / "generate.py").read_bytes()),
        report["greedy"] is True, report["enable_thinking"] is False, report["max_new_tokens"] == 192,
    )
    if not all(conditions):
        raise ValueError(f"{name}: model, decoder or journal identity mismatch")
    return [r["prompt_sha256"] for r in rows]


def main():
    trained = json.loads((RESULTS / "kd-bounded/training-report.json").read_bytes())
    prompts = {}
    for name in PHASES:
        prompts[name] = check_phase(name, RESULTS / "inference" / name, trained)
    if not (prompts["base"] == prompts["candidate"] == prompts["teacher"] == prompts["gold-control"]
            and prompts["web-base"] == prompts["web-candidate"]):
        raise ValueError("Compared models received different prompts")
    print("Verified six model identities, original manifests, case files and paired prompt sequences.")


if __name__ == "__main__":
    main()
