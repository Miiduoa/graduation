"""Prepare local LoRA candidates and retain evidence for a separate evaluation.

Training completion is not a quality improvement or a production model update.
This loop cannot evaluate an MLX adapter through the unrelated running Ollama
model, and never replaces a deployed or previously selected adapter.
"""

from __future__ import annotations

import json
import logging
import shutil
import time
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from config import (
    TRAINING_DIR,
    SELF_TRAIN_DIR,
    LORA_OUTPUT_DIR,
    SELF_TRAIN_MIN_FEEDBACK,
    SELF_TRAIN_BATCH_SIZE,
)
from training.candidate_artifacts import base_model_identity, describe_candidate, file_sha256

logger = logging.getLogger(__name__)

GROWTH_LOG = SELF_TRAIN_DIR / "growth_log.json"


def _load_growth_log() -> list[dict]:
    if GROWTH_LOG.exists():
        return json.loads(GROWTH_LOG.read_text(encoding="utf-8"))
    return []


def _save_growth_log(log: list[dict]) -> None:
    GROWTH_LOG.parent.mkdir(parents=True, exist_ok=True)
    GROWTH_LOG.write_text(json.dumps(log, ensure_ascii=False, indent=2), encoding="utf-8")


def _finish_cycle(summary: dict, started: float) -> dict:
    summary["elapsed_s"] = round(time.monotonic() - started, 1)
    log = _load_growth_log()
    log.append(summary)
    _save_growth_log(log)
    return summary


def _count_feedback() -> int:
    from self_training.dpo_trainer import load_feedback
    return len(load_feedback())


def _merge_training_data() -> Path:
    """Merge original, self-instruct and preference data without losing traces."""
    merged_path = TRAINING_DIR / "merged_instruct.jsonl"
    all_data: list[dict] = []

    for path in (
        TRAINING_DIR / "campus_instruct.jsonl",
        SELF_TRAIN_DIR / "self_instruct_filtered.jsonl",
    ):
        if path.exists():
            with path.open(encoding="utf-8") as source:
                all_data.extend(json.loads(line) for line in source if line.strip())

    from self_training.dpo_trainer import build_preference_pairs, convert_preferences_to_instruct
    all_data.extend(convert_preferences_to_instruct(build_preference_pairs()))

    seen: set[str] = set()
    deduped: list[dict] = []
    for item in all_data:
        # Empty instruction keys previously collapsed every messages-based
        # trajectory into the first row. Keep all fields, including tool calls.
        key = json.dumps(item, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        if key not in seen:
            seen.add(key)
            deduped.append(item)

    merged_path.parent.mkdir(parents=True, exist_ok=True)
    with merged_path.open("w", encoding="utf-8") as target:
        for item in deduped:
            target.write(json.dumps(item, ensure_ascii=False) + "\n")

    logger.info("Merged training data: %d unique samples -> %s", len(deduped), merged_path)
    return merged_path


def run_growth_cycle(force: bool = False, *, model: str | None = None) -> dict:
    """Train an isolated candidate, leaving quality and activation unverified."""
    started = time.monotonic()
    summary: dict = {
        "format": "nuni-growth-candidate-v1",
        "run_id": uuid4().hex,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "actions": [],
        "model_updated": False,
        "production_activated": False,
        "evaluation_status": "not_started",
    }

    feedback_count = _count_feedback()
    summary["feedback_count"] = feedback_count
    if not force and feedback_count < SELF_TRAIN_MIN_FEEDBACK:
        summary["skipped"] = True
        summary["status"] = "skipped"
        summary["reason"] = f"Only {feedback_count} feedback items (need {SELF_TRAIN_MIN_FEEDBACK})"
        return summary

    try:
        from self_training.self_instruct import run_self_instruct_cycle
        si_path = run_self_instruct_cycle(n_questions=min(SELF_TRAIN_BATCH_SIZE, 50))
        summary["actions"].append({"self_instruct": str(si_path)})
    except Exception as exc:
        logger.warning("Self-instruct failed (%s)", type(exc).__name__)
        summary["actions"].append({"self_instruct_error": type(exc).__name__})

    # Unique output directories prevent consecutive runs in the same minute
    # from overwriting their candidate weights. Copy the merged input so a later
    # merge cannot silently change this run's source identity.
    new_adapter_dir = LORA_OUTPUT_DIR / f"campus_lora_{summary['run_id']}"
    try:
        merged_path = _merge_training_data()
        new_adapter_dir.mkdir(parents=True, exist_ok=False)
        source_path = new_adapter_dir / "source.jsonl"
        shutil.copyfile(merged_path, source_path)
        with source_path.open(encoding="utf-8") as source:
            sample_count = sum(1 for line in source if line.strip())
        if not sample_count:
            raise ValueError("Training source is empty")
        source_sha256 = file_sha256(source_path)
        summary["total_training_samples"] = sample_count
        summary["source_data_sha256"] = source_sha256
        summary["actions"].append({"merge": str(source_path), "samples": sample_count})
    except Exception as exc:
        summary["status"] = "data_failed"
        summary["actions"].append({"merge_error": type(exc).__name__})
        return _finish_cycle(summary, started)

    try:
        from training.finetune import DEFAULT_HF_MODEL, run_finetune
        training_model = model if model is not None else DEFAULT_HF_MODEL
        base_identity = base_model_identity(training_model)
        summary["base_model"] = base_identity
        run_finetune(
            model=training_model,
            data_path=source_path,
            output_dir=new_adapter_dir,
            epochs=2,
            lora_rank=16,
            isolate_data=True,
        )
        summary["actions"].append({"finetune_returned": str(new_adapter_dir)})
    except Exception as exc:
        logger.error("Fine-tuning failed (%s)", type(exc).__name__)
        summary["status"] = "training_failed"
        summary["actions"].append({"finetune_error": type(exc).__name__})
        return _finish_cycle(summary, started)

    try:
        candidate = describe_candidate(
            model=training_model,
            base_identity=base_identity,
            source_path=source_path,
            source_sha256=source_sha256,
            adapter_path=new_adapter_dir,
        )
        manifest_path = new_adapter_dir / "candidate_manifest.json"
        manifest_path.write_text(json.dumps(candidate, ensure_ascii=False, indent=2), encoding="utf-8")
        summary["candidate"] = candidate
        summary["candidate_manifest"] = str(manifest_path)
        summary["status"] = "awaiting_evaluation"
        summary["evaluation_status"] = "awaiting_evaluation"
        summary["evaluation_requirements"] = [
            "Resolve and match the exact base checkpoint fingerprint",
            "Load the candidate adapter for the candidate inference run",
            "Compare baseline and candidate on the same held-out task cases",
            "Verify tool choices, arguments, permissions and task outcomes",
        ]
    except Exception as exc:
        summary["status"] = "artifact_verification_failed"
        summary["actions"].append({"artifact_error": type(exc).__name__})

    # No legacy keyword evaluation, best-adapter replacement or runtime reload.
    return _finish_cycle(summary, started)


def get_growth_stats() -> dict:
    """Report candidate generation; historical heuristic scores are unverified."""
    log = _load_growth_log()
    if not log:
        return {"total_cycles": 0, "message": "尚未建立訓練候選模型"}

    candidates = [entry for entry in log if entry.get("format") == "nuni-growth-candidate-v1"]
    return {
        "total_cycles": len(log),
        # This engine has no activation path. Historical model_updated flags
        # came from evaluating the unchanged Ollama model, so are not evidence.
        "successful_updates": 0,
        "latest_score": None,
        "score_history": [],
        "production_activated": False,
        "awaiting_evaluation": sum(entry.get("status") == "awaiting_evaluation" for entry in candidates),
        "legacy_unverified_cycles": len(log) - len(candidates),
        "total_feedback": log[-1].get("feedback_count", 0),
        "total_training_samples": log[-1].get("total_training_samples", 0),
        "last_cycle": log[-1].get("timestamp"),
    }


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    print(json.dumps(run_growth_cycle(force=True), ensure_ascii=False, indent=2))
