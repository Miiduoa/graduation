import math
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import teacher_cache as cache

try:
    import torch
    from safetensors.torch import save_file
except ImportError:  # Training is an optional dependency in the server test environment.
    torch = None


@unittest.skipIf(torch is None, "requires the distillation environment")
class TeacherCacheTests(unittest.TestCase):
    def test_dominant_token_preserves_mass_across_the_full_qwen_vocabulary(self):
        logits = torch.full((1, 151669), -32.0)
        logits[0, 0] = 0
        targets = cache.soft_targets(torch, logits, logits.shape[1])
        total = targets["top_probs"].sum(-1) + targets["tail_probs"]
        torch.testing.assert_close(total, torch.ones_like(total), rtol=0, atol=2e-6)
        expected = 1 / (1 + (logits.shape[1] - 1) * math.exp(-16))
        self.assertAlmostEqual(targets["top_probs"][0, 0].item(), expected, places=6)

    def test_targets_aligned_and_unused_logit_ids_masked(self):
        full = torch.arange(4 * 72).reshape(4, 72).float().remainder(19)
        full[:, 69:] = 1000  # Padded head output cannot steal probability mass.

        def forward(input_ids, use_cache, logits_to_keep):
            self.assertFalse(torch.is_grad_enabled())
            self.assertFalse(use_cache)
            self.assertEqual(input_ids.tolist(), [[3, 8, 5, 4]])
            self.assertEqual(logits_to_keep, 2)
            return SimpleNamespace(logits=full[-logits_to_keep:].unsqueeze(0))

        example = cache.trainer.EncodedExample((3, 8, 5, 4, 6), 3)
        actual = cache.project(torch, forward, example, 69)
        expected = (full[2:, :69] / 2).softmax(-1)
        ids = actual["top_ids"].long()
        self.assertTrue(torch.allclose(actual["top_probs"], expected.gather(1, ids)))
        self.assertTrue(torch.allclose(actual["tail_probs"], expected.scatter(1, ids, 0).sum(1)))
        self.assertEqual(ids.shape, (2, 64))

    def test_interrupted_run_reuses_only_intact_bound_rows(self):
        example = cache.trainer.EncodedExample((0, 1, 2), 1)
        logits = torch.arange(144).float().reshape(2, 72)
        tensors = cache.soft_targets(torch, logits, 72)
        with TemporaryDirectory() as temp:
            path = Path(temp) / "0001.safetensors"
            meta = {"binding": "row-1-old-contract", "sha256": cache.tensors_sha(tensors)}
            save_file(tensors, path, metadata=meta)
            self.assertEqual(cache.saved_row(path, meta["binding"], example, 72)["tail_probs"].shape, (2,))
            with self.assertRaisesRegex(ValueError, "Unverified"):
                cache.saved_row(path, "row-1-new-contract", example, 72)
            tensors["tail_probs"][0] = 0.5
            save_file(tensors, path, metadata=meta)
            with self.assertRaisesRegex(ValueError, "Unverified"):
                cache.saved_row(path, meta["binding"], example, 72)

    def test_teacher_token_identity_requires_full_id_table_template_and_row_alignment(self):
        def tokenizer(ids, template="qwen"):
            return SimpleNamespace(get_vocab=lambda: ids, chat_template=template)
        student = tokenizer({"a": 0, "b": 1})
        for other in (tokenizer({"b": 0, "a": 1}), tokenizer(student.get_vocab(), "other")):
            with self.assertRaisesRegex(ValueError, "token mapping or chat template"):
                cache.aligned_examples(student, other, [])
        hole = tokenizer({"a": 0, "b": 2})
        with self.assertRaisesRegex(ValueError, "token mapping"):
            cache.aligned_examples(hole, hole, [])
        left, right = (cache.trainer.EncodedExample((0, 0, 1), n) for n in (1, 2))
        with patch.object(cache.trainer, "encode_example", side_effect=[left, right]):
            with self.assertRaisesRegex(ValueError, "assistant alignment"):
                cache.aligned_examples(student, student, [{}])
        self.assertNotEqual(cache.row_sha(left), cache.row_sha(right))


if __name__ == "__main__":
    unittest.main()
