import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import fit


class TeacherFit(unittest.TestCase):
    def setUp(self):
        manifest = fit.read(fit.V5 / "evidence/cpu8-snapshot/input-manifest.json")
        self.plan = {"baseModel": manifest["base_model"], "teacherCache":{"directory": "/cache"},
                     "trainingConfig": {**manifest["training_config"], "threads": 4,
                                        "distillation": {"kd_weight": 0.5, "temperature": 2.0}}}
        self.model = Path("/model")
        self.root = Path("/runs/new-epoch")
        self.history = [
            {"final_adapter_sha256": "a", "training_history": [{"input_tokens": 12, "target_tokens": 2}],
             "validation_history": [{"step": 0, "kind": "starting_model", "nll": 2.0},
                                    {"step": 120, "kind": "trained_checkpoint", "nll": 1.0}]},
            {"initial_adapter_sha256": "a", "training_history": [{"input_tokens": 11, "target_tokens": 3}],
             "input_tokens_seen": 23, "target_tokens_seen": 5,
             "validation_history": [{"step": 120, "kind": "starting_model", "nll": 1.0},
                                    {"step": 240, "kind": "trained_checkpoint", "nll": 1.0}]}]

    def test_commands_distil_from_base_then_resume_step120(self):
        fresh = fit.command(self.model, self.root, 120, 301, self.plan)
        self.assertNotIn("--resume", fresh)
        resumed = fit.command(self.model, self.root, 240, 301, self.plan)
        self.assertEqual(resumed[resumed.index("--resume") + 1],
                         str(self.root / "train-120/checkpoints/step-000120"))
        for cmd in (fresh, resumed):
            self.assertEqual(cmd[cmd.index("--teacher-cache") + 1], "/cache")
            self.assertEqual(cmd[cmd.index("--kd-weight") + 1], "0.5")
            self.assertEqual(Path(cmd[cmd.index("--train") + 1]).parent, fit.HERE / "data")
            self.assertEqual(cmd[cmd.index("--steps") + 1], "120")
            self.assertEqual(cmd[cmd.index("--threads") + 1], "4")
            self.assertFalse(any("heldout" in arg or "acceptance" in arg for arg in cmd))

    def test_teacher_cache_binds_teacher_student_data_and_actual_tensor_bytes(self):
        cfg = fit.read(fit.HERE / "plan.json")["teacher"]
        with tempfile.TemporaryDirectory() as directory:
            cache = Path(directory)
            tensors = cache / "teacher.safetensors"
            tensors.write_bytes(b"unit-test bytes")
            teacher = fit.trainer.with_fingerprint({"repository":cfg["repository"], "revision":cfg["revision"],
                                                    "files":{"tiny-shard":"unit-test"}})
            cfg["identityDigest"] = "sha256:" + teacher["fingerprint"]
            manifest = {"format":"nuni-assistant-teacher-cache-v1", "teacher": teacher,
                "student": self.plan["baseModel"], "train_sha256":"b"*64,
                "weights_sha256":fit.trainer.sha_file(tensors), "top_k":64,"temperature":2.0}
            path = cache / "teacher_manifest.json"
            path.write_text(json.dumps(fit.trainer.with_fingerprint(manifest)))
            kd = fit.cache_config(cache, self.plan["baseModel"], "b"*64, cfg)
            self.assertEqual(kd["cache_manifest_sha256"], fit.trainer.sha_file(path))
            for key, value in [("student", {}), ("train_sha256", "c"*64), ("temperature", 1.0),
                               ("teacher", {**manifest["teacher"], "revision":"c"*40})]:
                with self.subTest(key=key):
                    path.write_text(json.dumps(fit.trainer.with_fingerprint({**manifest, key:value})))
                    with self.assertRaises(ValueError):
                        fit.cache_config(cache, self.plan["baseModel"], "b"*64, cfg)
            path.write_text(json.dumps(fit.trainer.with_fingerprint(manifest)))
            tensors.write_bytes(b"unrelated bytes")
            with self.assertRaisesRegex(ValueError, "cache weights"):
                fit.cache_config(cache, self.plan["baseModel"], "b"*64, cfg)

    def test_missing_or_substituted_losses_do_not_count_as_teacher_updates(self):
        cfg = self.plan["trainingConfig"]["distillation"]
        row = {"gold_ce":1.0,"teacher_kl":0.25,"loss":1.0}
        fit.verify_distillation_history([row], cfg)
        for bad in [{**row,"loss":0.5}, {"loss":1.0}, {**row,"teacher_kl":float("nan")}]:
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    fit.verify_distillation_history([bad], cfg)

    def test_launch_substitution_does_not_verify(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            launch = root / "launch-120.json"
            run = root / "train-120"
            run.mkdir()
            (root / "trial-plan.json").write_text("{}")
            (run / "training_report.json").write_text("{}")
            launch.write_text(json.dumps({"argv": [], "planSha256":"incorrect"}))
            with patch.object(fit.trainer, "verify_candidate", return_value={"manifest":{}}), \
                    patch.object(fit.trainer, "verify_input_manifest", return_value={}):
                with self.assertRaisesRegex(ValueError, "Optimizer launch differs"):
                    fit.verified_segment(root, self.model, 120, self.plan, {"launchSha256":"changed"})

    def test_equal_calibration_prefers_earlier_candidate(self):
        chosen, _ = fit.select(self.history, {"selected_checkpoint": {"step": 120}})
        self.assertEqual(chosen, 120)
        with self.assertRaisesRegex(ValueError, "precommitted"):
            fit.select(self.history, {"selected_checkpoint": {"step": 240}})

    def test_resume_identity_and_exposure_are_required(self):
        for field, bad, expected in [
                ("initial_adapter_sha256", "b", "LoRA tensors"),
                ("input_tokens_seen", 22, "token totals"),
                ("target_tokens_seen", 6, "token totals")]:
            with self.subTest(field=field):
                history = copy.deepcopy(self.history)
                history[1][field] = bad
                with self.assertRaisesRegex(ValueError, expected):
                    fit.select(history, {"selected_checkpoint": {"step": 120}})

    def test_different_restored_calibration_or_partial_checkpoint_is_rejected(self):
        history = copy.deepcopy(self.history)
        history[1]["validation_history"][0]["nll"] = 1.01
        with self.assertRaisesRegex(ValueError, "restored checkpoint"):
            fit.select(history, {"selected_checkpoint": {"step": 120}})
        history = copy.deepcopy(self.history)
        history[1]["validation_history"][-1]["step"] = 180
        with self.assertRaisesRegex(ValueError, "eligible calibration"):
            fit.select(history, {"selected_checkpoint": {"step": 120}})


if __name__ == "__main__":
    unittest.main()
