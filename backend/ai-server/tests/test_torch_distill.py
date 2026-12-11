"""Train/validation isolation, masking, and checkpoint evidence contracts."""
from copy import deepcopy
import importlib.util
import json
from pathlib import Path
import tempfile
import types
import unittest

from training import download_base
from training.distillation_data import native_tool_schemas
from training.torch_distill import (
    ADAPTER_FILES, CANDIDATE_MANIFEST, INPUT_MANIFEST, EncodedExample, assistant_loss,
    atomic_json, build_parser, canonical, encode_example, identify_base, normalize_prefix,
    read_frozen_inputs, select_validation_indices, sha_bytes, sha_file,
    verify_candidate, verify_fingerprint, verify_resume, with_fingerprint,
)


def example(question="查今天的摘要"):
    return {"tools": [native_tool_schemas()["get_today_context"]], "messages": [
        {"role": "user", "content": question},
        {"role": "assistant", "tool_calls": [{"id": "call_1", "type": "function", "function": {
            "name": "get_today_context", "arguments": {}}}]},
    ]}


class Tokenizer:
    """Small deterministic tokenizer for refusal boundaries, not model quality."""
    def apply_chat_template(self, messages, *, add_generation_prompt, **_kwargs):
        result = "".join(message["role"] + "|" + json.dumps(message, ensure_ascii=False) + "\n"
                         for message in messages)
        return result + ("assistant|" if add_generation_prompt else "")

    def encode(self, text, **_kwargs):
        return list(map(ord, text))


class TorchParserContracts(unittest.TestCase):
    def test_defaults_match_pinned_download_snapshot(self):
        required = ["--model", "base", "--train", "train", "--valid", "valid",
                    "--dataset-manifest", "manifest", "--output", "output"]
        args = build_parser().parse_args(required)
        self.assertEqual((args.repository, args.revision),
                         (download_base.REPOSITORY, download_base.REVISION))

    def test_explicit_snapshot_identity_is_preserved(self):
        required = ["--model", "base", "--train", "train", "--valid", "valid",
                    "--dataset-manifest", "manifest", "--output", "output"]
        repo = "Qwen/Qwen3-0.6B"
        revision = "c1899de289a04d12100db370d81485cdf75e47ca"
        args = build_parser().parse_args(required + ["--repository", repo, "--revision", revision])
        self.assertEqual((args.repository, args.revision), (repo, revision))


class TorchDataContracts(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def dataset(self):
        metadata = {"provenance": "assistant-authored-synthetic", "splits": {}}
        for split, question in (("train", "查今天的摘要"), ("valid", "查明天的摘要")):
            payload = canonical(example(question)) + b"\n"
            (self.root / f"{split}.jsonl").write_bytes(payload)
            metadata["splits"][split] = {"sha256": sha_bytes(payload), "assistantDecisions": 1,
                                         "scenarioFamilies": [split + "-family"]}
        atomic_json(self.root / "manifest.json", metadata)
        return metadata

    def test_native_call_normalization_does_not_add_fake_tool_results_to_training(self):
        row = example()
        row["messages"][-1]["tool_calls"][0]["function"]["arguments"] = "{}"
        normalized = normalize_prefix(row)
        self.assertEqual(len(normalized["messages"]), 2)
        self.assertEqual(normalized["messages"][-1]["tool_calls"][0]["function"]["arguments"], {})
        self.assertEqual(row["messages"][-1]["tool_calls"][0]["function"]["arguments"], "{}")

    def test_exact_prefix_masks_all_prompt_tokens_and_retains_entire_target(self):
        tokenizer = Tokenizer()
        row = example()
        encoded = encode_example(tokenizer, row, 2000)
        prompt = tokenizer.apply_chat_template(row["messages"][:-1], add_generation_prompt=True)
        self.assertEqual(encoded.input_ids[:encoded.prompt_tokens], tuple(map(ord, prompt)))
        self.assertTrue("tool_calls" in "".join(map(chr, encoded.input_ids[encoded.prompt_tokens:])))
        self.assertGreater(encoded.target_tokens, 10)

    def test_template_character_boundary_mismatch_is_rejected(self):
        class Bad(Tokenizer):
            def apply_chat_template(self, messages, *, add_generation_prompt, **kwargs):
                value = super().apply_chat_template(messages, add_generation_prompt=add_generation_prompt, **kwargs)
                return value + ("unmatched" if add_generation_prompt else "")
        with self.assertRaisesRegex(ValueError, "character prefix"):
            encode_example(Bad(), example(), 2000)

    def test_token_boundary_mismatch_is_rejected_even_when_text_matches(self):
        class Bad(Tokenizer):
            def encode(self, text, **kwargs):
                result = super().encode(text, **kwargs)
                if '"tool_calls"' in text:
                    result[0] += 1
                return result
        with self.assertRaisesRegex(ValueError, "token prefix"):
            encode_example(Bad(), example(), 2000)

    def test_overlength_input_is_rejected_instead_of_truncated(self):
        with self.assertRaisesRegex(ValueError, "truncation is forbidden"):
            encode_example(Tokenizer(), example(), 10)

    def test_training_reads_no_heldout_file_and_snapshots_exact_loaded_bytes(self):
        self.dataset()
        (self.root / "test.jsonl").write_text("invalid held-out file: must never be opened")
        payloads, rows = read_frozen_inputs(self.root / "train.jsonl", self.root / "valid.jsonl", self.root / "manifest.json")
        self.assertEqual(set(rows), {"train", "valid"})
        initial = payloads["train.jsonl"]
        (self.root / "train.jsonl").write_text("changed after load")
        self.assertEqual(payloads["train.jsonl"], initial)
        self.assertEqual(rows["train"][0], example())

    def test_manifest_mismatch_and_family_leakage_are_rejected(self):
        metadata = self.dataset()
        (self.root / "train.jsonl").write_bytes(canonical(example("modified")))
        with self.assertRaisesRegex(ValueError, "does not match"):
            read_frozen_inputs(self.root / "train.jsonl", self.root / "valid.jsonl", self.root / "manifest.json")
        metadata = self.dataset()
        metadata["splits"]["valid"]["scenarioFamilies"] = ["train-family"]
        atomic_json(self.root / "manifest.json", metadata)
        with self.assertRaisesRegex(ValueError, "family leakage"):
            read_frozen_inputs(self.root / "train.jsonl", self.root / "valid.jsonl", self.root / "manifest.json")

    def test_validation_subset_is_fixed_balanced_and_covers_every_family(self):
        info = {"scenarioFamilies": ["large", "small", "medium"],
                "prefixFamilies": ["large"] * 100 + ["small"] * 4 + ["medium"] * 20}
        a = select_validation_indices(info, 124, 9, 17)
        b = select_validation_indices(info, 124, 9, 17)
        self.assertEqual(a, b)
        chosen = [info["prefixFamilies"][index] for index in a]
        self.assertEqual({x: chosen.count(x) for x in set(chosen)}, {"large": 3, "small": 3, "medium": 3})
        with self.assertRaisesRegex(ValueError, "cover every"):
            select_validation_indices(info, 124, 2, 17)
        with self.assertRaisesRegex(ValueError, "complete prefix-to-family"):
            select_validation_indices({**info, "prefixFamilies": ["large"]}, 124, 9, 17)


class TorchArtifactContracts(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.base = self.root / "base"
        self.base.mkdir()
        files = {}
        for name in ("config.json", "tokenizer.json", "tokenizer_config.json", "model.safetensors"):
            payload = (name + " fixture").encode()
            (self.base / name).write_bytes(payload)
            files[name] = {"sha256": sha_bytes(payload), "bytes": len(payload)}
        self.revision = "a" * 40
        atomic_json(self.base / "download_manifest.json", {"repository": "synthetic/base", "revision": self.revision, "files": files})
        self.identity = identify_base(self.base, "synthetic/base", self.revision)

    def candidate(self):
        run = self.root / "run"
        (run / "inputs").mkdir(parents=True)
        files = {}
        for name in ("train.jsonl", "valid.jsonl", "dataset_manifest.json", "torch_distill.py", "distillation_data.py", "native_read_tools.json"):
            path = run / "inputs" / name
            path.write_text("fixture:" + name)
            files["inputs/" + name] = {"sha256": sha_file(path), "bytes": path.stat().st_size}
        contract = {"base_model": self.identity, "files": files, "training_config": {"seed": 17}, "versions": {}}
        contract_fp = sha_bytes(canonical(contract))
        atomic_json(run / INPUT_MANIFEST, with_fingerprint({"format": "nuni-torch-training-input-v1", **contract,
                                                          "contract_fingerprint": contract_fp}))
        checkpoint = run / "checkpoints/step-000001"
        checkpoint.mkdir(parents=True)
        (run / "selected").mkdir()
        for name in ADAPTER_FILES:
            (checkpoint / name).write_text("candidate " + name)
            (run / "selected" / name).write_bytes((checkpoint / name).read_bytes())
        (checkpoint / "optimizer.pt").write_text("test only; never deserialized")
        c_files = {name: sha_file(checkpoint / name) for name in (*ADAPTER_FILES, "optimizer.pt")}
        atomic_json(checkpoint / "checkpoint_manifest.json", with_fingerprint({"format": "nuni-torch-checkpoint-v1",
                    "contract_fingerprint": contract_fp, "step": 1, "validation_nll": 0.5, "files": c_files}))
        atomic_json(run / "training_report.json", {
            "format": "nuni-torch-training-report-v1", "status": "completed",
            "contract_fingerprint": contract_fp, "training_config": contract["training_config"], "versions": {},
            "steps_before_run": 0, "steps_this_run": 2, "completed_steps": 2,
            "initial_adapter_sha256": "a" * 64, "final_adapter_sha256": "b" * 64,
            "initial_noop_max_error": 0.0, "base_checkpoint_unchanged": True,
            "heldout_read": False, "selection_uses_heldout": False, "production_activated": False,
            "selected_step": 1, "selected_validation_nll": 0.5,
            "validation_history": [{"step": 0, "nll": 1.0, "kind": "starting_model"},
                                   {"step": 1, "nll": 0.5, "kind": "trained_checkpoint"},
                                   {"step": 2, "nll": 0.6, "kind": "trained_checkpoint"}],
        })
        candidate = with_fingerprint({"format": "nuni-torch-candidate-v1",
            "inputs_manifest_sha256": sha_file(run / INPUT_MANIFEST), "contract_fingerprint": contract_fp,
            "base_model": self.identity, "selected_checkpoint": {"step": 1, "validation_nll": 0.5,
                "relative_path": "checkpoints/step-000001"},
            "adapter_files": {name: c_files[name] for name in ADAPTER_FILES},
            "report_sha256": sha_file(run / "training_report.json"), "evaluation_status": "awaiting_evaluation",
            "production_activated": False})
        atomic_json(run / CANDIDATE_MANIFEST, candidate)
        return run, checkpoint, contract_fp

    def replace_report_and_resign(self, run, report):
        atomic_json(run / "training_report.json", report)
        candidate = json.loads((run / CANDIDATE_MANIFEST).read_text())
        candidate.pop("fingerprint")
        candidate["report_sha256"] = sha_file(run / "training_report.json")
        atomic_json(run / CANDIDATE_MANIFEST, with_fingerprint(candidate))

    def test_base_file_tampering_and_inventory_changes_are_rejected(self):
        (self.base / "model.safetensors").write_text("tampered")
        with self.assertRaisesRegex(ValueError, "snapshot file changed"):
            identify_base(self.base, "synthetic/base", self.revision)

    def test_candidate_binds_base_inputs_report_and_selected_weights(self):
        run, _, _ = self.candidate()
        verified = verify_candidate(run, self.base)
        self.assertEqual(verified["adapter_path"], run / "selected")
        (run / "selected/adapter_model.safetensors").write_text("tampered")
        with self.assertRaisesRegex(ValueError, "Candidate adapter changed"):
            verify_candidate(run, self.base)

    def test_resume_rejects_tampered_optimizer_and_contract_change(self):
        _, checkpoint, fp = self.candidate()
        self.assertEqual(verify_resume(checkpoint, fp)["step"], 1)
        with self.assertRaisesRegex(ValueError, "different training contract"):
            verify_resume(checkpoint, "wrong")
        (checkpoint / "optimizer.pt").write_text("tampered")
        with self.assertRaisesRegex(ValueError, "checkpoint changed"):
            verify_resume(checkpoint, fp)

    def test_hash_consistent_empty_or_failed_report_is_not_training_evidence(self):
        run, _, _ = self.candidate()
        original = json.loads((run / "training_report.json").read_text())
        for report in ({}, {**original, "status": "failed"}):
            self.replace_report_and_resign(run, report)
            with self.assertRaisesRegex(ValueError, "completed run"):
                verify_candidate(run, self.base)

    def test_positive_steps_and_actual_adapter_change_are_required(self):
        run, _, _ = self.candidate()
        original = json.loads((run / "training_report.json").read_text())
        self.replace_report_and_resign(run, {**original, "steps_this_run": 0})
        with self.assertRaisesRegex(ValueError, "optimizer steps"):
            verify_candidate(run, self.base)
        self.replace_report_and_resign(run, {**original, "final_adapter_sha256": original["initial_adapter_sha256"]})
        with self.assertRaisesRegex(ValueError, "updated LoRA"):
            verify_candidate(run, self.base)

    def test_hash_consistent_nonminimum_or_mismatched_nll_is_rejected(self):
        run, _, _ = self.candidate()
        original = json.loads((run / "training_report.json").read_text())
        changed = deepcopy(original)
        changed["validation_history"][-1]["nll"] = 0.4
        self.replace_report_and_resign(run, changed)
        with self.assertRaisesRegex(ValueError, "minimum validation NLL"):
            verify_candidate(run, self.base)
        self.replace_report_and_resign(run, {**original, "selected_validation_nll": 0.123})
        with self.assertRaisesRegex(ValueError, "minimum validation NLL"):
            verify_candidate(run, self.base)

    def test_missing_checkpoint_validation_measurement_is_rejected(self):
        run, checkpoint, _ = self.candidate()
        manifest = json.loads((checkpoint / "checkpoint_manifest.json").read_text())
        manifest.pop("fingerprint")
        manifest.pop("validation_nll")
        atomic_json(checkpoint / "checkpoint_manifest.json", with_fingerprint(manifest))
        with self.assertRaisesRegex(ValueError, "validation NLL differs"):
            verify_candidate(run, self.base)

    def test_resume_starting_checkpoint_can_remain_best_without_test_selection(self):
        run, _, _ = self.candidate()
        report = json.loads((run / "training_report.json").read_text())
        report.update({"steps_before_run": 1, "steps_this_run": 1,
                       "validation_history": [{"step": 1, "nll": 0.5, "kind": "starting_model"},
                                              {"step": 2, "nll": 0.6, "kind": "trained_checkpoint"}]})
        self.replace_report_and_resign(run, report)
        self.assertEqual(verify_candidate(run, self.base)["manifest"]["selected_checkpoint"]["step"], 1)

    def test_symlinked_adapter_is_rejected(self):
        run, checkpoint, _ = self.candidate()
        path = run / "selected/adapter_model.safetensors"
        path.unlink()
        path.symlink_to(checkpoint / "adapter_model.safetensors")
        with self.assertRaisesRegex(ValueError, "symbolic links"):
            verify_candidate(run, self.base)


@unittest.skipUnless(importlib.util.find_spec("torch"), "optional CPU training environment")
class TorchLossContracts(unittest.TestCase):
    def test_target_projection_matches_full_prompt_masked_loss_and_gradients(self):
        import torch
        torch.manual_seed(17)
        class Model(torch.nn.Module):
            def __init__(self):
                super().__init__()
                self.layer = torch.nn.Embedding(17, 17)
            def forward(self, input_ids, logits_to_keep=0, **_kwargs):
                logits = self.layer(input_ids)
                return types.SimpleNamespace(logits=logits[:, -logits_to_keep:] if logits_to_keep else logits)
        model = Model()
        sample = EncodedExample((1, 2, 3, 4, 5, 6), 3)
        optimized = assistant_loss(model, sample, torch)
        optimized.backward()
        optimized_grad = model.layer.weight.grad.clone()
        model.zero_grad()
        ids = torch.tensor([sample.input_ids])
        labels = ids.clone()
        labels[:, :sample.prompt_tokens] = -100
        reference = torch.nn.functional.cross_entropy(model(ids).logits[:, :-1].reshape(-1, 17), labels[:, 1:].reshape(-1))
        reference.backward()
        self.assertTrue(torch.allclose(optimized, reference, atol=1e-7))
        self.assertTrue(torch.allclose(optimized_grad, model.layer.weight.grad, atol=1e-7))


if __name__ == "__main__":
    unittest.main()
