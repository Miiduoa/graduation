"""Keep labels out of native inference prompts and record the real EOS boundary."""

import json
import unittest
from types import SimpleNamespace

import generate


class Tokenizer:
    eos_token_ids = {9}

    def apply_chat_template(self, messages, **options):
        self.messages = messages
        self.options = options
        return "template"

    def encode(self, _, **kwargs):
        return [1, 2]

    def decode(self, tokens, **kwargs):
        return ",".join(map(str, tokens))


def stream(tokens, finish):
    def replies(*args, **kwargs):
        return [SimpleNamespace(token=t, finish_reason=finish if i + 1 == len(tokens) else None)
                for i, t in enumerate(tokens)]
    return replies


class InferenceTests(unittest.TestCase):
    def test_projects_inputs_and_excludes_rubric(self):
        row = {"id": "a", "messages": [{"role": "user", "content": "問"}], "tools": [],
               "expected": {"tool_calls": ["answer"]}, "rubric": "reviewer-only"}
        self.assertEqual(generate.inference_inputs(json.dumps(row)), [("a", row["messages"], [])])
        with self.assertRaisesRegex(ValueError, "repeated"):
            generate.inference_inputs("\n".join([json.dumps(row)] * 2))

    def test_eos_at_limit_and_length_without_eos(self):
        tokenizer = Tokenizer()
        messages = [{"role": "assistant", "tool_calls": [{}]}, {"role": "user", "content": "好"}]
        for last, reason, truncated in [(9, "stop", False), (7, "length", True)]:
            tokens = [5] * (generate.MAX_NEW_TOKENS - 1) + [last]
            result = generate.predict(None, tokenizer, messages, [], 2048, stream(tokens, reason), None)
            self.assertEqual(result["truncated"], truncated)
            self.assertEqual(result["token_ids"], tokens)
            self.assertEqual(result["output"], tokenizer.decode(tokens if truncated else tokens[:-1]))
            self.assertFalse(tokenizer.options["enable_thinking"])
            self.assertEqual(tokenizer.messages[0]["content"], "")

    def test_short_non_eos_and_overlong_prompt_fail(self):
        with self.assertRaisesRegex(ValueError, "termination"):
            generate.predict(None, Tokenizer(), [], [], 2048, stream([1], "length"), None)
        with self.assertRaisesRegex(ValueError, "context"):
            generate.predict(None, Tokenizer(), [], [], 193, stream([9], "stop"), None)
