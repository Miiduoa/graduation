"""Distil a frozen teacher into the student on corrected campus agent demonstrations."""
import argparse
from datetime import datetime, timezone
import importlib.metadata
import json
import math
import os
from pathlib import Path
import random
import re
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent
V5 = HERE.parent
SERVER = V5.parents[2] / "backend" / "ai-server"
sys.path.insert(0, str(SERVER))
from training import torch_distill as trainer  # noqa: E402


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def now():
    return datetime.now(timezone.utc).isoformat()


def cache_config(cache, base, train_hash, expected):
    manifest_file = cache / "teacher_manifest.json"
    weights_file = cache / "teacher.safetensors"
    manifest = read(manifest_file)
    trainer.verify_fingerprint(manifest)
    teacher = manifest["teacher"]
    trainer.verify_fingerprint(teacher)
    if (manifest.get("format") != "nuni-assistant-teacher-cache-v1" or
            teacher["repository"] != expected["repository"] or teacher["revision"] != expected["revision"] or
            "sha256:" + teacher["fingerprint"] != expected["identityDigest"] or manifest["student"] != base):
        raise ValueError("Teacher cache identifies a different teacher or student")
    weights_hash = trainer.sha_file(weights_file)
    if (manifest["weights_sha256"] != weights_hash or manifest["train_sha256"] != train_hash or
            manifest["top_k"] != expected["topK"] or manifest["temperature"] != expected["temperature"]):
        raise ValueError("Teacher cache weights, sequence corpus or soft-target parameters differ")
    return {"teacher_repository": teacher["repository"], "teacher_revision": teacher["revision"],
            "teacher_fingerprint": teacher["fingerprint"],
            "cache_manifest_sha256": trainer.sha_file(manifest_file), "cache_weights_sha256": weights_hash,
            "top_k": manifest["top_k"], "temperature": manifest["temperature"],
            "kd_weight": expected["kdWeight"], "objective": expected["objective"]}


def prepare_plan(model, receipt_path, cache):
    plan = read(HERE / "plan.json")
    predecessor = V5 / "evidence/cpu8-snapshot/input-manifest.json"
    if "sha256:" + trainer.sha_file(predecessor) != plan["originalInputManifest"]:
        raise ValueError("Previous training input manifest changed")
    original = read(predecessor)
    trainer.verify_fingerprint(original)
    base = original["base_model"]
    if trainer.identify_base(model, base["repository"], base["revision"]) != base:
        raise ValueError("Base model differs from the pinned v5 input")
    data = HERE / "data"
    _, splits = trainer.read_frozen_inputs(data / "train.jsonl", data / "valid.jsonl", data / "manifest.json")
    if [len(splits[key]) for key in ("train", "valid")] != [240, 64]:
        raise ValueError("The corrected corpus must contain 240 training and 64 calibration prefixes")
    sources = {
        "train.jsonl": data / "train.jsonl", "valid.jsonl": data / "valid.jsonl",
        "dataset_manifest.json": data / "manifest.json",
        "torch_distill.py": SERVER / "training/torch_distill.py",
        "distillation_data.py": SERVER / "training/distillation_data.py",
        "native_read_tools.json": SERVER / "training/native_read_tools.json",
        "teacher_loss.py": SERVER / "training/teacher_loss.py",
        "teacher_manifest.json": cache / "teacher_manifest.json",
        "teacher.safetensors": cache / "teacher.safetensors",
    }
    files = {f"inputs/{name}": {"bytes": path.stat().st_size, "sha256": trainer.sha_file(path)}
             for name, path in sources.items()}
    for name, pinned in plan["corpus"].items():
        if "sha256:" + files[f"inputs/{name}"]["sha256"] != pinned:
            raise ValueError(f"Corrected corpus file changed: {name}")
    for name in ("inputs/distillation_data.py", "inputs/native_read_tools.json"):
        if files[name] != original["files"][name]:
            raise ValueError(f"Frozen data handling or tool schema changed: {name}")
    train_hash = files["inputs/train.jsonl"]["sha256"]
    if train_hash == original["files"]["inputs/train.jsonl"]["sha256"]:
        raise ValueError("The historical corpus lacks the supervision corrections")
    kd = cache_config(cache, base, train_hash, plan["teacher"])
    versions = {name: importlib.metadata.version(name) for name in original["versions"]}
    if versions != original["versions"]:
        raise ValueError(f"Training library versions differ: {versions}")
    config = {**original["training_config"], "threads": plan["threads"],
              "gradient_checkpointing": False, "distillation": kd}
    receipt = read(receipt_path)
    hashes = {key: receipt[key] for key in ("casesSha256", "manifestSha256")}
    hashes["planSha256"] = receipt.get("planSha256", receipt.get("acceptancePlanSha256"))
    if not all(isinstance(s, str) and re.fullmatch("[0-9a-f]{64}", s) for s in hashes.values()):
        raise ValueError("An exact digest is required for each frozen acceptance input")
    return {
        **plan, "frozenAt": now(), "runnerSha256": trainer.sha_file(Path(__file__)),
        "templateSha256": trainer.sha_file(HERE / "plan.json"),
        "trainingConfig": config, "baseModel": base, "versions": versions,
        "files": files, "teacherCache": {"directory": str(cache), **kd},
        "acceptance": {**plan["acceptanceProtocol"], **hashes,
                       "freezeReceiptSha256": trainer.sha_file(receipt_path),
                       "evaluatorSha256": trainer.sha_file(V5 / "evaluate_phase.py"),
                       "acceptanceScorerSha256": trainer.sha_file(HERE / "evaluation/acceptance.py")},
    }


def command(model, output, step, seconds, plan):
    config = plan["trainingConfig"]
    cmd = [
        sys.executable, "-B", "-m", "training.torch_distill", "--model", str(model),
        "--repository", plan["baseModel"]["repository"], "--revision", plan["baseModel"]["revision"],
        "--train", str(HERE / "data/train.jsonl"), "--valid", str(HERE / "data/valid.jsonl"),
        "--dataset-manifest", str(HERE / "data/manifest.json"), "--output", str(output / f"train-{step}"),
        "--steps", "120", "--max-seconds", str(seconds), "--max-seq-length", str(config["max_seq_length"]),
        "--rank", str(config["rank"]), "--learning-rate", str(config["learning_rate"]),
        "--threads", str(config["threads"]), "--seed", str(config["seed"]), "--dtype", config["dtype"],
        "--checkpoint-every", str(config["checkpoint_every"]), "--eval-every", str(config["eval_every"]),
        "--valid-limit", str(config["valid_limit"]),
        "--teacher-cache", plan["teacherCache"]["directory"], "--kd-weight", str(config["distillation"]["kd_weight"]),
    ]
    if step == 240:
        cmd += ["--resume", str(output / "train-120/checkpoints/step-000120")]
    return cmd


def verify_distillation_history(history, kd):
    weight = kd["kd_weight"]
    for update in history:
        ce, kl, loss = (update.get(key) for key in ("gold_ce", "teacher_kl", "loss"))
        if not all(type(value) in (int, float) and math.isfinite(value) for value in (ce, kl, loss)):
            raise ValueError("Missing finite gold or teacher loss in optimizer history")
        expected = (1 - weight) * ce + weight * kd["temperature"] ** 2 * kl
        if ce < 0 or kl < -1e-5 or not math.isclose(loss, expected, rel_tol=1e-5, abs_tol=1e-6):
            raise ValueError("Recorded loss differs from the frozen distillation objective")


def verified_segment(root, model, step, plan, receipt):
    run = root / f"train-{step}"
    candidate = trainer.verify_candidate(run, model)["manifest"]
    inputs = trainer.verify_input_manifest(run)
    report = read(run / "training_report.json")
    before = step - 120
    launch_path = root / f"launch-{step}.json"
    launch = read(launch_path)
    argv = launch["argv"]
    if (trainer.sha_file(launch_path) != receipt["launchSha256"] or
            launch["planSha256"] != trainer.sha_file(root / "trial-plan.json") or
            not 0 < receipt["elapsedSeconds"] <= launch["hardSeconds"] or
            argv[1:4] != ["-B", "-m", "training.torch_distill"] or
            inputs["command"] != [argv[0], *argv[2:]]):
        raise ValueError("Optimizer launch differs from its recorded inputs or deadline")
    if (receipt["exitCode"] != 0 or report["status"] != "completed" or
            report["steps_before_run"] != before or report["completed_steps"] != step or
            inputs["requested_steps_this_run"] != 120 or report["stop_reason"] != "requested_steps" or
            inputs["training_config"] != plan["trainingConfig"] or inputs["base_model"] != plan["baseModel"] or
            inputs["versions"] != plan["versions"] or inputs["files"] != plan["files"]):
        raise ValueError(f"Incomplete or incompatible segment ending at {step}")
    previous = root / "train-120/checkpoints/step-000120"
    expected_resume = {"path": str(previous), "manifest_sha256": trainer.sha_file(
        previous / "checkpoint_manifest.json")} if before else None
    if inputs["resume_checkpoint"] != expected_resume:
        raise ValueError("Broken optimizer/RNG resume chain")
    order = list(range(240))
    random.Random(plan["trainingConfig"]["seed"]).shuffle(order)
    history = report["training_history"]
    if ([(row["step"], row["train_row"]) for row in history] !=
            list(zip(range(before + 1, step + 1), order[before:step])) or
            report["unique_train_rows_seen"] != step or sorted(report["validation_row_indices"]) != list(range(64))):
        raise ValueError("Wrong update sequence, training row or validation coverage")
    verify_distillation_history(history, plan["trainingConfig"]["distillation"])
    for saved in (before + 60, step):
        cp = run / "checkpoints" / f"step-{saved:06d}"
        manifest = trainer.verify_resume(cp, inputs["contract_fingerprint"])
        if (manifest["step"] != saved or manifest["input_manifest_sha256"] != trainer.sha_file(run / trainer.INPUT_MANIFEST) or
                manifest["progress"]["train_row_indices_seen"] != sorted(order[:saved])):
            raise ValueError("Incomplete optimizer checkpoint")
    return {**receipt, "run": run.name, "reportSha256": trainer.sha_file(run / "training_report.json"),
            "inputManifestSha256": trainer.sha_file(run / trainer.INPUT_MANIFEST),
            "candidateManifestSha256": trainer.sha_file(run / trainer.CANDIDATE_MANIFEST)}, report, candidate


def select(reports, candidate):
    first, second = reports
    if first["final_adapter_sha256"] != second["initial_adapter_sha256"]:
        raise ValueError("Restored LoRA tensors differ from the preceding segment")
    for report, start in zip(reports, (0, 120)):
        phases = [(row["step"], row["kind"]) for row in report["validation_history"]]
        if phases != [(start, "starting_model"), (start + 120, "trained_checkpoint")]:
            raise ValueError("Unexpected eligible calibration checkpoints")
    history = first["training_history"] + second["training_history"]
    if (sum(row["input_tokens"] for row in history) != second["input_tokens_seen"] or
            sum(row["target_tokens"] for row in history) != second["target_tokens_seen"]):
        raise ValueError("Training token totals differ from the full training history")
    calibration = {str(row["step"]): row["nll"] for row in reports[1]["validation_history"]}
    if (set(calibration) != {"120", "240"} or
            not math.isclose(reports[0]["validation_history"][-1]["nll"], calibration["120"],
                             rel_tol=1e-6, abs_tol=1e-7)):
        raise ValueError("Calibration at the restored checkpoint differs")
    chosen = min((120, 240), key=lambda step: (calibration[str(step)], step))
    if candidate["selected_checkpoint"]["step"] != chosen:
        raise ValueError("Candidate differs from the precommitted NLL selection")
    return chosen, calibration


def fit(model, root, receipt_path, cache):
    plan = prepare_plan(model, receipt_path, cache)
    root.mkdir(parents=True, exist_ok=False)
    trainer.atomic_json(root / "trial-plan.json", plan)
    plan_sha = trainer.sha_file(root / "trial-plan.json")
    print(json.dumps({"event": "trial_frozen", "planSha256": plan_sha}), flush=True)
    started = time.monotonic()
    runs, reports = [], []
    for step in plan["segments"]:
        remaining = math.floor(plan["fitHardSeconds"] - (time.monotonic() - started))
        if remaining < 120:
            raise TimeoutError("Fit budget exhausted before segment launch")
        cmd = command(model, root, step, remaining - 60, plan)
        launch = {"startedAt": now(), "argv": cmd, "planSha256": plan_sha, "hardSeconds": remaining}
        trainer.atomic_json(root / f"launch-{step}.json", launch)
        tick = time.monotonic()
        with (root / f"train-{step}.log").open("xb") as log:
            process = subprocess.Popen(cmd, cwd=SERVER, stdout=log, stderr=subprocess.STDOUT,
                                       env={**os.environ, "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1",
                                            "TOKENIZERS_PARALLELISM": "false"})
            try:
                code = process.wait(timeout=remaining)
            except (subprocess.TimeoutExpired, KeyboardInterrupt):
                process.kill()
                process.wait()
                raise
            finally:
                receipt = {"startedAt": launch["startedAt"], "endedAt": now(), "exitCode": process.returncode,
                           "elapsedSeconds": time.monotonic() - tick, "launchSha256": trainer.sha_file(root / f"launch-{step}.json")}
                trainer.atomic_json(root / f"exit-{step}.json", receipt)
        if code:
            raise RuntimeError(f"Segment exited {code}; see train-{step}.log")
        evidence, report, candidate = verified_segment(root, model, step, plan, receipt)
        runs.append(evidence)
        reports.append(report)
    chosen, calibration = select(reports, candidate)
    wall = time.monotonic() - started
    if wall > plan["fitHardSeconds"]:
        raise TimeoutError("Selection exceeded the trial fit budget")
    summary = {"format": "nuni-native-kd-selection-v1", "completedAt": now(), "planSha256": plan_sha,
               "selectedStep": chosen, "selectedValidationNll": calibration[str(chosen)],
               "candidateManifestSha256": runs[-1]["candidateManifestSha256"],
               "segments": runs, "fitWallSeconds": wall, "validationNllByStep": calibration,
               "historicalStep60Credited": False, "historicalReplayUpdatesCredited": 0,
               "distillation": plan["trainingConfig"]["distillation"],
               "meanGoldCePerUpdate": sum(row["gold_ce"] for rep in reports for row in rep["training_history"]) / 240,
               "meanTeacherKlPerUpdate": sum(row["teacher_kl"] for rep in reports for row in rep["training_history"]) / 240,
               "heldoutRead": False, "productionActivated": False}
    trainer.atomic_json(root / "selection.json", summary)
    print(json.dumps(summary), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True, help="New trial directory")
    parser.add_argument("--acceptance-freeze", type=Path, required=True, help="Metadata-only freeze receipt")
    parser.add_argument("--teacher-cache", type=Path, required=True, help="Frozen train-only teacher targets")
    options = parser.parse_args()
    fit(options.model.resolve(), options.output.absolute(), options.acceptance_freeze, options.teacher_cache.resolve())
