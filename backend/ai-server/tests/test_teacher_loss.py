import json
import unittest
from dataclasses import replace

from training import teacher_loss
from training.torch_distill import EncodedExample, canonical, sha_bytes, with_fingerprint

try:
    import torch
    from safetensors.torch import save
except ImportError:
    torch = None


@unittest.skipIf(torch is None, "requires CPU distillation packages")
class TeacherLossTests(unittest.TestCase):
    def test_bucketed_kl_matches_distribution_with_known_tail(self):
        teacher = torch.tensor([[0.5, 0.3, 0.12, 0.08], [0.2, 0.3, 0.1, 0.4]])
        student = torch.tensor([[0.25, 0.25, 0.3, 0.2], [0.2, 0.3, 0.1, 0.4]])
        logits = (student.log() * 2).requires_grad_()
        ids = torch.tensor([[0, 1], [3, 1]])
        top = teacher.gather(-1, ids)
        actual = teacher_loss.bucketed_kl(logits, ids, top, 1 - top.sum(-1), 2, torch)
        expected = (teacher * (teacher.log() - student.log())).sum(-1).mean()
        torch.testing.assert_close(actual, expected)
        actual.backward()
        self.assertTrue(torch.isfinite(logits.grad).all())
        self.assertLess(logits.grad[0, 0].item(), 0)

    def test_gold_ce_and_temperature_scaled_teacher_kl_use_one_assistant_span(self):
        logits = torch.tensor([[0.0, 1.0, 2.0], [2.0, 1.0, 0.0]], requires_grad=True)
        targets = torch.tensor([2, 0])
        teacher = teacher_loss.TeacherTargets(torch.tensor([[1], [0], [2]]), torch.tensor([[0.2], [0.5], [0.7]]),
                                              torch.tensor([0.8, 0.5, 0.3]), [0, 1, 3], 3, 2.0, 0.5)
        loss, parts = teacher_loss.loss_for_row(logits, targets, teacher, 1, torch)
        expected_kl = teacher_loss.bucketed_kl(logits, teacher.top_ids[1:], teacher.top_probs[1:],
                                               teacher.tail_probs[1:], 2, torch)
        expected = torch.nn.functional.cross_entropy(logits, targets) * 0.5 + expected_kl * 2
        torch.testing.assert_close(loss, expected)
        self.assertAlmostEqual(parts["teacher_kl"], expected_kl.item())
        with self.assertRaises(ValueError):
            teacher_loss.loss_for_row(logits, targets, replace(teacher, vocab_size=4), 1, torch)

    def test_loading_cache_rejects_wrong_row_alignment_and_corrupted_probabilities(self):
        row = EncodedExample((2, 3, 4), 1)
        tensors = {"top_ids": torch.arange(64).repeat(2, 1), "top_probs": torch.full((2, 64), 0.01),
                   "tail_probs": torch.full((2,), 0.36), "offsets": torch.tensor([0, 2])}
        teacher = with_fingerprint({"repository": "test/teacher", "revision": "1" * 40})
        student = {"fingerprint": "test-student"}
        manifest = {"format": "nuni-assistant-teacher-cache-v1", "teacher": teacher, "student": student,
                    "train_sha256": "test-train", "temperature": 2, "top_k": 64, "vocab_size": 72,
                    "row_token_sha256": [sha_bytes(canonical({"input_ids": [2, 3, 4], "prompt_tokens": 1}))]}

        def load(rows):
            weights = save(tensors)
            document = json.dumps({**manifest, "weights_sha256": sha_bytes(weights)}).encode()
            return teacher_loss.load_teacher(document, weights, student, "test-train", rows, 0.5, torch)

        values, config = load([row])
        self.assertEqual(values.offsets, [0, 2])
        self.assertEqual(config["teacher_revision"], "1" * 40)
        with self.assertRaisesRegex(ValueError, "tokenized"):
            load([EncodedExample((1, 3, 4), 1)])
        tensors["tail_probs"][0] = 0.5
        with self.assertRaisesRegex(ValueError, "probability"):
            load([row])
