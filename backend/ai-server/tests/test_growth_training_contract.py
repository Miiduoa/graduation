"""Offline regressions for candidate identity and truthful training status.

The trainer/provider are test doubles. These tests prove bookkeeping and model
selection boundaries, not MLX execution or learned model quality.
"""

from __future__ import annotations

import importlib.util
import hashlib
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from training.candidate_artifacts import (
    TRAINING_INPUT_MANIFEST,
    base_model_identity,
    file_sha256,
    verify_candidate_artifact,
    verify_training_inputs,
    write_training_input_manifest,
)


ROOT = Path(__file__).resolve().parents[1]


def load_isolated_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class GrowthTrainingContractTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nuni-growth-contract-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.training = self.root / "training"
        self.self_training = self.root / "self_training"
        self.adapters = self.root / "adapters"
        self.base = self.root / "base"
        for path in (self.training, self.self_training, self.adapters, self.base):
            path.mkdir()
        (self.base / "config.json").write_text('{"model_type":"llama"}')
        (self.base / "model.safetensors").write_bytes(b"synthetic-base-file")
        (self.base / "tokenizer_config.json").write_text('{"chat_template":"template-a"}')
        self.rows = [{"instruction": "查詢今天課表", "output": "先讀取課表"}]
        self.write_rows(self.training / "campus_instruct.jsonl", self.rows)

        config = types.ModuleType("config")
        config.TRAINING_DIR = self.training
        config.SELF_TRAIN_DIR = self.self_training
        config.LORA_OUTPUT_DIR = self.adapters
        config.SELF_TRAIN_MIN_FEEDBACK = 50
        config.SELF_TRAIN_BATCH_SIZE = 200
        config.MODEL_NAME = "running-ollama-model"
        config.OLLAMA_BASE_URL = "http://127.0.0.1:11434"

        self.feedback = types.ModuleType("self_training.dpo_trainer")
        self.feedback.load_feedback = Mock(return_value=[{}] * 50)
        self.feedback.build_preference_pairs = Mock(return_value=[])
        self.feedback.convert_preferences_to_instruct = Mock(return_value=[])
        self.synthetic = types.ModuleType("self_training.self_instruct")
        self.synthetic.run_self_instruct_cycle = Mock(
            return_value=self.self_training / "self_instruct_filtered.jsonl"
        )
        self.trainer = types.ModuleType("training.finetune")
        self.trainer.DEFAULT_HF_MODEL = str(self.base)
        self.trainer.run_finetune = Mock(side_effect=self.produce_adapter)
        self.legacy = types.ModuleType("training.eval")
        self.legacy.evaluate_model = Mock(side_effect=AssertionError("Must not score the running base"))
        self.enterContext(patch.dict(sys.modules, {
            "config": config,
            "self_training.dpo_trainer": self.feedback,
            "self_training.self_instruct": self.synthetic,
            "training.finetune": self.trainer,
            "training.eval": self.legacy,
        }))
        self.growth = load_isolated_module(
            "growth_contract_under_test", ROOT / "self_training" / "growth_engine.py"
        )

    @staticmethod
    def write_rows(path, rows):
        path.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows))

    @staticmethod
    def produce_adapter(**kwargs):
        output = kwargs["output_dir"]
        data = output / "mlx_format"
        data.mkdir()
        for split in ("train", "valid", "test"):
            (data / f"{split}.jsonl").write_text('{"messages":[]}\n')
        config = output / "_mlx_lora_runtime.yaml"
        config.write_text("lora_parameters:\n  rank: 16\n")
        write_training_input_manifest(
            adapter_path=output, model=kwargs["model"], source_sha256=file_sha256(kwargs["data_path"]),
            data_directory=data, lora_config=config, isolated=True, native=False,
            command=[sys.executable, "-m", "mlx_lm", "lora", "--train", "--model", kwargs["model"],
                     "--data", str(data), "--adapter-path", str(output), "-c", str(config)],
        )
        (output / "adapter_config.json").write_text(json.dumps({"model": kwargs["model"]}))
        (output / "adapters.safetensors").write_bytes(b"synthetic-candidate-file")
        return output

    def test_training_success_requires_candidate_evaluation_and_never_replaces_best(self):
        best = self.adapters / "campus_lora_best"
        best.mkdir()
        marker = best / "adapters.safetensors"
        marker.write_bytes(b"previous-selection")
        summary = self.growth.run_growth_cycle()
        self.assertEqual(summary["status"], "awaiting_evaluation")
        self.assertEqual(summary["evaluation_status"], "awaiting_evaluation")
        self.assertFalse(summary["model_updated"])
        self.assertFalse(summary["production_activated"])
        self.assertNotIn("pre_train_score", summary)
        self.assertNotIn("post_train_score", summary)
        self.legacy.evaluate_model.assert_not_called()
        self.assertTrue(self.trainer.run_finetune.call_args.kwargs["isolate_data"])
        self.assertEqual(marker.read_bytes(), b"previous-selection")
        verify_candidate_artifact(summary["candidate"])
        self.assertEqual(json.loads(Path(summary["candidate_manifest"]).read_text()), summary["candidate"])
        self.assertEqual(self.growth._load_growth_log(), [summary])

    def test_baseline_and_tokenizer_identity_are_bound_to_candidate(self):
        summary = self.growth.run_growth_cycle()
        self.assertEqual(summary["candidate"]["base_model"], base_model_identity(str(self.base)))
        (self.base / "tokenizer_config.json").write_text('{"chat_template":"template-b"}')
        with self.assertRaisesRegex(ValueError, "Base checkpoint changed"):
            verify_candidate_artifact(summary["candidate"])

    def test_changed_candidate_weights_invalidate_existing_evaluation_identity(self):
        summary = self.growth.run_growth_cycle()
        (Path(summary["candidate"]["adapter_path"]) / "adapters.safetensors").write_bytes(b"other-weights")
        with self.assertRaisesRegex(ValueError, "fingerprint"):
            verify_candidate_artifact(summary["candidate"])

    def test_modified_manifest_cannot_reuse_an_older_artifact_fingerprint(self):
        summary = self.growth.run_growth_cycle()
        summary["candidate"]["adapter_files"]["adapters.safetensors"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "manifest fingerprint"):
            verify_candidate_artifact(summary["candidate"])

    def test_changed_source_invalidates_existing_candidate_identity(self):
        summary = self.growth.run_growth_cycle()
        Path(summary["candidate"]["source_path"]).write_text('{"instruction":"different task"}\n')
        with self.assertRaisesRegex(ValueError, "source changed"):
            verify_candidate_artifact(summary["candidate"])

    def test_changed_actual_split_yaml_or_input_manifest_invalidates_candidate(self):
        for relative in ("mlx_format/train.jsonl", "mlx_format/valid.jsonl", "mlx_format/test.jsonl",
                         "_mlx_lora_runtime.yaml", TRAINING_INPUT_MANIFEST):
            with self.subTest(relative=relative):
                summary = self.growth.run_growth_cycle()
                path = Path(summary["candidate"]["adapter_path"]) / relative
                path.write_bytes(path.read_bytes() + b" ")
                with self.assertRaises(ValueError):
                    verify_candidate_artifact(summary["candidate"])

    def test_missing_input_evidence_is_not_a_verified_candidate(self):
        def missing_inputs(**kwargs):
            self.produce_adapter(**kwargs)
            (kwargs["output_dir"] / TRAINING_INPUT_MANIFEST).unlink()
        self.trainer.run_finetune.side_effect = missing_inputs
        summary = self.growth.run_growth_cycle()
        self.assertEqual(summary["status"], "artifact_verification_failed")
        self.assertNotIn("candidate", summary)

    def test_input_manifest_requires_complete_contained_files_even_if_metadata_is_rehashed(self):
        for change in ("missing-train", "escape", "wrong-source"):
            with self.subTest(change=change):
                summary = self.growth.run_growth_cycle()
                adapter = Path(summary["candidate"]["adapter_path"])
                path = adapter / TRAINING_INPUT_MANIFEST
                manifest = json.loads(path.read_text())
                if change == "missing-train":
                    del manifest["files"]["train"]
                elif change == "escape":
                    manifest["files"]["train"]["path"] = "../source.jsonl"
                else:
                    manifest["source_data_sha256"] = "0" * 64
                identity = {key: value for key, value in manifest.items() if key != "fingerprint"}
                manifest["fingerprint"] = hashlib.sha256(json.dumps(
                    identity, ensure_ascii=False, sort_keys=True, separators=(",", ":"),
                ).encode("utf-8")).hexdigest()
                path.write_text(json.dumps(manifest))
                with self.assertRaises(ValueError):
                    verify_training_inputs(adapter, require_isolated=True,
                                           expected_source_sha256=summary["candidate"]["source_data_sha256"])

    def test_wrong_base_in_adapter_config_is_not_a_training_success(self):
        def wrong_base(**kwargs):
            self.produce_adapter(**kwargs)
            (kwargs["output_dir"] / "adapter_config.json").write_text('{"model":"other/base"}')
        self.trainer.run_finetune.side_effect = wrong_base
        summary = self.growth.run_growth_cycle()
        self.assertEqual(summary["status"], "artifact_verification_failed")
        self.assertNotIn("candidate", summary)
        self.assertFalse(summary["model_updated"])
        self.assertEqual(self.growth._load_growth_log()[-1]["status"], "artifact_verification_failed")

    def test_missing_empty_or_linked_adapter_is_not_a_verified_candidate(self):
        for mode in ("missing", "empty", "linked"):
            with self.subTest(mode=mode):
                def invalid_adapter(**kwargs):
                    self.produce_adapter(**kwargs)
                    weights = kwargs["output_dir"] / "adapters.safetensors"
                    if mode == "empty":
                        weights.write_bytes(b"")
                    else:
                        weights.unlink()
                        if mode == "linked":
                            weights.symlink_to(self.base / "model.safetensors")
                self.trainer.run_finetune.side_effect = invalid_adapter
                summary = self.growth.run_growth_cycle()
                self.assertEqual(summary["status"], "artifact_verification_failed")
                self.assertNotIn("candidate", summary)

    def test_training_failure_is_recorded_without_activation_or_candidate(self):
        self.trainer.run_finetune.side_effect = RuntimeError("synthetic provider error")
        summary = self.growth.run_growth_cycle()
        self.assertEqual(summary["status"], "training_failed")
        self.assertNotIn("candidate", summary)
        self.assertFalse(summary["production_activated"])
        self.assertEqual(self.growth._load_growth_log()[-1], summary)

    def test_mutated_training_source_or_base_during_training_fails_closed(self):
        for kind in ("source", "base"):
            with self.subTest(kind=kind):
                def mutating_trainer(**kwargs):
                    self.produce_adapter(**kwargs)
                    path = kwargs["data_path"] if kind == "source" else self.base / "model.safetensors"
                    path.write_bytes(path.read_bytes() + b"changed")
                self.trainer.run_finetune.side_effect = mutating_trainer
                summary = self.growth.run_growth_cycle()
                self.assertEqual(summary["status"], "artifact_verification_failed")

    def test_remote_model_name_is_not_reported_as_a_checkpoint_fingerprint(self):
        summary = self.growth.run_growth_cycle(model="synthetic-org/unresolved-model")
        self.assertEqual(summary["status"], "awaiting_evaluation")
        self.assertEqual(summary["base_model"]["status"], "unresolved_revision")
        self.assertIsNone(summary["base_model"]["fingerprint"])
        self.assertFalse(summary["model_updated"])

    def test_consecutive_runs_keep_distinct_artifacts_and_input_snapshots(self):
        first = self.growth.run_growth_cycle()
        second = self.growth.run_growth_cycle()
        self.assertNotEqual(first["candidate_manifest"], second["candidate_manifest"])
        self.write_rows(self.training / "merged_instruct.jsonl", [{"instruction": "later input"}])
        verify_candidate_artifact(first["candidate"])
        verify_candidate_artifact(second["candidate"])

    def test_empty_source_does_not_launch_training(self):
        self.write_rows(self.training / "campus_instruct.jsonl", [])
        self.assertEqual(self.growth.run_growth_cycle()["status"], "data_failed")
        self.trainer.run_finetune.assert_not_called()

    def test_insufficient_feedback_does_not_launch_generation_or_training(self):
        self.feedback.load_feedback.return_value = [{}]
        summary = self.growth.run_growth_cycle()
        self.assertEqual(summary["status"], "skipped")
        self.synthetic.run_self_instruct_cycle.assert_not_called()
        self.trainer.run_finetune.assert_not_called()

    def test_merge_preserves_all_tool_traces_and_long_questions(self):
        first = {"messages": [{"role": "assistant", "tool_calls": [{"id": "a", "function": {"name": "queryCourses"}}]}]}
        second = {"messages": [{"role": "assistant", "tool_calls": [{"id": "b", "function": {"name": "queryEvents"}}]}]}
        long_prefix = "查詢這些校園資訊" * 20
        rows = [first, second,
                {"instruction": long_prefix + "課表", "output": "課表"},
                {"instruction": long_prefix + "活動", "output": "活動"}]
        self.write_rows(self.training / "campus_instruct.jsonl", rows + [first])
        self.write_rows(self.self_training / "self_instruct_filtered.jsonl", [second])
        actual = [json.loads(line) for line in self.growth._merge_training_data().read_text().splitlines()]
        self.assertEqual(actual, rows)

    def test_legacy_heuristic_scores_and_updated_flags_are_not_verified_statistics(self):
        self.growth._save_growth_log([{"model_updated": True, "post_train_score": 0.99}])
        self.growth.run_growth_cycle()
        stats = self.growth.get_growth_stats()
        self.assertEqual(stats["successful_updates"], 0)
        self.assertIsNone(stats["latest_score"])
        self.assertEqual(stats["score_history"], [])
        self.assertEqual(stats["awaiting_evaluation"], 1)
        self.assertEqual(stats["legacy_unverified_cycles"], 1)

    def test_legacy_evaluator_does_not_score_provider_error_text(self):
        legacy = load_isolated_module("legacy_eval_contract_under_test", ROOT / "training" / "eval.py")
        with patch.object(legacy.httpx, "post", side_effect=RuntimeError("餐廳 菜單 推薦 建議 " * 6)):
            report = legacy.evaluate_model()
        self.assertEqual(report["avg_score"], 0)
        self.assertFalse(report["candidate_evaluated"])
        self.assertFalse(report["eligible_for_promotion"])
        self.assertEqual(report["evaluation_kind"], "legacy_text_heuristic")
        self.assertTrue(all(item["answer_preview"] == "" for item in report["results"]))


if __name__ == "__main__":
    unittest.main()
