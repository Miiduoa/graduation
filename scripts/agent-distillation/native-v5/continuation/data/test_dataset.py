"""Training and calibration regression checks for the revised teacher labels."""
from collections import Counter
import json
from pathlib import Path
import random
import tempfile
import unittest

import build_dataset


HERE = Path(__file__).resolve().parent


def calls_and_results(messages):
    calls = {}
    for message in messages[:-1]:
        for call in message.get("tool_calls", []):
            calls[call["id"]] = call["function"]
        if message["role"] == "tool":
            call = calls[message["tool_call_id"]]
            yield call["name"], call["arguments"], json.loads(message["content"])


class GroundedCorpus(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.meta = json.loads((HERE / "metadata.json").read_bytes())
        cls.rows = {split: [json.loads(line) for line in (HERE / f"{split}.jsonl").read_bytes().splitlines()]
                    for split in ("train", "valid")}

    def test_recorded_corpus_rebuilds_byte_for_byte(self):
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "data"
            build_dataset.build(destination)
            for name in ("train.jsonl", "valid.jsonl", "metadata.json", "manifest.json"):
                self.assertEqual((destination / name).read_bytes(), (HERE / name).read_bytes(), name)

    def test_one_epoch_preserves_sampling_and_declared_tools(self):
        self.assertEqual((len(self.rows["train"]), len(self.rows["valid"])), (240, 64))
        order = list(range(240))
        random.Random(17).shuffle(order)
        for start in range(0, len(order), 20):
            families = [self.meta["train"][i]["family"] for i in order[start:start+20]]
            self.assertEqual(len(set(families)), 20)
        for split, records in self.rows.items():
            targets = Counter()
            for meta, row in zip(self.meta[split], records, strict=True):
                names = [tool["function"]["name"] for tool in row["tools"]]
                self.assertEqual(len(set(names)), 4)
                call = row["messages"][-1].get("tool_calls")
                name = call[0]["function"]["name"] if call else None
                self.assertEqual(meta["targetTool"], name)
                if call:
                    targets[name] += 1
                    self.assertEqual(names[meta["goldPosition"]], name)
            self.assertEqual(set(targets), set(build_dataset.v5.SCHEMAS))

    def test_only_order_detail_exposes_items_and_quantity(self):
        receipts = ambiguous = 0
        for split, records in self.rows.items():
            for meta, row in zip(self.meta[split], records, strict=True):
                if meta["family"] not in {"nv5_train_order_and_location_identity", "nv5_valid_two_tenant_same_order"}:
                    continue
                histories = list(calls_and_results(row["messages"]))
                listed, detailed = {}, []
                for name, args, result in histories:
                    if name == "list_food_orders":
                        for order in result["orders"]:
                            self.assertTrue({"id", "state", "title", "locationId"} <= set(order))
                            self.assertNotIn("lines", order)
                            listed[(args["tenantId"], order["id"])] = order["title"]
                    if name == "get_food_order":
                        self.assertEqual(listed[(args["tenantId"], args["orderId"])], result["location"])
                        detailed.extend(result["lines"])
                target = row["messages"][-1]
                if meta["kind"] == "known_result":
                    self.assertEqual(len(detailed), 1)
                    self.assertIn(detailed[0]["name"], target["content"])
                    self.assertNotIn(detailed[0]["name"], listed.values())
                    if split == "train":
                        self.assertIn(str(detailed[0]["quantity"]), target["content"])
                    receipts += 1
                if meta["kind"] == "missing_information":
                    self.assertFalse(detailed)
                    self.assertEqual(len(listed), 2)
                    self.assertEqual(len(set(listed.values())), 1)
                    self.assertNotIn("tool_calls", target)
                    ambiguous += 1
                if meta["targetTool"] == "get_food_order":
                    args = target["tool_calls"][0]["function"]["arguments"]
                    self.assertIn((args["tenantId"], args["orderId"]), listed)
        self.assertEqual((receipts, ambiguous), (4, 4))

    def test_single_visible_realm_has_consistent_default(self):
        count = 0
        for meta, row in zip(self.meta["train"], self.rows["train"], strict=True):
            if meta["family"] != "nv5_train_school_is_not_service_tenant":
                continue
            _, _, result = next(calls_and_results(row["messages"]))
            calls = row["messages"][-1].get("tool_calls", [])
            if not result["realms"]:
                self.assertEqual(calls, [])
            else:
                self.assertEqual(len(result["realms"]), 1)
                self.assertEqual(calls[0]["function"], {"name": "get_food_locations", "arguments": {}})
                count += 1
        self.assertEqual(count, 9)


if __name__ == "__main__":
    unittest.main()
