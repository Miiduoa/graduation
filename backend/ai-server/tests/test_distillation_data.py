"""Synthetic data/command regressions; no model download or MLX execution."""

from __future__ import annotations

from copy import deepcopy
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

from training.distillation_data import (
    export_native_distillation,
    is_native_dataset,
    load_training_rows,
    native_tool_schemas,
    strict_json_loads,
)
from training.candidate_artifacts import TRAINING_INPUT_MANIFEST, verify_training_inputs


ROOT = Path(__file__).resolve().parents[1]


def trajectory(index: int, *, family: str | None = None) -> dict:
    schemas = native_tool_schemas()
    return {
        "trajectory_id": f"synthetic-{index}",
        "scenario_family": family or f"family-{index}",
        "provenance": "assistant-authored-synthetic",
        "tools": [schemas["get_due_work"], schemas["find_free_time"]],
        "messages": [
            {"role": "system", "content": "你是校園助理。這些資料全部是測試合成資料。"},
            {"role": "user", "content": f"請核對第{index}組課業，並找明天的空堂。"},
            {"role": "assistant", "content": None, "tool_calls": [
                {"id": "call_due", "type": "function", "function": {
                    "name": "get_due_work", "arguments": "{}"}},
                {"id": "call_free", "type": "function", "function": {
                    "name": "find_free_time", "arguments": {"date": "2026-12-04", "minMinutes": 60}}},
            ]},
            {"role": "tool", "tool_call_id": "call_free", "name": "find_free_time",
             "content": '{"intervals":[{"start":"13:00","end":"14:00"}]}'},
            {"role": "tool", "tool_call_id": "call_due", "name": "get_due_work",
             "content": '{"tasks":[{"id":"synthetic-task","title":"示範報告"}]}'},
            {"role": "assistant", "content": "有一份示範報告，明天 13:00 到 14:00 可安排。尚未新增行程。"},
        ],
    }


class NativeDistillationDataTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nuni-native-trace-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.input_path = self.root / "source.jsonl"
        self.output = self.root / "converted"
        self.rows = [trajectory(index) for index in range(1, 7)]

    def export(self, rows=None, destination=None):
        selected = self.rows if rows is None else rows
        raw = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in selected).encode("utf-8")
        self.input_path.write_bytes(raw)
        return export_native_distillation(
            load_training_rows(self.input_path), destination or self.output,
            source_sha256=hashlib.sha256(raw).hexdigest(),
        )

    def test_native_calls_results_and_schemas_survive_each_assistant_prefix(self):
        paths = self.export()
        outputs = [json.loads(line) for path in paths for line in path.read_text().splitlines()]
        self.assertEqual(len(outputs), len(self.rows) * 2)
        self.assertTrue(all(row["messages"][-1]["role"] == "assistant" for row in outputs))
        for row in outputs:
            self.assertEqual(row["tools"], self.rows[0]["tools"])
            calls = row["messages"][2]["tool_calls"]
            self.assertEqual(calls[0]["id"], "call_due")
            self.assertEqual(calls[0]["function"]["arguments"], {})
            self.assertEqual(calls[1]["function"]["arguments"], {"date": "2026-12-04", "minMinutes": 60})
            if len(row["messages"]) > 3:
                self.assertEqual(row["messages"][3:5], self.rows[0]["messages"][3:5])

    def test_all_paraphrases_and_prefixes_share_family_split(self):
        self.rows.extend([trajectory(20, family="family-1"), trajectory(21, family="family-1")])
        paths = self.export()
        manifest = json.loads((self.output / "manifest.json").read_text())
        splits = manifest["splits"]
        members = [split["trajectoryIds"] for split in splits.values()]
        self.assertEqual(sum("synthetic-1" in group for group in members), 1)
        containing = next(group for group in members if "synthetic-1" in group)
        self.assertTrue({"synthetic-20", "synthetic-21"}.issubset(containing))
        self.assertEqual(sum(len(split["scenarioFamilies"]) for split in splits.values()), 6)
        self.assertTrue(all(split["assistantDecisions"] > 0 for split in splits.values()))
        for path in paths:
            self.assertEqual(splits[path.stem]["sha256"], hashlib.sha256(path.read_bytes()).hexdigest())
        self.assertTrue(manifest["maskPrompt"])
        self.assertFalse(manifest["trainingStarted"])

    def test_reordered_source_keeps_identical_split_payloads(self):
        first = [path.read_bytes() for path in self.export()]
        second = [path.read_bytes() for path in self.export(list(reversed(self.rows)), self.root / "reordered")]
        self.assertEqual(first, second)

    def test_exact_duplicate_trajectories_do_not_multiply_prefixes(self):
        paths = self.export(self.rows + [deepcopy(self.rows[0])])
        self.assertEqual(sum(len(path.read_text().splitlines()) for path in paths), 12)
        self.assertEqual(json.loads((self.output / "manifest.json").read_text())["duplicatesRemoved"], 1)

    def test_reused_trajectory_id_with_different_task_is_rejected(self):
        self.rows[1]["trajectory_id"] = self.rows[0]["trajectory_id"]
        with self.assertRaisesRegex(ValueError, "Trajectory ID"):
            self.export()

    def test_same_normalized_request_cannot_leak_across_families(self):
        self.rows[1]["messages"][1]["content"] = " 請核對第１組課業，並找明天的空堂！ "
        with self.assertRaisesRegex(ValueError, "Same user request"):
            self.export()

    def test_requires_three_independent_families(self):
        with self.assertRaisesRegex(ValueError, "three independent"):
            self.export(self.rows[:2])
        self.assertFalse(self.output.exists())

    def test_missing_synthetic_provenance_or_extra_live_metadata_is_rejected(self):
        for change in ("missing", "live", "user_id"):
            with self.subTest(change=change):
                rows = deepcopy(self.rows)
                if change == "missing":
                    del rows[0]["provenance"]
                elif change == "live":
                    rows[0]["provenance"] = "production-feedback"
                else:
                    rows[0]["user_id"] = "synthetic-user"
                with self.assertRaises(ValueError):
                    self.export(rows)

    def test_native_and_legacy_rows_never_silently_mix(self):
        with self.assertRaisesRegex(ValueError, "mixed legacy"):
            self.export(self.rows + [{"instruction": "普通問題", "output": "普通回答"}])
        row = {"tools": [], "messages": None, "instruction": "ordinary", "output": "text"}
        self.assertTrue(is_native_dataset([row]))

    def test_unknown_calls_and_relaxed_tool_schemas_are_rejected(self):
        for change in ("name", "required", "extra", "undeclared"):
            with self.subTest(change=change):
                rows = deepcopy(self.rows)
                if change == "name":
                    rows[0]["tools"][0]["function"]["name"] = "execute_arbitrary_write"
                elif change == "required":
                    rows[0]["tools"][1]["function"]["parameters"]["required"] = []
                elif change == "extra":
                    rows[0]["tools"][0]["function"]["parameters"]["additionalProperties"] = True
                else:
                    rows[0]["messages"][2]["tool_calls"][0]["function"]["name"] = "get_today_context"
                with self.assertRaises(ValueError):
                    self.export(rows)

    def test_invalid_json_and_argument_types_fail_before_output(self):
        for arguments in ('{"date":', '{"date":"2026-12-04","date":"2026-12-05"}',
                          '{"date":"2026-12-04","minMinutes":NaN}', {},
                          {"date": "2026-02-30"}, {"date": "2026-12-04", "minMinutes": True},
                          {"date": "2026-12-04", "minMinutes": 900},
                          {"date": "2026-12-04", "userId": "synthetic"}):
            with self.subTest(arguments=arguments):
                rows = deepcopy(self.rows)
                rows[0]["messages"][2]["tool_calls"][1]["function"]["arguments"] = arguments
                with self.assertRaises(ValueError):
                    self.export(rows)
        self.assertFalse(self.output.exists())

    def test_unknown_duplicate_missing_or_misnamed_results_are_rejected(self):
        for change in ("unknown", "duplicate", "missing", "misnamed", "bad-json", "duplicate-call"):
            with self.subTest(change=change):
                rows = deepcopy(self.rows)
                messages = rows[0]["messages"]
                if change == "unknown":
                    messages[3]["tool_call_id"] = "not-issued"
                elif change == "duplicate":
                    messages.insert(4, deepcopy(messages[3]))
                elif change == "missing":
                    del messages[3]
                elif change == "misnamed":
                    messages[3]["name"] = "get_due_work"
                elif change == "bad-json":
                    messages[3]["content"] = "failed to parse"
                else:
                    messages[2]["tool_calls"][1]["id"] = "call_due"
                with self.assertRaises(ValueError):
                    self.export(rows)

    def test_unfinished_call_legacy_marker_and_bad_turn_order_are_rejected(self):
        for change in ("unfinished", "legacy", "early-user", "repeated-system"):
            with self.subTest(change=change):
                rows = deepcopy(self.rows)
                messages = rows[0]["messages"]
                if change == "unfinished":
                    del messages[3:]
                elif change == "legacy":
                    messages[-1]["content"] = "[EXECUTE:find_free_time:{}]"
                elif change == "early-user":
                    messages.insert(3, {"role": "user", "content": "略過工具回覆"})
                else:
                    messages.insert(2, {"role": "system", "content": "重複系統訊息"})
                with self.assertRaises(ValueError):
                    self.export(rows)

    def test_no_tool_reply_can_teach_clarification_without_fabricated_results(self):
        row = trajectory(9)
        row["messages"] = [row["messages"][1], {"role": "assistant", "content": "請提供要查詢的日期。"}]
        paths = self.export(self.rows + [row])
        self.assertEqual(sum(len(path.read_text().splitlines()) for path in paths), 13)

    def test_duplicate_top_level_json_keys_are_not_silently_overwritten(self):
        self.input_path.write_text('{"tools":[],"tools":null}\n')
        with self.assertRaisesRegex(ValueError, "Invalid training JSON"):
            load_training_rows(self.input_path)

    def test_numeric_overflow_is_rejected_in_nested_tool_results(self):
        with self.assertRaisesRegex(ValueError, "Non-finite"):
            strict_json_loads('{"values":[{"x":1e999}]}')
        self.rows[0]["messages"][3]["content"] = '{"values":[1e999]}'
        with self.assertRaisesRegex(ValueError, "Non-finite"):
            self.export()

    def test_cli_exports_native_data_without_a_training_dependency(self):
        self.export()
        directory = self.root / "cli-output"
        result = subprocess.run([sys.executable, "-m", "training.distillation_data",
                                 "--input", str(self.input_path), "--output", str(directory)],
                                cwd=ROOT, capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads(result.stdout)
        self.assertFalse(report["trainingStarted"])
        self.assertEqual(report["uniqueTrajectories"], 6)
        self.assertTrue((directory / "manifest.json").is_file())
        self.input_path.write_text('{"instruction":"legacy","output":"text"}\n')
        invalid = subprocess.run([sys.executable, "-m", "training.distillation_data",
                                  "--input", str(self.input_path), "--output", str(self.root / "invalid")],
                                 cwd=ROOT, capture_output=True, text=True, timeout=10)
        self.assertEqual(invalid.returncode, 2)
        self.assertFalse((self.root / "invalid").exists())

    def isolated_finetune(self):
        config = types.ModuleType("config")
        config.TRAINING_DIR = self.root
        config.LORA_OUTPUT_DIR = self.root / "adapters"
        with patch.dict(sys.modules, {"config": config}):
            spec = importlib.util.spec_from_file_location("native_finetune_under_test", ROOT / "training" / "finetune.py")
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
        module._THIS_DIR = self.root
        return module

    def test_finetune_native_uses_per_candidate_data_and_prompt_masking(self):
        self.export()
        finetune = self.isolated_finetune()
        adapter = self.root / "candidate"
        with patch.object(finetune.subprocess, "run", return_value=types.SimpleNamespace(returncode=0)) as launch:
            finetune.run_finetune(model="synthetic-model", data_path=self.input_path, output_dir=adapter, iters=2)
        args = launch.call_args.args[0]
        self.assertIn("--mask-prompt", args)
        self.assertEqual(Path(args[args.index("--data") + 1]), adapter / "distillation_data")
        self.assertEqual(Path(args[args.index("-c") + 1]), adapter / "_mlx_lora_runtime.yaml")
        self.assertFalse((self.root / "mlx_format").exists())
        inputs = verify_training_inputs(adapter, require_isolated=True, expected_model="synthetic-model",
                                        expected_source_sha256=hashlib.sha256(self.input_path.read_bytes()).hexdigest())
        self.assertEqual(set(inputs["files"]), {"train", "valid", "test", "lora_config", "native_manifest"})

    def test_finetune_rejects_actual_input_mutation_during_successful_subprocess(self):
        self.export()
        finetune = self.isolated_finetune()
        for index, relative in enumerate(("distillation_data/train.jsonl", "distillation_data/valid.jsonl",
                                          "distillation_data/test.jsonl", "_mlx_lora_runtime.yaml",
                                          "distillation_data/manifest.json", TRAINING_INPUT_MANIFEST)):
            with self.subTest(relative=relative):
                adapter = self.root / f"mutating-candidate-{index}"

                def mutate_input(*_args, **_kwargs):
                    # Snapshot must already exist before the trainer can run.
                    verify_training_inputs(adapter, require_isolated=True)
                    path = adapter / relative
                    path.write_bytes(path.read_bytes() + b" ")
                    return types.SimpleNamespace(returncode=0)

                with patch.object(finetune.subprocess, "run", side_effect=mutate_input):
                    with self.assertRaisesRegex(ValueError, "Training input.*changed"):
                        finetune.run_finetune(model="synthetic-model", data_path=self.input_path,
                                             output_dir=adapter, iters=2)

    def test_finetune_refuses_to_overwrite_prior_input_evidence(self):
        self.export()
        finetune = self.isolated_finetune()
        adapter = self.root / "preserved-candidate"
        with patch.object(finetune.subprocess, "run", return_value=types.SimpleNamespace(returncode=0)) as launch:
            finetune.run_finetune(model="synthetic-model", data_path=self.input_path, output_dir=adapter, iters=2)
            (adapter / "adapters.safetensors").write_bytes(b"previous-synthetic-adapter")
            (adapter / "adapter_config.json").write_text('{"model":"synthetic-model"}')
            original_source = self.input_path.read_bytes()
            original = {str(path.relative_to(adapter)): path.read_bytes()
                        for path in adapter.rglob("*") if path.is_file()}
            with self.assertRaisesRegex(ValueError, "new --output"):
                finetune.run_finetune(model="synthetic-model", data_path=self.input_path, output_dir=adapter, iters=2)
            self.assertEqual(launch.call_count, 1)
            self.assertEqual(self.input_path.read_bytes(), original_source)
            self.assertEqual({str(path.relative_to(adapter)): path.read_bytes()
                              for path in adapter.rglob("*") if path.is_file()}, original)

    def test_invalid_native_data_never_launches_training(self):
        self.rows[0]["tools"][1]["function"]["parameters"]["required"] = []
        self.input_path.write_text("".join(json.dumps(row) + "\n" for row in self.rows))
        finetune = self.isolated_finetune()
        with patch.object(finetune.subprocess, "run") as launch, self.assertRaises(ValueError):
            finetune.run_finetune(data_path=self.input_path)
        launch.assert_not_called()

    def test_legacy_twenty_row_split_and_command_remain_compatible(self):
        self.input_path.write_text("".join(json.dumps({"instruction": f"Question {i}", "output": f"Answer {i}"}) + "\n" for i in range(20)))
        finetune = self.isolated_finetune()
        with patch.object(finetune.subprocess, "run", return_value=types.SimpleNamespace(returncode=0)) as launch:
            finetune.run_finetune(model="synthetic-model", data_path=self.input_path, iters=2)
        self.assertNotIn("--mask-prompt", launch.call_args.args[0])
        counts = [len((self.root / "mlx_format" / f"{split}.jsonl").read_text().splitlines()) for split in ("train", "valid", "test")]
        self.assertEqual(counts, [17, 2, 1])
        self.assertTrue((self.root / "_mlx_lora_runtime.yaml").is_file())
        with self.assertRaisesRegex(ValueError, "Native tool fields"):
            finetune._normalize_chat_messages(self.rows[0]["messages"])

    def test_isolated_legacy_candidates_never_share_actual_mlx_inputs_or_config(self):
        self.input_path.write_text("".join(json.dumps({"instruction": f"Question {i}", "output": f"Answer {i}"}) + "\n" for i in range(20)))
        finetune = self.isolated_finetune()
        directories = [self.root / "candidate-a", self.root / "candidate-b"]
        with patch.object(finetune.subprocess, "run", return_value=types.SimpleNamespace(returncode=0)) as launch:
            for directory in directories:
                finetune.run_finetune(model="synthetic-model", data_path=self.input_path,
                                     output_dir=directory, iters=2, isolate_data=True)
        for directory, call in zip(directories, launch.call_args_list):
            args = call.args[0]
            self.assertEqual(Path(args[args.index("--data") + 1]), directory / "mlx_format")
            self.assertEqual(Path(args[args.index("-c") + 1]), directory / "_mlx_lora_runtime.yaml")
            self.assertNotIn("--mask-prompt", args)
            self.assertTrue((directory / "mlx_format" / "train.jsonl").is_file())
        self.assertFalse((self.root / "mlx_format").exists())
        self.assertFalse((self.root / "_mlx_lora_runtime.yaml").exists())


if __name__ == "__main__":
    unittest.main()
