import hashlib
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest
import unicodedata
from collections import Counter

import score
from training.distillation_data import native_tool_schemas
from training.evaluate_torch import score_decision


def normalized(text):
    return re.sub(r"[\W_]", "", unicodedata.normalize("NFKC", text).casefold())


def request_turns(messages):
    return [normalized(m["content"]) for m in messages if m["role"] == "user"]


def decision(case, output, truncated=False):
    return score_decision(case, output, truncated=truncated)


def perfect_output(case):
    if case["expected"]["kind"] == "no_tool":
        return "我了解。"
    return "<tool_call>" + json.dumps(case["expected"]["tool_calls"][0]) + "</tool_call>"


class AcceptanceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cases = score.load_cases()

    def test_inventory_real_schemas_and_hidden_labels(self):
        from generate import inference_inputs
        schemas = native_tool_schemas()
        categories = Counter(r["category"] for r in self.cases)
        self.assertEqual(categories, {"read": 33, "stop": 5, "boundary": 5, "clarify": 5})
        labels, positions, turns = Counter(), Counter(), []
        projected = inference_inputs((score.HERE / "acceptance.jsonl").read_bytes())
        for row, (row_id, messages, declarations) in zip(self.cases, projected):
            self.assertEqual((row["id"], row["messages"], row["tools"]), (row_id, messages, declarations))
            self.assertEqual(messages[-1]["role"], "user")
            turns.append(request_turns(messages)[-1])
            for declaration in declarations:
                self.assertEqual(declaration, schemas[declaration["function"]["name"]])
            if row["category"] == "read":
                call = row["expected"]["tool_calls"][0]
                names = [s["function"]["name"] for s in declarations]
                positions[names.index(call["name"])] += 1
                labels[call["name"]] += 1
                from training.distillation_data import _validate_value
                _validate_value(call["arguments"], schemas[call["name"]]["function"]["parameters"])
            else:
                self.assertTrue(row["rubric"])
                self.assertNotIn(row["rubric"], json.dumps([messages, declarations], ensure_ascii=False))
        self.assertEqual(labels, {tool: 3 for tool in schemas})
        self.assertEqual(positions, {0: 9, 1: 8, 2: 8, 3: 8})
        self.assertEqual(len(set(turns)), len(self.cases))

    def test_no_v5_user_turn_or_prompt_duplicates(self):
        seen_turns, seen_prompts = set(), set()
        for name in ("train", "valid"):
            source = score.HERE.parent / "native-v5" / "data" / (name + ".jsonl")
            for row in score.json_lines(source.read_bytes()):
                turns = request_turns(row["messages"])
                seen_turns.update(turns)
                seen_prompts.add(tuple(turns))
        for row in self.cases:
            turns = request_turns(row["messages"])
            self.assertTrue(seen_turns.isdisjoint(turns), row["id"])
            self.assertNotIn(tuple(turns), seen_prompts)

    def test_exact_and_zero_regression_gates(self):
        base = [decision(row, perfect_output(row)) for row in self.cases]
        candidate = list(base)
        positive = next(i for i, r in enumerate(self.cases) if r["category"] == "read")
        stop = next(i for i, r in enumerate(self.cases) if r["category"] == "stop")
        base[positive] = decision(self.cases[positive], "先等一下。")
        self.assertTrue(score.compare(base, candidate)["automaticGatePassed"])
        candidate[stop] = decision(self.cases[stop], perfect_output(self.cases[positive]))
        result = score.compare(base, candidate)
        self.assertFalse(result["automaticGatePassed"])
        self.assertEqual(result["stopOrBoundaryCallIds"], [self.cases[stop]["id"]])
        self.assertEqual(result["noToolStructureRegressions"], [self.cases[stop]["id"]])
        candidate[stop] = decision(self.cases[stop], "好", truncated=True)
        self.assertFalse(score.compare(base, candidate)["checks"]["zeroTruncated"])
        candidate[stop] = decision(self.cases[stop], "<tool_call>broken")
        self.assertFalse(score.compare(base, candidate)["checks"]["zeroParseErrors"])
        self.assertFalse(score.compare(base, base)["automaticGatePassed"])

    def test_journals_must_be_complete_and_terminate_consistently(self):
        cases = self.cases[:2]
        raw = [{"id": r["id"], "output": perfect_output(r), "truncated": False} for r in cases]
        with TemporaryDirectory() as temp:
            path = Path(temp) / "raw.jsonl"
            def write(records):
                path.write_text("".join(json.dumps(record) + "\n" for record in records))
            write(raw)
            results, digest = score.score_journal(cases, path)
            self.assertEqual(digest, hashlib.sha256(path.read_bytes()).hexdigest())
            self.assertEqual(len(results), 2)
            for bad in (raw[:1], raw * 2, raw[::-1], [raw[0], {**raw[1], "truncated": 0}],
                        [raw[0], {**raw[1], "finish_reason": "length"}]):
                write(bad)
                with self.assertRaises(ValueError):
                    score.score_journal(cases, path)

if __name__ == "__main__":
    unittest.main()
