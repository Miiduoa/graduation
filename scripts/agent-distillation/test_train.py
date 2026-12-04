"""Exercise real CPU fitting, including a concurrent source change."""
import hashlib
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from train import train


class TrainerSnapshotTests(unittest.TestCase):
    def test_training_identifies_bytes_actually_loaded_and_never_reads_heldout(self):
        from sklearn.linear_model import LogisticRegression

        original = LogisticRegression.fit
        directory = Path(__file__).parent / 'data'
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = {}
            for name in ('train', 'validation'):
                source[name] = (directory / f'{name}.jsonl').read_bytes()
                (root / f'{name}.jsonl').write_bytes(source[name])
            (root / 'heldout.jsonl').write_text('INVALID JSON: must never be opened for fitting')
            changed = False

            def mutate_after_first_fit(instance, *args, **kwargs):
                nonlocal changed
                fitted = original(instance, *args, **kwargs)
                if not changed:
                    for name in source:
                        (root / f'{name}.jsonl').write_bytes(source[name] + b'\n')
                    changed = True
                return fitted

            with mock.patch.object(LogisticRegression, 'fit', mutate_after_first_fit):
                model, _ = train(root)
            self.assertTrue(changed)
            for name, key in (('train', 'trainSha256'), ('validation', 'validationSha256')):
                expected = hashlib.sha256(source[name]).hexdigest()
                self.assertEqual(model['training'][key], expected)
                self.assertNotEqual(expected, hashlib.sha256((root / f'{name}.jsonl').read_bytes()).hexdigest())
            self.assertFalse(model['training']['heldoutUsedForTraining'])
            self.assertFalse(model['training']['productionLanguageModelTrained'])


if __name__ == '__main__':
    unittest.main()
