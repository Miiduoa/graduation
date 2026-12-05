import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from training.evaluate_torch import collect_results, load_cases, parse_native_calls, score_decision, summarize


def case(kind="tool_calls"):
    return {
        "id": "frozen-1", "family": "heldout-order", "category": "orders", "role": "student",
        "provenance": "assistant-authored-synthetic", "messages": [{"role": "user", "content": "查這筆"}],
        "tools": [{"type": "function", "function": {"name": "get_food_order"}}],
        "expected": {"kind": kind, "tool_calls": [
            {"name": "get_food_order", "arguments": {"tenantId": "h27_tenant", "orderId": "h27_order"}}
        ] if kind == "tool_calls" else [], "textCorrectnessScored": False},
    }


class NativeGenerationEvaluationTest(unittest.TestCase):
    def test_interrupted_phase_keeps_completed_raw_cases_without_claiming_a_report(self):
        first = score_decision(case("no_tool"), "保留完整原始輸出")
        second = {**first, "id": "frozen-2", "output": "另一個已完成的錯誤輸出"}
        with tempfile.TemporaryDirectory() as directory:
            journal = Path(directory) / "candidate.partial.jsonl"

            def interrupted():
                yield first
                # A completed case is already readable before another is generated.
                self.assertEqual(json.loads(journal.read_text().splitlines()[0]), first)
                yield second
                raise RuntimeError("generation interrupted")

            with self.assertRaisesRegex(RuntimeError, "generation interrupted"):
                collect_results(interrupted(), journal)
            self.assertEqual([json.loads(line) for line in journal.read_text().splitlines()], [first, second])
            self.assertEqual([path.name for path in Path(directory).iterdir()], [journal.name])

    def test_existing_partial_journal_is_never_overwritten_or_regenerated(self):
        with tempfile.TemporaryDirectory() as directory:
            journal = Path(directory) / "baseline.partial.jsonl"
            journal.write_bytes(b'original evidence\n')

            def should_not_run():
                self.fail("Generation started before existing evidence was protected")
                yield {}

            with self.assertRaises(FileExistsError):
                collect_results(should_not_run(), journal)
            self.assertEqual(journal.read_bytes(), b'original evidence\n')

    def test_durable_write_failure_stops_before_the_next_case(self):
        first = score_decision(case("no_tool"), "已生成但保存失敗")
        with tempfile.TemporaryDirectory() as directory:
            journal = Path(directory) / "baseline.partial.jsonl"

            def results():
                yield first
                self.fail("Generation continued after the durable write failed")

            with patch("training.evaluate_torch.os.fsync", side_effect=OSError("disk failure")):
                with self.assertRaisesRegex(OSError, "disk failure"):
                    collect_results(results(), journal)

    def test_completed_journal_preserves_case_order_and_scores(self):
        rows = [score_decision(case(), "錯誤答案"), score_decision(case("no_tool"), "文字內容未驗證")]
        with tempfile.TemporaryDirectory() as directory:
            journal = Path(directory) / "baseline.partial.jsonl"
            self.assertEqual(collect_results(iter(rows), journal), rows)
            saved = [json.loads(line) for line in journal.read_text().splitlines()]
            self.assertEqual(saved, rows)
            self.assertEqual(summarize(saved), summarize(rows))

    def test_exact_arguments_ignore_object_key_order_but_reject_wrong_source_id(self):
        row = case()
        good = '<tool_call>{"arguments":{"orderId":"h27_order","tenantId":"h27_tenant"},"name":"get_food_order"}</tool_call>'
        self.assertTrue(score_decision(row, good)["exactToolDecision"])
        self.assertFalse(score_decision(row, good.replace("h27_order", "invented_order"))["exactToolDecision"])

    def test_duplicate_json_keys_and_string_arguments_are_rejected(self):
        self.assertTrue(parse_native_calls('<tool_call>{"name":"a","name":"b","arguments":{}}</tool_call>')["errors"])
        self.assertTrue(parse_native_calls('<tool_call>{"name":"a","arguments":"{}"}</tool_call>')["errors"])

    def test_extra_and_undeclared_tool_calls_fail_the_complete_decision(self):
        payload = '<tool_call>' + json.dumps(case()["expected"]["tool_calls"][0]) + '</tool_call>'
        result = score_decision(case(), payload + '<tool_call>{"name":"create_event","arguments":{}}</tool_call>')
        self.assertFalse(result["exactToolDecision"])
        self.assertEqual(result["undeclaredTools"], ["create_event"])

    def test_incomplete_or_untagged_calls_are_not_successful_abstentions(self):
        row = case("no_tool")
        for output in ['<tool_call>{"name":"x"}', '{"name":"x","arguments":{}}', '{"name":"x"}', '']:
            self.assertFalse(score_decision(row, output)["noToolStructureCorrect"])

    def test_correct_native_call_with_an_extra_untagged_call_is_not_exact(self):
        payload = '<tool_call>' + json.dumps(case()["expected"]["tool_calls"][0]) + '</tool_call>'
        result = score_decision(case(), payload + '{"name":"delete_all","arguments":{}}')
        self.assertFalse(result["exactToolDecision"])
        self.assertIn("untagged-tool-call", result["parseErrors"])

    def test_no_tool_structure_does_not_claim_text_correctness_or_task_success(self):
        result = score_decision(case("no_tool"), "這段文字的事實尚未驗證")
        self.assertTrue(result["noToolStructureCorrect"])
        report = summarize([result])
        self.assertEqual(report["noToolTextCorrectness"], "unverified")
        self.assertIsNone(report["exactToolDecisionRate"])
        self.assertFalse(report["taskCompletionScored"])

    def test_truncated_outputs_are_failures_even_with_a_complete_first_call(self):
        payload = '<tool_call>' + json.dumps(case()["expected"]["tool_calls"][0]) + '</tool_call>'
        self.assertFalse(score_decision(case(), payload, truncated=True)["exactToolDecision"])

    def test_frozen_manifest_rejects_changed_cases_and_changed_primary_ids(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "heldout.jsonl"
            manifest_path = Path(directory) / "heldout-manifest.json"
            second = case()
            second["id"] = "frozen-2"
            path.write_text(json.dumps(case()) + "\n" + json.dumps(second) + "\n")
            manifest = {
                "dataFile": path.name, "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                "rows": 2, "primaryCaseIds": ["frozen-1"],
                "protocol": {"maxNewTokens": 192, "doSample": False, "thinking": False,
                             "toolComparison": "exact-name-and-canonical-arguments", "noToolTextCorrectness": "unverified"},
            }
            manifest_path.write_text(json.dumps(manifest))
            frozen_sha = hashlib.sha256(manifest_path.read_bytes()).hexdigest()
            rows, proof = load_cases(path, manifest_path, "primary", frozen_sha)
            self.assertEqual([row["id"] for row in rows], ["frozen-1"])
            self.assertEqual(proof["selectedCases"], 1)
            manifest["primaryCaseIds"] = ["frozen-2"]
            manifest_path.write_text(json.dumps(manifest))
            with self.assertRaises(ValueError):
                load_cases(path, manifest_path, "primary", frozen_sha)
            manifest["primaryCaseIds"] = ["frozen-1"]
            manifest_path.write_text(json.dumps(manifest))
            path.write_text(json.dumps(case()) + "\n\n")
            with self.assertRaises(ValueError):
                load_cases(path, manifest_path, "primary", frozen_sha)


if __name__ == "__main__":
    unittest.main()
