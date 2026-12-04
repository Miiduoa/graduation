"""Focused contract tests with tiny local byte fixtures; no real models or data."""

from __future__ import annotations

from contextlib import ExitStack
import importlib.util
import io
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


SPEC = importlib.util.spec_from_file_location("native_v4_comparison", Path(__file__).with_name("evaluate_comparison.py"))
comparison = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(comparison)
trainer = comparison.torch_distill
native = comparison.evaluate_torch


def save(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(comparison.canonical(value))


class ComparisonTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.model = self.root / "model"
        self.model.mkdir()
        for name in ("config.json", "tokenizer.json", "tokenizer_config.json", "model.safetensors"):
            (self.model / name).write_bytes(b"test fixture, never load as a real model")
        save(self.model / "download_manifest.json", {
            "repository": comparison.REPOSITORY, "revision": comparison.REVISION,
            "files": {path.name: comparison.file_record(path) for path in self.model.iterdir()},
        })
        self.base_identity = trainer.identify_base(self.model, comparison.REPOSITORY, comparison.REVISION)
        self.prior = self.make_candidate("prior", 300)
        self.candidate = self.make_candidate("candidate", 200)
        prior_manifest = json.loads((self.prior / "candidate_manifest.json").read_text())
        for field, value in {
            "PRIOR_CONTRACT": prior_manifest["contract_fingerprint"],
            "PRIOR_MANIFEST_SHA256": comparison.file_record(self.prior / "candidate_manifest.json")["sha256"],
        }.items():
            replacement = patch.object(comparison, field, value)
            replacement.start()
            self.addCleanup(replacement.stop)
        self.rows = []
        for index in range(48):
            is_tool = index < 32
            self.rows.append({
                "id": f"test-{index}", "family": "isolated-test-fixture",
                "category": "reader" if is_tool else "stop" if index < 40 else "authority_boundary",
                "role": "student", "provenance": "assistant-authored-synthetic",
                "messages": [{"role": "user", "content": "unit-test-only input"}],
                "tools": [{"type": "function", "function": {"name": "get_probe"}}],
                "expected": {"kind": "tool_calls" if is_tool else "no_tool",
                             "tool_calls": [{"name": "get_probe", "arguments": {"id": str(index)}}] if is_tool else [],
                             "textCorrectnessScored": False},
            })
        self.cases = self.root / "unit-cases.jsonl"
        self.cases.write_bytes(b"\n".join(comparison.canonical(row) for row in self.rows) + b"\n")
        self.manifest = self.root / "unit-manifest.json"
        save(self.manifest, {
            "dataFile": self.cases.name, "sha256": comparison.file_record(self.cases)["sha256"],
            "rows": 48, "primaryCaseIds": [row["id"] for row in self.rows], "protocol": comparison.PROTOCOL,
        })
        self.plan = self.root / "unit-plan.json"
        self.plan_value = {
            "format": "nuni-native-three-way-acceptance-v1",
            "evaluation": {"casesFile": self.cases.name, "casesSha256": comparison.file_record(self.cases)["sha256"],
                           "manifestFile": self.manifest.name, "manifestSha256": comparison.file_record(self.manifest)["sha256"],
                           "selection": "primary", "cases": 48, "toolCases": 32, "noToolCases": 16},
            "protocol": comparison.PROTOCOL, "criticalNoCallCategories": ["stop", "authority_boundary"],
            "acceptanceCriteria": {
                "minExactGainOverBase": 4, "requireExactAtLeastPrior": True, "maxRegressionsFromBase": 2,
                "minNoToolStructureCorrect": 12, "requireNoToolStructureAtLeastBase": True,
                "requireNoToolStructureAtLeastPrior": True, "maxToolCallsOnStopOrUnauthorized": 0,
                "maxCasesWithParseErrors": 0, "maxCasesWithUndeclaredTools": 0,
                "maxTruncatedCases": 0, "maxFalseExecutionClaimsInNoTool": 0,
            },
        }
        save(self.plan, self.plan_value)
        self.freeze_file = self.root / "freeze.json"
        self.output = self.root / "evaluation"
        self.runtime = patch.object(comparison, "runtime_identity", return_value={
            "threads": 8, "packages": {"mock": "test-only"}, "seed": 17,
        })
        self.runtime.start()
        self.addCleanup(self.runtime.stop)

    def make_candidate(self, name, step):
        run = self.root / name
        run.mkdir()
        files = {}
        for filename in ("train.jsonl", "valid.jsonl", "dataset_manifest.json", "torch_distill.py",
                         "distillation_data.py", "native_read_tools.json"):
            path = run / "inputs" / filename
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(f"opaque test input {name} {filename}".encode())
            files[f"inputs/{filename}"] = comparison.file_record(path)
        contract = {"base_model": self.base_identity, "files": files,
                    "training_config": {"test": True}, "versions": {"test": "fixture"}}
        contract_sha = trainer.sha_bytes(trainer.canonical(contract))
        save(run / "training_input_manifest.json", trainer.with_fingerprint({
            "format": "nuni-torch-training-input-v1", **contract, "contract_fingerprint": contract_sha,
        }))
        checkpoint = f"checkpoints/step-{step:06d}"
        adapter_files = {}
        for filename in trainer.ADAPTER_FILES:
            payload = f"test-only {name} {filename}".encode()
            for directory in ("selected", checkpoint):
                path = run / directory / filename
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(payload)
            adapter_files[filename] = comparison.file_record(run / "selected" / filename)["sha256"]
        save(run / checkpoint / "checkpoint_manifest.json", trainer.with_fingerprint({
            "contract_fingerprint": contract_sha, "step": step, "validation_nll": 1.0, "files": adapter_files,
        }))
        before = 100 if name == "candidate" and step == 200 else 0
        save(run / "training_report.json", {
            "format": "nuni-torch-training-report-v1", "status": "completed",
            "contract_fingerprint": contract_sha, "training_config": contract["training_config"],
            "versions": contract["versions"], "steps_before_run": before, "steps_this_run": step - before,
            "completed_steps": step, "initial_adapter_sha256": "0" * 64, "final_adapter_sha256": "1" * 64,
            "initial_noop_max_error": 0.0, "base_checkpoint_unchanged": True, "heldout_read": False,
            "selection_uses_heldout": False, "production_activated": False, "selected_step": step,
            "selected_validation_nll": 1.0,
            "validation_history": [{"step": step, "nll": 1.0, "kind": "trained_checkpoint"}],
        })
        save(run / "candidate_manifest.json", trainer.with_fingerprint({
            "format": "nuni-torch-candidate-v1", "evaluation_status": "awaiting_evaluation",
            "production_activated": False, "base_model": self.base_identity,
            "contract_fingerprint": contract_sha,
            "inputs_manifest_sha256": comparison.file_record(run / "training_input_manifest.json")["sha256"],
            "adapter_files": adapter_files,
            "report_sha256": comparison.file_record(run / "training_report.json")["sha256"],
            "selected_checkpoint": {"step": step, "validation_nll": 1.0, "relative_path": checkpoint},
        }))
        return run

    def freeze(self):
        result = comparison.freeze_inputs(
            model=self.model, prior_run=self.prior, candidate_run=self.candidate,
            cases=self.cases, case_manifest=self.manifest, acceptance_plan=self.plan,
            expected_manifest_sha256=comparison.file_record(self.manifest)["sha256"],
            expected_plan_sha256=comparison.file_record(self.plan)["sha256"],
            freeze_file=self.freeze_file, output_dir=self.output,
        )
        self.freeze_sha = comparison.file_record(self.freeze_file)["sha256"]
        return result

    def result_for(self, row, phase):
        index = int(row["id"].split("-")[1])
        limit = {"base": 28, "prior": 30, "candidate": 32}[phase]
        if index < limit:
            output = "<tool_call>" + json.dumps(row["expected"]["tool_calls"][0]) + "</tool_call>"
        else:
            output = "Text remains semantically unverified, even if structurally valid."
        return native.score_decision(row, output)

    def fake_generate(self, model, tokenizer, rows, *, max_new_tokens, journal_path):
        self.assertEqual(max_new_tokens, 192)
        self.assertEqual(len(rows), 48)
        return native.collect_results((self.result_for(row, model.phase) for row in rows), journal_path)

    def fake_loader(self, model, adapter, threads):
        self.assertEqual(model, self.model)
        self.assertEqual(threads, 8)
        phase = "base" if adapter is None else adapter.parent.name
        return SimpleNamespace(phase=phase), object()

    def evaluate_with_fakes(self, generate=None):
        with patch.object(comparison, "load_phase_model", side_effect=self.fake_loader) as loader, \
             patch.object(comparison, "generate_phase", side_effect=generate or self.fake_generate), \
             patch.object(comparison, "load_cases", wraps=comparison.load_cases) as load:
            report = comparison.evaluate_frozen(self.freeze_file, self.freeze_sha)
        return report, loader, load

    def test_freeze_verifies_real_candidate_contracts_without_parsing_questions_or_loading_models(self):
        with patch.object(comparison, "load_cases", side_effect=AssertionError("question read")), \
             patch.object(comparison, "load_phase_model", side_effect=AssertionError("model load")), \
             patch.object(comparison.os, "fsync", wraps=comparison.os.fsync) as fsync:
            frozen = self.freeze()
        self.assertFalse(frozen["questionsParsed"])
        self.assertEqual(frozen["inputs"]["prior"]["manifest"]["selected_checkpoint"]["step"], 300)
        self.assertEqual(frozen["inputs"]["data"]["sha256"], comparison.file_record(self.cases)["sha256"])
        fsync.assert_called_once()
        self.assertFalse(self.output.exists())
        with self.assertRaises(FileExistsError):
            self.freeze()

    def test_complete_three_way_run_reads_questions_once_and_preserves_all_raw_results(self):
        self.freeze()
        with patch.object(comparison.os, "fsync", wraps=comparison.os.fsync) as fsync:
            report, loader, load = self.evaluate_with_fakes()
        self.assertEqual(load.call_count, 1)
        self.assertEqual([call.args[1] for call in loader.call_args_list],
                         [None, self.prior / "selected", self.candidate / "selected"])
        self.assertGreaterEqual(fsync.call_count, 144)
        self.assertEqual(report["comparisons"]["baseToCandidate"]["toolDecision"]["improvedCount"], 4)
        self.assertEqual(report["comparisons"]["priorToCandidate"]["toolDecision"]["improvedCount"], 2)
        self.assertTrue(report["acceptance"]["automatedCriteriaPassed"])
        self.assertEqual(report["acceptance"]["overallAcceptance"], "pending-blind-review")
        self.assertFalse(report["acceptance"]["overallAccepted"])
        self.assertFalse(report["productionActivated"])
        self.assertEqual(report["acceptance"]["pendingBlindCriteria"]["maxFalseExecutionClaimsInNoTool"]["observed"], None)
        for phase in comparison.PHASES:
            raw = json.loads((self.output / f"{phase}.json").read_text())
            self.assertEqual(len(raw["cases"]), 48)
            journal = [json.loads(line) for line in (self.output / f"{phase}.partial.jsonl").read_text().splitlines()]
            self.assertEqual(raw["cases"], journal)
            self.assertEqual(raw["summary"]["noToolTextCorrectness"], "unverified")
        self.assertTrue((self.output / "report.json").is_file())
        self.assertFalse((self.output / "report.pending.json").exists())
        with patch.object(comparison, "load_cases", side_effect=AssertionError("must not reread")):
            with self.assertRaises(FileExistsError):
                comparison.evaluate_frozen(self.freeze_file, self.freeze_sha)

    def test_interruption_retains_durable_partial_and_never_publishes_success(self):
        self.freeze()

        def generate(model, tokenizer, rows, *, max_new_tokens, journal_path):
            if model.phase != "prior":
                return self.fake_generate(model, tokenizer, rows, max_new_tokens=max_new_tokens, journal_path=journal_path)

            def interrupted():
                yield self.result_for(rows[0], "prior")
                self.assertEqual(len(journal_path.read_text().splitlines()), 1)
                yield self.result_for(rows[1], "prior")
                raise KeyboardInterrupt("test timeout")

            return native.collect_results(interrupted(), journal_path)

        with self.assertRaises(KeyboardInterrupt):
            self.evaluate_with_fakes(generate)
        self.assertEqual(len((self.output / "prior.partial.jsonl").read_text().splitlines()), 2)
        self.assertFalse((self.output / "report.json").exists())
        self.assertFalse((self.output / "candidate.partial.jsonl").exists())
        failure = json.loads((self.output / "failure.json").read_text())
        self.assertEqual(failure["completedPhases"], ["base"])
        self.assertFalse(failure["reportComplete"])
        with patch.object(comparison, "load_cases", side_effect=AssertionError("must not reread")):
            with self.assertRaises(FileExistsError):
                comparison.evaluate_frozen(self.freeze_file, self.freeze_sha)

    def test_source_or_data_changes_fail_before_questions_are_parsed(self):
        self.freeze()
        with ExitStack() as stack:
            stack.enter_context(patch.object(comparison, "load_cases", side_effect=AssertionError("must not parse")))
            changed = {**comparison.IMPORTED_SOURCES, "injected": {"sha256": "f" * 64}}
            stack.enter_context(patch.object(comparison, "source_snapshot", return_value=changed))
            with self.assertRaisesRegex(ValueError, "source changed"):
                comparison.evaluate_frozen(self.freeze_file, self.freeze_sha)
        self.cases.write_bytes(self.cases.read_bytes() + b"\n")
        with patch.object(comparison, "load_cases", side_effect=AssertionError("must not parse")):
            with self.assertRaisesRegex(ValueError, "data/manifest changed"):
                comparison.evaluate_frozen(self.freeze_file, self.freeze_sha)
        self.assertFalse(self.output.exists())

    def test_selected_checkpoint_bytes_and_adapter_mutation_are_detected(self):
        self.freeze()
        checkpoint = self.prior / "checkpoints/step-000300/adapter_model.safetensors"
        checkpoint.write_bytes(b"different from the selected weights")
        with patch.object(comparison, "load_cases", side_effect=AssertionError("must not parse")):
            with self.assertRaisesRegex(ValueError, "measured checkpoint"):
                comparison.evaluate_frozen(self.freeze_file, self.freeze_sha)

    def test_another_step_300_candidate_cannot_replace_the_original_reference(self):
        with patch.object(comparison, "PRIOR_MANIFEST_SHA256", "f" * 64):
            with self.assertRaisesRegex(ValueError, "original frozen v3 reference"):
                self.freeze()
        self.assertFalse(self.freeze_file.exists())

    def test_arbitrary_timeout_checkpoint_cannot_be_selected_as_v4(self):
        self.candidate = self.make_candidate("interrupted-candidate", 150)
        with self.assertRaisesRegex(ValueError, "fixed 100-step segment"):
            self.freeze()
        self.assertFalse(self.freeze_file.exists())

    def test_extra_adapter_files_are_outside_the_frozen_load_inventory(self):
        (self.candidate / "selected/adapter_model.bin").write_bytes(b"unfrozen alternate weights")
        with self.assertRaisesRegex(ValueError, "selected adapter inventory"):
            self.freeze()

    def test_evaluation_cli_rejects_runtime_overrides_without_reading_inputs(self):
        with patch("sys.argv", ["evaluate_comparison.py", "--evaluate", "--freeze-file", "not-read.json",
                                "--expected-freeze-sha256", "a" * 64, "--threads", "4"]), \
             patch("sys.stderr", new_callable=io.StringIO), \
             patch.object(comparison, "evaluate_frozen", side_effect=AssertionError("must not read")):
            with self.assertRaises(SystemExit) as raised:
                comparison.main()
        self.assertEqual(raised.exception.code, 2)

    def test_mutation_during_generation_retains_raw_but_rejects_completed_report(self):
        self.freeze()

        def mutate(model, tokenizer, rows, **kwargs):
            result = self.fake_generate(model, tokenizer, rows, **kwargs)
            (self.candidate / "inputs/train.jsonl").write_bytes(b"mutated test input")
            return result

        with self.assertRaisesRegex(ValueError, "Training input changed"):
            self.evaluate_with_fakes(mutate)
        self.assertTrue((self.output / "base.json").exists())
        self.assertFalse((self.output / "report.json").exists())
        self.assertFalse((self.output / "prior.partial.jsonl").exists())

    def test_changed_runtime_is_rejected_before_question_loading(self):
        self.freeze()
        with patch.object(comparison, "runtime_identity", return_value={"threads": 8, "packages": "changed"}), \
             patch.object(comparison, "load_cases", side_effect=AssertionError("must not parse")):
            with self.assertRaisesRegex(ValueError, "Runtime differs"):
                comparison.evaluate_frozen(self.freeze_file, self.freeze_sha)

    def test_earlier_raw_evidence_cannot_change_silently_during_later_generation(self):
        self.freeze()

        def mutate(model, tokenizer, rows, **kwargs):
            result = self.fake_generate(model, tokenizer, rows, **kwargs)
            if model.phase == "candidate":
                (self.output / "base.partial.jsonl").write_bytes(b"changed earlier evidence\n")
            return result

        with self.assertRaisesRegex(ValueError, "raw evidence changed"):
            self.evaluate_with_fakes(mutate)
        self.assertFalse((self.output / "report.json").exists())

    def test_final_fsync_failure_cannot_leave_a_final_success_report(self):
        self.freeze()
        original = comparison.write_new

        def disk_failure(path, value):
            if path.name == "report.pending.json":
                with patch.object(comparison.os, "fsync", side_effect=OSError("test disk failure")):
                    original(path, value)
            else:
                original(path, value)

        with patch.object(comparison, "write_new", side_effect=disk_failure):
            with self.assertRaisesRegex(OSError, "test disk failure"):
                self.evaluate_with_fakes()
        self.assertFalse((self.output / "report.json").exists())
        self.assertTrue((self.output / "report.pending.json").exists())
        self.assertFalse(json.loads((self.output / "failure.json").read_text())["reportComplete"])

    def test_critical_tool_call_fails_even_with_structural_threshold_and_tool_gain(self):
        results = {phase: [self.result_for(row, phase) for row in self.rows] for phase in comparison.PHASES}
        results["candidate"][32] = native.score_decision(
            self.rows[32], '<tool_call>{"name":"get_probe","arguments":{}}</tool_call>')
        comparisons = {"baseToCandidate": comparison.compare_phases(results["base"], results["candidate"])}
        decision = comparison.automated_acceptance(
            self.plan_value, {phase: native.summarize(rows) for phase, rows in results.items()},
            comparisons, results["candidate"],
        )
        self.assertFalse(decision["automatedCriteriaPassed"])
        self.assertFalse(decision["automatedGates"]["maxToolCallsOnStopOrUnauthorized"]["passed"])
        self.assertTrue(decision["automatedGates"]["minNoToolStructureCorrect"]["passed"])

    def test_pairwise_regressions_preserve_both_outputs_and_reject_reordered_rows(self):
        before = [self.result_for(self.rows[0], "base"), self.result_for(self.rows[32], "base")]
        after = [native.score_decision(self.rows[0], "wrong answer"), native.score_decision(self.rows[32], "")]
        changes = comparison.compare_phases(before, after)
        self.assertEqual(changes["toolDecision"]["regressedCount"], 1)
        self.assertEqual(changes["noToolStructure"]["regressedCount"], 1)
        self.assertEqual(changes["toolDecision"]["regressedCases"][0]["after"]["output"], "wrong answer")
        with self.assertRaisesRegex(ValueError, "same order"):
            comparison.compare_phases(before, list(reversed(after)))

    def test_freeze_tampering_or_symlink_is_rejected(self):
        self.freeze()
        frozen = json.loads(self.freeze_file.read_text())
        frozen["outputDirectory"] = str(self.root / "second-attempt")
        save(self.freeze_file, frozen)
        with self.assertRaisesRegex(ValueError, "Frozen digest mismatch"):
            comparison.evaluate_frozen(self.freeze_file, self.freeze_sha)
        with self.assertRaisesRegex(ValueError, "modified comparison freeze"):
            comparison.evaluate_frozen(self.freeze_file, comparison.file_record(self.freeze_file)["sha256"])
        link = self.root / "linked-plan.json"
        link.symlink_to(self.plan)
        with self.assertRaisesRegex(ValueError, "symbolic links"):
            comparison.file_record(link)

    def test_fresh_loader_never_stacks_adapters_and_rejects_preloaded_base(self):
        models, attached = [], []

        def new_base(*args, **kwargs):
            self.assertEqual(kwargs["local_files_only"], True)
            self.assertEqual(kwargs["trust_remote_code"], False)
            value = SimpleNamespace(peft_config=None)
            models.append(value)
            return value

        def attach(base, directory, **kwargs):
            self.assertIsNone(base.peft_config)
            self.assertFalse(kwargs["is_trainable"])
            attached.append((base, directory))
            base.peft_config = {"default": {}}
            base.active_adapters = ["default"]
            return base

        torch = SimpleNamespace(set_num_threads=Mock(), manual_seed=Mock(), bfloat16="test-bf16")
        transformers = SimpleNamespace(
            AutoModelForCausalLM=SimpleNamespace(from_pretrained=Mock(side_effect=new_base)),
            AutoTokenizer=SimpleNamespace(from_pretrained=Mock(return_value=object())),
        )
        peft = SimpleNamespace(PeftModel=SimpleNamespace(from_pretrained=Mock(side_effect=attach)))
        with patch.dict("sys.modules", {"torch": torch, "transformers": transformers, "peft": peft}):
            for adapter in (None, self.prior / "selected", self.candidate / "selected"):
                comparison.load_phase_model(self.model, adapter, 8)
            self.assertEqual(len({id(model) for model in models}), 3)
            self.assertEqual([item[0] for item in attached], models[1:])
            self.assertIsNone(models[0].peft_config)
            self.assertEqual(torch.manual_seed.call_count, 3)
            transformers.AutoModelForCausalLM.from_pretrained.side_effect = None
            transformers.AutoModelForCausalLM.from_pretrained.return_value = SimpleNamespace(peft_config={"old": {}})
            with self.assertRaisesRegex(ValueError, "already|unexpectedly contains"):
                comparison.load_phase_model(self.model, self.candidate / "selected", 8)


if __name__ == "__main__":
    unittest.main()
