"""Recover pinned heldout bytes without changing the independent test contract."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


HERE = Path(__file__).resolve().parents[3] / "scripts/agent-distillation/scale-v3"
spec = importlib.util.spec_from_file_location("recover_reserved", HERE / "recover_reserved.py")
recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)


class ReservedDataRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.output = self.root / "recovered"
        self.data = recovery.SOURCE_DIRECTORY / "heldout.jsonl"
        self.manifest = recovery.SOURCE_DIRECTORY / "heldout-manifest.json"

    def recover(self, *, data=None, manifest=None, output=None):
        return recovery.recover_reserved(data or self.data, manifest or self.manifest,
                                         output or self.output)

    def test_checked_in_data_restores_exact_original_bytes_and_only_a_receipt(self):
        receipt = self.recover()
        self.assertEqual({path.name for path in self.output.iterdir()},
                         {"reserved48.jsonl", "data-recovery.json"})
        recovered = (self.output / "reserved48.jsonl").read_bytes()
        self.assertEqual(hashlib.sha256(recovered).hexdigest(),
                         "d41da61b93f21ae534f5d45cc77281d59c3feba3274170c0621fd46349f1ce87")
        self.assertEqual(len(recovered), 97672)
        self.assertEqual(len(recovered.splitlines()), 48)
        primary_ids = set(json.loads(self.manifest.read_bytes())["primaryCaseIds"])
        original_lines = self.data.read_bytes().splitlines(keepends=True)
        expected = b"".join(line for line in original_lines if json.loads(line)["id"] not in primary_ids)
        self.assertEqual(recovered, expected)
        self.assertEqual(json.loads((self.output / "data-recovery.json").read_bytes()), receipt)
        self.assertFalse(receipt["isEvaluationManifest"])
        self.assertFalse(receipt["originalReservedManifestRecovered"])
        self.assertFalse(receipt["evaluationExecuted"])
        self.assertEqual(receipt["acceptanceStatus"], "blocked-pending-original-manifest-recovery")
        self.assertNotIn("protocol", receipt)
        self.assertNotIn("primaryCaseIds", receipt)

    def test_modified_source_data_or_manifest_is_rejected_before_output_creation(self):
        for kind, original in (("data", self.data), ("manifest", self.manifest)):
            with self.subTest(kind=kind):
                changed = self.root / f"altered-{kind}"
                changed.write_bytes(original.read_bytes() + b"\n")
                with self.assertRaisesRegex(ValueError, "SHA-256"):
                    self.recover(**{kind: changed})
                self.assertFalse(self.output.exists())

    def test_existing_destination_is_never_overwritten_even_when_empty(self):
        self.output.mkdir()
        with self.assertRaises(FileExistsError):
            self.recover()
        self.assertEqual(list(self.output.iterdir()), [])
        marker = self.output / "keep.txt"
        marker.write_bytes(b"existing result")
        with self.assertRaises(FileExistsError):
            self.recover()
        self.assertEqual(marker.read_bytes(), b"existing result")
        self.assertEqual({path.name for path in self.output.iterdir()}, {"keep.txt"})

    def test_existing_file_or_symlink_destination_is_not_replaced(self):
        file_path = self.root / "existing-file"
        file_path.write_bytes(b"unchanged")
        with self.assertRaises(FileExistsError):
            self.recover(output=file_path)
        self.assertEqual(file_path.read_bytes(), b"unchanged")
        target = self.root / "target"
        target.mkdir()
        self.output.symlink_to(target, target_is_directory=True)
        with self.assertRaises(FileExistsError):
            self.recover()
        self.assertTrue(self.output.is_symlink())
        self.assertEqual(list(target.iterdir()), [])

    def test_cli_prints_only_non_acceptance_metadata(self):
        result = subprocess.run(
            [sys.executable, str(HERE / "recover_reserved.py"), "--output-dir", str(self.output)],
            text=True, capture_output=True, check=True,
        )
        receipt = json.loads(result.stdout)
        self.assertEqual(receipt, json.loads((self.output / "data-recovery.json").read_bytes()))
        self.assertFalse(receipt["isEvaluationManifest"])
        self.assertEqual(result.stderr, "")


if __name__ == "__main__":
    unittest.main()
