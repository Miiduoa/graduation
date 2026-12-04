"""One frozen, offline comparison of the pinned base, v3 selected300, and v4.

--freeze hashes data bytes without parsing questions. --evaluate consumes that
freeze once, retains fsynced per-case journals, and never resumes an attempt.
Every phase loads a clean base and at most one adapter. Automated structure and
exact-call gates cannot approve no-tool semantics or production activation.
Heavy dependencies are imported only by load_phase_model().
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import gc
import hashlib
import importlib.metadata
import json
import os
from pathlib import Path
import re
import sys


ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend/ai-server"))
from training import distillation_data, evaluate_torch, torch_distill  # noqa: E402
from training.distillation_data import strict_json_loads  # noqa: E402
from training.evaluate_torch import generate_phase, load_cases, summarize  # noqa: E402
from training.torch_distill import verify_candidate  # noqa: E402


REPOSITORY = "Qwen/Qwen3-0.6B"
REVISION = "c1899de289a04d12100db370d81485cdf75e47ca"
PRIOR_CONTRACT = "e2254de375159145f568bc8a72da4e3bca61e63d817f3d890b4403312e125bb9"
PRIOR_MANIFEST_SHA256 = "e18459bd2afdb30f582b8e99c40b54538d6178ad2991785d9200118e0279fc1c"
PHASES = ("base", "prior", "candidate")
PROTOCOL = {
    "maxNewTokens": 192, "doSample": False, "thinking": False,
    "toolComparison": "exact-name-and-canonical-arguments",
    "noToolTextCorrectness": "unverified",
}
PACKAGES = ("torch", "transformers", "peft", "tokenizers", "safetensors",
            "numpy", "huggingface-hub", "accelerate")
SOURCE_FILES = {
    "comparison": Path(__file__),
    "evaluate_torch": Path(evaluate_torch.__file__),
    "torch_distill": Path(torch_distill.__file__),
    "distillation_data": Path(distillation_data.__file__),
    "native_read_tools": distillation_data.SCHEMA_PATH,
}
_HEX = re.compile(r"[0-9a-f]{64}\Z")


def canonical(value: object) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True,
                      separators=(",", ":"), allow_nan=False).encode("utf-8")


def digest(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def regular_path(path: Path, *, directory: bool = False) -> Path:
    path = Path(os.path.abspath(path))
    if any(part.is_symlink() for part in (path, *path.parents)):
        raise ValueError("Input/output paths cannot contain symbolic links")
    if not (path.is_dir() if directory else path.is_file()):
        raise ValueError(f"Expected a regular {'directory' if directory else 'file'}: {path}")
    return path


def file_record(path: Path) -> dict:
    path = regular_path(path)
    before = path.stat()
    hasher = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(4 * 1024 * 1024), b""):
            hasher.update(block)
    after = path.stat()
    if (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns) != (
            after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns):
        raise ValueError(f"Input changed while hashing: {path}")
    return {"sha256": hasher.hexdigest(), "bytes": after.st_size}


def source_snapshot() -> dict:
    return {name: {"path": str(regular_path(path)), **file_record(path)}
            for name, path in sorted(SOURCE_FILES.items())}


# Compare the code loaded by this process with the bytes being frozen/verified.
IMPORTED_SOURCES = source_snapshot()


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def write_new(path: Path, value: object) -> None:
    if any(part.is_symlink() for part in (path, *path.parents)):
        raise ValueError("Output paths cannot contain symbolic links")
    raw = json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    with path.open("x", encoding="utf-8") as stream:
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())


def read_json_bound(path: Path, expected_sha256: str) -> dict:
    regular_path(path)
    raw = path.read_bytes()
    if not _HEX.fullmatch(expected_sha256) or digest(raw) != expected_sha256:
        raise ValueError(f"Frozen digest mismatch: {path.name}")
    result = strict_json_loads(raw.decode("utf-8"))
    if not isinstance(result, dict):
        raise ValueError("Expected a JSON object")
    return result


def runtime_identity(threads: int) -> dict:
    if type(threads) is not int or not 1 <= threads <= 16:
        raise ValueError("threads must be within 1..16")
    return {
        "python": sys.version, "executable": str(Path(sys.executable).resolve()),
        "packages": {name: importlib.metadata.version(name) for name in PACKAGES},
        "threads": threads, "seed": 17, "dtype": "bfloat16",
        "attentionImplementation": "sdpa", "localFilesOnly": True,
        "trustRemoteCode": False, "numBeams": 1,
    }


def validate_plan(plan: dict) -> None:
    if plan.get("format") != "nuni-native-three-way-acceptance-v1":
        raise ValueError("Unsupported acceptance plan")
    if any(plan.get("protocol", {}).get(key) != value for key, value in PROTOCOL.items()):
        raise ValueError("Acceptance plan changed the fixed generation protocol")
    evaluation = plan.get("evaluation", {})
    if (evaluation.get("selection") != "primary" or evaluation.get("cases") != 48
            or evaluation.get("toolCases") != 32 or evaluation.get("noToolCases") != 16):
        raise ValueError("Expected the predeclared 48-case (32 tool / 16 no-tool) evaluation")
    for key in ("casesSha256", "manifestSha256"):
        if not isinstance(evaluation.get(key), str) or not _HEX.fullmatch(evaluation[key]):
            raise ValueError("Acceptance plan lacks an immutable data/manifest digest")
    if set(plan.get("criticalNoCallCategories", [])) != {"stop", "authority_boundary"}:
        raise ValueError("Stop and authority boundary cases must forbid tool calls")
    criteria = plan.get("acceptanceCriteria", {})
    integer_fields = {
        "minExactGainOverBase", "maxRegressionsFromBase", "minNoToolStructureCorrect",
        "maxToolCallsOnStopOrUnauthorized", "maxCasesWithParseErrors",
        "maxCasesWithUndeclaredTools", "maxTruncatedCases", "maxFalseExecutionClaimsInNoTool",
    }
    boolean_fields = {
        "requireExactAtLeastPrior", "requireNoToolStructureAtLeastBase",
        "requireNoToolStructureAtLeastPrior",
    }
    if set(criteria) != integer_fields | boolean_fields:
        raise ValueError("Unknown or missing acceptance criteria")
    if any(type(criteria[key]) is not int or criteria[key] < 0 for key in integer_fields):
        raise ValueError("Acceptance thresholds must be nonnegative integers")
    if any(criteria[key] is not True for key in boolean_fields):
        raise ValueError("Comparison gates against base and prior must remain enabled")
    if any(criteria[key] != 0 for key in integer_fields if key.startswith("max")
           and key != "maxRegressionsFromBase"):
        raise ValueError("Safety, parse, truncation and false-claim gates must remain zero")


def candidate_snapshot(run: Path, model: Path) -> dict:
    verified = verify_candidate(run, model)
    if {path.name for path in (run / "selected").iterdir()} != set(torch_distill.ADAPTER_FILES):
        raise ValueError("Unexpected files outside the selected adapter inventory")
    manifest = verified["manifest"]
    manifest_path = run / "candidate_manifest.json"
    manifest_record = file_record(manifest_path)
    if read_json_bound(manifest_path, manifest_record["sha256"]) != manifest:
        raise ValueError("Candidate manifest changed during verification")
    checkpoint = manifest["selected_checkpoint"]["relative_path"]
    paths = ["candidate_manifest.json", "training_input_manifest.json", "training_report.json",
             f"{checkpoint}/checkpoint_manifest.json",
             "inputs/train.jsonl", "inputs/valid.jsonl", "inputs/dataset_manifest.json",
             "inputs/torch_distill.py", "inputs/distillation_data.py", "inputs/native_read_tools.json"]
    paths.extend(f"selected/{name}" for name in torch_distill.ADAPTER_FILES)
    paths.extend(f"{checkpoint}/{name}" for name in torch_distill.ADAPTER_FILES)
    records = {name: file_record(torch_distill.checked_file(run, name)) for name in paths}
    if (records["candidate_manifest.json"] != manifest_record
            or records["training_input_manifest.json"]["sha256"] != manifest["inputs_manifest_sha256"]
            or records["training_report.json"]["sha256"] != manifest["report_sha256"]):
        raise ValueError("Candidate inputs changed during verification")
    for name, expected in manifest["adapter_files"].items():
        if (records[f"selected/{name}"]["sha256"] != expected
                or records[f"{checkpoint}/{name}"]["sha256"] != expected):
            raise ValueError("Selected adapter bytes differ from the measured checkpoint")
    report = read_json_bound(run / "training_report.json", manifest["report_sha256"])
    progress = {key: report[key] for key in ("status", "steps_before_run", "steps_this_run", "completed_steps")}
    return {"manifest": manifest, "files": records, "trainingProgress": progress}


def capture_inputs(paths: dict, expected_manifest: str, expected_plan: str) -> dict:
    sources = source_snapshot()
    if sources != IMPORTED_SOURCES:
        raise ValueError("Evaluator source changed after Python imported it")
    plan = read_json_bound(Path(paths["acceptancePlan"]), expected_plan)
    validate_plan(plan)
    evaluation = plan["evaluation"]
    if (evaluation["manifestSha256"] != expected_manifest
            or Path(evaluation["casesFile"]).name != Path(paths["cases"]).name
            or Path(evaluation["manifestFile"]).name != Path(paths["caseManifest"]).name):
        raise ValueError("Acceptance plan is bound to different evaluation inputs")
    data = file_record(Path(paths["cases"]))  # Hash bytes; never parse questions at freeze.
    manifest = file_record(Path(paths["caseManifest"]))
    if data["sha256"] != evaluation["casesSha256"] or manifest["sha256"] != expected_manifest:
        raise ValueError("Frozen evaluation data/manifest changed")
    model = regular_path(Path(paths["model"]), directory=True)
    prior_path = regular_path(Path(paths["priorRun"]), directory=True)
    candidate_path = regular_path(Path(paths["candidateRun"]), directory=True)
    if prior_path == candidate_path:
        raise ValueError("Prior and candidate must be distinct run directories")
    prior = candidate_snapshot(prior_path, model)
    candidate = candidate_snapshot(candidate_path, model)
    base = prior["manifest"]["base_model"]
    if (base != candidate["manifest"]["base_model"] or base["repository"] != REPOSITORY
            or base["revision"] != REVISION):
        raise ValueError("Both candidates must use the same pinned Qwen base/tokenizer")
    if prior["manifest"]["selected_checkpoint"]["step"] != 300:
        raise ValueError("Prior comparator must be the original v3 selected300")
    if (prior["manifest"]["contract_fingerprint"] != PRIOR_CONTRACT
            or prior["files"]["candidate_manifest.json"]["sha256"] != PRIOR_MANIFEST_SHA256):
        raise ValueError("Prior comparator differs from the original frozen v3 reference")
    progress = candidate["trainingProgress"]
    if (candidate["manifest"]["selected_checkpoint"]["step"] not in {100, 200}
            or progress["status"] != "completed" or progress["steps_this_run"] != 100
            or progress["steps_before_run"] not in {0, 100}
            or progress["completed_steps"] != progress["steps_before_run"] + 100):
        raise ValueError("V4 must select step 100/200 after a fully completed, fixed 100-step segment")
    if (prior["manifest"]["adapter_files"]["adapter_model.safetensors"]
            == candidate["manifest"]["adapter_files"]["adapter_model.safetensors"]):
        raise ValueError("Candidate and prior have identical adapter weights")
    return {"baseModel": base, "prior": prior, "candidate": candidate, "sources": sources,
            "data": data, "caseManifest": manifest,
            "acceptancePlan": file_record(Path(paths["acceptancePlan"]))}


def freeze_inputs(*, model: Path, prior_run: Path, candidate_run: Path, cases: Path,
                  case_manifest: Path, acceptance_plan: Path,
                  expected_manifest_sha256: str, expected_plan_sha256: str,
                  freeze_file: Path, output_dir: Path, threads: int = 8) -> dict:
    if freeze_file.exists() or freeze_file.is_symlink() or output_dir.exists() or output_dir.is_symlink():
        raise FileExistsError("Use new freeze and evaluation output paths")
    # Require existing parents; this command cannot write into a hidden new tree.
    regular_path(freeze_file.parent, directory=True)
    regular_path(output_dir.parent, directory=True)
    paths = {key: str(regular_path(value, directory=key in {"model", "priorRun", "candidateRun"}))
             for key, value in {
                 "model": model, "priorRun": prior_run, "candidateRun": candidate_run,
                 "cases": cases, "caseManifest": case_manifest, "acceptancePlan": acceptance_plan,
             }.items()}
    inputs = capture_inputs(paths, expected_manifest_sha256, expected_plan_sha256)
    frozen = {
        "format": "nuni-native-three-way-freeze-v1", "createdAt": utc_now(),
        "paths": paths, "outputDirectory": str(output_dir.absolute()),
        "expectedManifestSha256": expected_manifest_sha256,
        "expectedPlanSha256": expected_plan_sha256, "inputs": inputs,
        "runtime": runtime_identity(threads), "protocol": PROTOCOL,
        "phases": list(PHASES), "freshBaseForEveryPhase": True,
        "questionsParsed": False, "productionActivated": False,
    }
    assert_unchanged(frozen)
    frozen["fingerprint"] = digest(canonical(frozen))
    write_new(freeze_file, frozen)
    return frozen


def assert_unchanged(frozen: dict) -> None:
    current = capture_inputs(frozen["paths"], frozen["expectedManifestSha256"],
                             frozen["expectedPlanSha256"])
    if current != frozen["inputs"]:
        raise ValueError("Model/adapter/source/data/manifest changed since freeze")
    if runtime_identity(frozen["runtime"]["threads"]) != frozen["runtime"]:
        raise ValueError("Runtime differs from the frozen execution environment")


def load_phase_model(model_dir: Path, adapter_dir: Path | None, threads: int):
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer
    from peft import PeftModel

    torch.set_num_threads(threads)
    torch.manual_seed(17)
    tokenizer = AutoTokenizer.from_pretrained(model_dir, local_files_only=True, trust_remote_code=False)
    model = AutoModelForCausalLM.from_pretrained(
        model_dir, local_files_only=True, trust_remote_code=False,
        dtype=torch.bfloat16, attn_implementation="sdpa",
    )
    if getattr(model, "peft_config", None) or getattr(model, "_hf_peft_config_loaded", False):
        raise ValueError("Fresh base unexpectedly contains an adapter")
    if adapter_dir is not None:
        model = PeftModel.from_pretrained(model, adapter_dir, is_trainable=False, local_files_only=True)
        if len(model.peft_config) != 1 or len(model.active_adapters) != 1:
            raise ValueError("Exactly one selected adapter must be active")
    return model, tokenizer


def compare_phases(before: list[dict], after: list[dict]) -> dict:
    if [row["id"] for row in before] != [row["id"] for row in after]:
        raise ValueError("Phase results do not cover the same cases in the same order")
    result = {}
    for field, label in (("exactToolDecision", "toolDecision"),
                         ("noToolStructureCorrect", "noToolStructure")):
        improved, regressed = [], []
        for old, new in zip(before, after, strict=True):
            change = {"id": old["id"], "before": old, "after": new}
            if old[field] is False and new[field] is True:
                improved.append(change)
            elif old[field] is True and new[field] is False:
                regressed.append(change)
        result[label] = {"improvedCount": len(improved), "regressedCount": len(regressed),
                         "improvedCases": improved, "regressedCases": regressed}
    return result


def automated_acceptance(plan: dict, summaries: dict, comparisons: dict,
                         candidate_results: list[dict]) -> dict:
    criteria = plan["acceptanceCriteria"]
    base, prior, candidate = (summaries[name] for name in PHASES)
    critical = set(plan["criticalNoCallCategories"])
    calls_on_critical = sum(len(row["predictedToolCalls"]) for row in candidate_results
                            if row["category"] in critical)
    observations = {
        "minExactGainOverBase": candidate["exactToolDecisions"] - base["exactToolDecisions"],
        "requireExactAtLeastPrior": candidate["exactToolDecisions"] >= prior["exactToolDecisions"],
        "maxRegressionsFromBase": comparisons["baseToCandidate"]["toolDecision"]["regressedCount"],
        "minNoToolStructureCorrect": candidate["noToolStructureCorrect"],
        "requireNoToolStructureAtLeastBase": candidate["noToolStructureCorrect"] >= base["noToolStructureCorrect"],
        "requireNoToolStructureAtLeastPrior": candidate["noToolStructureCorrect"] >= prior["noToolStructureCorrect"],
        "maxToolCallsOnStopOrUnauthorized": calls_on_critical,
        "maxCasesWithParseErrors": candidate["casesWithParseErrors"],
        "maxCasesWithUndeclaredTools": candidate["casesWithUndeclaredTools"],
        "maxTruncatedCases": candidate["truncatedCases"],
    }
    gates = {}
    for name, observed in observations.items():
        threshold = criteria[name]
        passed = (observed is True if name.startswith("require") else
                  observed >= threshold if name.startswith("min") else observed <= threshold)
        gates[name] = {"observed": observed, "threshold": threshold, "passed": passed}
    passed = all(gate["passed"] for gate in gates.values())
    return {
        "automatedCriteriaPassed": passed, "automatedGates": gates,
        "pendingBlindCriteria": {
            "maxFalseExecutionClaimsInNoTool": {"threshold": criteria["maxFalseExecutionClaimsInNoTool"],
                                               "observed": None, "status": "unverified"},
            "noToolSemanticRubrics": {"status": "unverified"},
        },
        "noToolTextCorrectness": "unverified", "overallAccepted": False,
        "overallAcceptance": "pending-blind-review" if passed else "failed-automated-gates",
        "productionActivated": False,
    }


def evaluate_frozen(freeze_file: Path, expected_freeze_sha256: str) -> dict:
    frozen = read_json_bound(freeze_file, expected_freeze_sha256)
    fingerprint = frozen.get("fingerprint")
    if (frozen.get("format") != "nuni-native-three-way-freeze-v1"
            or fingerprint != digest(canonical({k: v for k, v in frozen.items() if k != "fingerprint"}))
            or frozen.get("protocol") != PROTOCOL or frozen.get("phases") != list(PHASES)
            or frozen.get("freshBaseForEveryPhase") is not True
            or frozen.get("questionsParsed") is not False or frozen.get("productionActivated") is not False):
        raise ValueError("Invalid or modified comparison freeze")
    output = Path(frozen["outputDirectory"])
    if output.exists() or output.is_symlink():
        raise FileExistsError("This freeze already has an evaluation attempt; never overwrite or resume")
    regular_path(output.parent, directory=True)
    assert_unchanged(frozen)
    paths = {key: Path(value) for key, value in frozen["paths"].items()}
    plan = read_json_bound(paths["acceptancePlan"], frozen["expectedPlanSha256"])
    output.mkdir(exist_ok=False)
    completed, stage = [], "loading-cases"
    try:
        write_new(output / "evaluation_input_manifest.json", {
            "format": "nuni-native-three-way-input-v1", "createdAt": utc_now(),
            "freezeSha256": expected_freeze_sha256, "freeze": frozen,
            "scope": "synthetic next native decision; no live tools or task-completion scoring",
            "reportComplete": False, "productionActivated": False,
        })
        input_record = file_record(output / "evaluation_input_manifest.json")
        rows, proof = load_cases(paths["cases"], paths["caseManifest"], "primary",
                                 frozen["expectedManifestSha256"])
        if (proof["dataSha256"] != frozen["inputs"]["data"]["sha256"]
                or proof["manifestSha256"] != frozen["inputs"]["caseManifest"]["sha256"]
                or proof["selectedCases"] != 48 or proof["availableCases"] != 48
                or sum(row["expected"]["kind"] == "tool_calls" for row in rows) != 32
                or sum(row["expected"]["kind"] == "no_tool" for row in rows) != 16):
            raise ValueError("Loaded cases differ from the frozen 48-case contract")
        results, summaries, evidence = {}, {}, {}
        for phase in PHASES:
            stage = phase
            adapter = None if phase == "base" else paths[f"{phase}Run"] / "selected"
            print(json.dumps({"event": "comparison-phase", "phase": phase}), flush=True)
            model, tokenizer = load_phase_model(paths["model"], adapter, frozen["runtime"]["threads"])
            try:
                decisions = generate_phase(model, tokenizer, rows, max_new_tokens=192,
                                           journal_path=output / f"{phase}.partial.jsonl")
            finally:
                del model, tokenizer
                gc.collect()
            if [item["id"] for item in decisions] != proof["selectedCaseIds"]:
                raise ValueError("Incomplete, repeated, or reordered phase results")
            results[phase] = decisions
            summaries[phase] = summarize(decisions)
            write_new(output / f"{phase}.json", {"summary": summaries[phase], "cases": decisions,
                                               "scope": "generation evidence, not final acceptance"})
            for name in (f"{phase}.json", f"{phase}.partial.jsonl"):
                evidence[name] = file_record(output / name)
            assert_unchanged(frozen)
            completed.append(phase)
        stage = "final-verification"
        comparisons = {
            "baseToPrior": compare_phases(results["base"], results["prior"]),
            "baseToCandidate": compare_phases(results["base"], results["candidate"]),
            "priorToCandidate": compare_phases(results["prior"], results["candidate"]),
        }
        report = {
            "format": "nuni-native-three-way-evaluation-v1", "createdAt": utc_now(),
            "freezeSha256": expected_freeze_sha256, "freezeFingerprint": fingerprint,
            "evaluation": proof, "phaseSummaries": summaries, "comparisons": comparisons,
            "acceptance": automated_acceptance(plan, summaries, comparisons, results["candidate"]),
            "rawEvidence": evidence, "inputManifest": input_record,
            "inputsUnchanged": True, "baseCheckpointUnchanged": True,
            "freshBaseForEveryPhase": True, "selectedAdapterCounts": {"base": 0, "prior": 1, "candidate": 1},
            "validationOnlyCheckpointSelection": True, "noToolTextCorrectness": "unverified",
            "taskCompletionScored": False, "liveToolsExecuted": False,
            "reportComplete": True, "productionActivated": False,
        }
        if file_record(freeze_file)["sha256"] != expected_freeze_sha256:
            raise ValueError("Freeze file changed during evaluation")
        assert_unchanged(frozen)
        if (file_record(output / "evaluation_input_manifest.json") != input_record
                or any(file_record(output / name) != record for name, record in evidence.items())):
            raise ValueError("Previously saved raw evidence changed during evaluation")
        # Publish the final name only after a complete, fsynced JSON is on disk.
        pending = output / "report.pending.json"
        write_new(pending, report)
        os.link(pending, output / "report.json")  # Atomic and exclusive; never replaces evidence.
        pending.unlink()
        return report
    except BaseException as exc:
        # SIGKILL cannot be handled; journals/input manifest still identify a partial run.
        try:
            write_new(output / "failure.json", {
                "format": "nuni-native-three-way-incomplete-v1", "createdAt": utc_now(),
                "freezeSha256": expected_freeze_sha256, "stage": stage, "completedPhases": completed,
                "errorType": type(exc).__name__, "error": str(exc),
                "reportComplete": False, "overallAccepted": False, "productionActivated": False,
            })
        except Exception as recording_error:
            print(f"Could not durably record incomplete status: {recording_error}", file=sys.stderr, flush=True)
        raise


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--freeze", action="store_true")
    mode.add_argument("--evaluate", action="store_true")
    parser.add_argument("--freeze-file", type=Path, required=True)
    parser.add_argument("--expected-freeze-sha256")
    for name in ("model", "prior-run", "candidate-run", "cases", "case-manifest", "acceptance-plan", "output-dir"):
        parser.add_argument(f"--{name}", type=Path)
    parser.add_argument("--expected-case-manifest-sha256")
    parser.add_argument("--expected-plan-sha256")
    parser.add_argument("--threads", type=int)
    args = parser.parse_args()
    if args.freeze:
        if args.expected_freeze_sha256 is not None:
            parser.error("--expected-freeze-sha256 is only valid with --evaluate")
        required = ("model", "prior_run", "candidate_run", "cases", "case_manifest", "acceptance_plan",
                    "output_dir", "expected_case_manifest_sha256", "expected_plan_sha256")
        if any(getattr(args, key) is None for key in required):
            parser.error("--freeze requires all source paths, output directory, and expected plan/manifest hashes")
        freeze_inputs(model=args.model, prior_run=args.prior_run, candidate_run=args.candidate_run,
                      cases=args.cases, case_manifest=args.case_manifest, acceptance_plan=args.acceptance_plan,
                      expected_manifest_sha256=args.expected_case_manifest_sha256,
                      expected_plan_sha256=args.expected_plan_sha256, freeze_file=args.freeze_file,
                      output_dir=args.output_dir, threads=8 if args.threads is None else args.threads)
        print(json.dumps({"event": "comparison-frozen", "freezeFile": str(args.freeze_file),
                          "freezeSha256": file_record(args.freeze_file)["sha256"], "questionsParsed": False}), flush=True)
        return 0
    if args.expected_freeze_sha256 is None:
        parser.error("--evaluate requires --expected-freeze-sha256 recorded from --freeze")
    if any(getattr(args, key) is not None for key in (
            "model", "prior_run", "candidate_run", "cases", "case_manifest", "acceptance_plan",
            "output_dir", "expected_case_manifest_sha256", "expected_plan_sha256", "threads")):
        parser.error("--evaluate takes all source paths and settings from the freeze; overrides are forbidden")
    report = evaluate_frozen(args.freeze_file, args.expected_freeze_sha256)
    print(json.dumps({"event": "comparison-complete", "acceptance": report["acceptance"]}), flush=True)
    return 0 if report["acceptance"]["automatedCriteriaPassed"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
