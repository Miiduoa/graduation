import copy
import json
from pathlib import Path
import tempfile
import unittest

from dataset import eligible_question, features, label_scores, load_rows, validate_partitions


class DatasetContractTests(unittest.TestCase):
    def row(self, **changes):
        return {"id": "demo-1", "family": "demo-family", "text": "還有作業沒交嗎", "labels": ["coursework"],
                "split": "train", "provenance": "assistant-authored-synthetic", **changes}

    def test_family_paraphrases_cannot_leak_into_validation(self):
        with self.assertRaisesRegex(ValueError, 'family leaks'):
            validate_partitions({"train": [self.row()], "validation": [self.row(id="demo-2", text="檢查未交項目", split="validation")]})

    def test_normalized_duplicate_cannot_hide_behind_punctuation(self):
        with self.assertRaisesRegex(ValueError, 'duplicate normalized'):
            validate_partitions({"train": [self.row()], "heldout": [self.row(id="demo-2", family="other", text="還有 作業沒交嗎？", split="heldout")]})

    def test_unknown_tool_or_production_provenance_rejected(self):
        for row in [self.row(labels=["execute_order"]), self.row(provenance="production-user")]:
            with self.subTest(row=row), tempfile.TemporaryDirectory() as tmp:
                file = Path(tmp) / 'rows.jsonl'
                file.write_text(json.dumps(row), encoding='utf-8')
                with self.assertRaises(ValueError):
                    load_rows(file, 'train')

    def test_feature_normalization_preserves_binary_codepoints(self):
        self.assertEqual(features('ＡＡ１🙂'), {'a', '1', 'aa', 'a1', 'aa1'})
        self.assertEqual(features('ＡＡ１🙂'), features('aa1'))

    def test_negated_quoted_control_and_translation_requests_abstain(self):
        for text in ['不要查我的作業', '翻譯：幫我查作業', '「幫我查作業」', '幫我\n查作業', "don't check my orders"]:
            with self.subTest(text=text):
                self.assertFalse(eligible_question(text))

    def test_disabled_label_and_unknown_vocabulary_abstain(self):
        model = {"vocabulary": ['作', '業', '作業'], "minimumCoverage": 0.15, "labels": [
            {"id": 'coursework', "bias": 4, "threshold": 1.01, "weights": {}}]}
        self.assertEqual(label_scores('作業', model), {})
        model = copy.deepcopy(model)
        model['labels'][0]['threshold'] = 0.8
        self.assertGreater(label_scores('作業', model)['coursework'], 0.9)
        self.assertEqual(label_scores('火星基地', model), {})

    def test_repository_partitions_are_disjoint(self):
        directory = Path(__file__).parent / 'data'
        partitions = {split: load_rows(directory / f'{split}.jsonl', split)
                      for split in ('train', 'validation', 'heldout')}
        validate_partitions(partitions)


if __name__ == '__main__':
    unittest.main()
