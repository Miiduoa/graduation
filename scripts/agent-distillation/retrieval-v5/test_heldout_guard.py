"""The held-out set was evaluated once. These tests check that the tools refuse to read it again.

  python3 -m unittest discover -s scripts/agent-distillation/retrieval-v5 -p 'test_*.py' -v

Every call names the file by its path, which the tools refuse before they open it, and gives a commit
that does not exist, so nothing is measured even if a refusal were lost.
"""
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
HELDOUT = HERE / "heldout" / "heldout.jsonl"
NO_COMMIT = "0" * 40


class EvaluateRefusesTheHeldoutSet(unittest.TestCase):
    def run_command(self, *arguments):
        node = shutil.which("node")
        if node is None:
            self.skipTest("node is not installed")
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "report.json"
            done = subprocess.run([node, str(HERE / "evaluate.mjs"), *arguments, "--data", str(HELDOUT),
                                   "--output", str(output)], capture_output=True, text=True, cwd=HERE, timeout=120)
            return done, output.exists()

    def assert_refused(self, *arguments):
        done, written = self.run_command(*arguments)
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("this is the held-out set", done.stderr)
        self.assertFalse(written)

    def test_compare_refuses_it_unless_asked(self):
        self.assert_refused("compare", "--baseline", NO_COMMIT)

    def test_invariants_refuses_it(self):
        self.assert_refused("invariants", "--baseline", NO_COMMIT)

    def test_parity_refuses_it(self):
        self.assert_refused("parity", "--python-scores", str(HERE / "no-such-scores.jsonl"))

    def test_drift_refuses_it(self):
        self.assert_refused("drift", "--accepted", NO_COMMIT)


class TrainRefusesTheHeldoutSet(unittest.TestCase):
    def test_no_command_of_train_reads_it(self):
        try:
            import train
        except ImportError as error:  # numpy or scipy: the training environment of the README
            self.skipTest("train.py needs the training environment: " + str(error))
        self.assertEqual(train.HELDOUT, HELDOUT)
        with self.assertRaises(SystemExit) as refusal:
            train.read_jsonl(HELDOUT)
        self.assertIn("held-out", str(refusal.exception))
        # Also when the file is named another way.
        with self.assertRaises(SystemExit):
            train.read_jsonl(HERE / "data" / ".." / "heldout" / "heldout.jsonl")


if __name__ == "__main__":
    unittest.main()
