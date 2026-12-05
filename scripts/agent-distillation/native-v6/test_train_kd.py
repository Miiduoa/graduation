"""Small CPU-only checks for the distillation objective, masking and adapter format."""

import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import mlx.core as mx
import mlx.nn as nn
from mlx_lm.models.qwen3 import Model, ModelArgs
from mlx_lm.tuner.utils import load_adapters

from train_kd import Encoded, Vocabulary, distill_loss, encode, install_adapter, save_checkpoint, target_logits, teacher_distribution, train


class StubTokenizer:
    eos_token = "#"
    eos_token_id = 35

    def apply_chat_template(self, messages, *, add_generation_prompt, enable_thinking, tools, tokenize):
        assert not enable_thinking and not tokenize
        prefix = "U:hi>A:"
        if add_generation_prompt:
            return prefix
        return prefix + messages[-1]["content"] + "#\n"

    def encode(self, text, *, add_special_tokens):
        assert not add_special_tokens
        return list(map(ord, text))


def tiny_model(tied=True):
    return Model(ModelArgs(model_type="qwen3", hidden_size=16, num_hidden_layers=13,
                           intermediate_size=32, num_attention_heads=2, rms_norm_eps=1e-5,
                           vocab_size=32, num_key_value_heads=1, max_position_embeddings=128,
                           head_dim=8, tie_word_embeddings=tied, rope_theta=10000))


def vocab(tokens):
    return SimpleNamespace(get_vocab=lambda: tokens, eos_token_id=2)


class TrainerTests(unittest.TestCase):
    def setUp(self):
        mx.set_default_device(mx.cpu)

    def test_mask_retains_first_target_and_eos_only(self):
        result = encode(StubTokenizer(), {"tools": [], "messages": [
            {"role": "user", "content": "hi"}, {"role": "assistant", "content": "OK"}]})
        self.assertEqual(result.ids[result.prompt_len:], tuple(map(ord, "OK#")))
        self.assertEqual(result.targets, 3)
        with self.assertRaisesRegex(ValueError, "truncation"):
            encode(StubTokenizer(), {"tools": [], "messages": [
                {"role": "user", "content": "hi"}, {"role": "assistant", "content": "a" * 1536}]})

    def test_padded_and_sparse_logits_are_excluded(self):
        tokenizer = vocab({"a": 0, "b": 2})
        allowed = Vocabulary.from_tokenizers(tokenizer, tokenizer, 4, 5)
        self.assertEqual(allowed.project(mx.array([[1., 99., 3., 88., 77.]])).tolist(), [[1., 3.]])
        self.assertEqual(allowed.targets(Encoded((0, 2, 0), 1)).tolist(), [1, 0])
        with self.assertRaisesRegex(ValueError, "maps"):
            Vocabulary.from_tokenizers(tokenizer, vocab({"a": 2, "b": 0}), 4, 5)
        with self.assertRaisesRegex(ValueError, "outside"):
            Vocabulary.from_tokenizers(tokenizer, tokenizer, 2, 5)

    def test_teacher_and_gold_mix_has_expected_gradient(self):
        logits = mx.array([[1., -1., 3.]])
        probs = mx.array([[0.2, 0.5, 0.3]])
        target = mx.array([1])
        grad = mx.grad(lambda x: distill_loss(x, probs, target)[0])(logits)
        wanted = (0.5 * (mx.softmax(logits, axis=-1) - mx.array([[0., 1., 0.]]))
                  + mx.softmax(logits / 2, axis=-1) - probs)
        self.assertTrue(mx.allclose(grad, wanted).item())

    def test_gold_only_skips_teacher_and_matches_supervised_gradient(self):
        with patch("train_kd.target_logits", side_effect=AssertionError("unexpected teacher forward")):
            probabilities = teacher_distribution(None, None, None)
        self.assertIsNone(probabilities)
        model = nn.Linear(4, 3)
        inputs = mx.array([[1., 2., 3., 4.]])
        targets = mx.array([2])

        def objective(probs):
            return distill_loss(model(inputs), probs, targets)

        (value, (gold,)), grads = nn.value_and_grad(model, objective)(probabilities)
        expected, supervised_grads = nn.value_and_grad(
            model, lambda: nn.losses.cross_entropy(model(inputs), targets, reduction="mean"))()
        self.assertTrue(mx.array_equal(value, gold).item())
        self.assertTrue(mx.array_equal(value, expected).item())
        self.assertTrue(mx.array_equal(grads["weight"], supervised_grads["weight"]).item())

    def test_target_logits_match_full_qwen_and_adapter_round_trip(self):
        tokenizer = vocab({str(i): i for i in range(22)})
        legal = Vocabulary.from_tokenizers(tokenizer, tokenizer, 32, 32)
        row = Encoded((4, 8, 7, 20, 2), 2)
        for tied in (True, False):
            model = tiny_model(tied)
            full = model(mx.array(row.ids[:-1])[None, :])[0, row.prompt_len - 1:, :22]
            self.assertTrue(mx.allclose(full, target_logits(model, row, legal), atol=1e-5).item())
        model = tiny_model()
        self.assertGreater(install_adapter(model), 0)
        teacher_probs = mx.softmax(mx.zeros((row.targets, 22)), axis=-1)

        def loss(example, probabilities):
            return distill_loss(target_logits(model, example, legal), probabilities, legal.targets(example))

        (objective, _), grads = nn.value_and_grad(model, loss)(row, teacher_probs)
        self.assertTrue(mx.isfinite(objective).item())
        self.assertTrue(mx.any(grads["model"]["layers"][-1]["self_attn"]["q_proj"]["lora_b"] != 0).item())
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "adapter"
            self.assertEqual(len(save_checkpoint(path, model)), 64)
            copy = load_adapters(tiny_model(), str(path))
            self.assertTrue(mx.array_equal(copy.layers[-1].self_attn.q_proj.lora_a,
                                           model.layers[-1].self_attn.q_proj.lora_a).item())
            with self.assertRaises(FileExistsError):
                train(Path(tmp) / "missing", path)


if __name__ == "__main__":
    unittest.main()
