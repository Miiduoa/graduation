"""The held-out set was evaluated once. These tests check that the tools refuse to read it again.

  python3 -m unittest discover -s scripts/agent-distillation/retrieval-v5 -p 'test_*.py' -v

Every call names the held-out file by its path. The tools refuse a path argument that names it before
they open anything, and each call here is built so that the file is not opened even if that refusal
were lost: an input that does not exist comes first, or the file reads are replaced by a failure.

The digest check, which stops a copy of the file under another name, is not run on the real file: that
would take a copy of it. Its predicate is tested with made-up values, and train.py with a made-up file.

The tests of train.py need the training environment (numpy and scipy); without it they are skipped.
"""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
HELDOUT = HERE / "heldout" / "heldout.jsonl"
NO_COMMIT = "0" * 40
REFUSAL = "this is the held-out set"


class EvaluateRefusesTheHeldoutSet(unittest.TestCase):
    def setUp(self):
        self.node = shutil.which("node")
        if self.node is None:
            self.skipTest("node is not installed")
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.scratch = Path(scratch.name)
        self.missing = str(self.scratch / "no-such-file.jsonl")
        self.output = self.scratch / "report.json"
        self.before = HELDOUT.stat()

    def assert_refused(self, *arguments):
        done = subprocess.run([self.node, str(HERE / "evaluate.mjs"), *arguments],
                              capture_output=True, text=True, cwd=HERE, timeout=120)
        self.assertNotEqual(done.returncode, 0)
        self.assertIn(REFUSAL, done.stderr)
        self.assertFalse(self.output.exists())
        after = HELDOUT.stat()
        self.assertEqual((after.st_size, after.st_mtime_ns), (self.before.st_size, self.before.st_mtime_ns))

    def data(self, *before):
        return [*before, "--data", self.missing, "--data", str(HELDOUT), "--output", str(self.output)]

    def test_rules_refuses_it(self):
        self.assert_refused("rules", *self.data())

    def test_compare_refuses_it_unless_asked(self):
        self.assert_refused("compare", *self.data("--baseline", NO_COMMIT))

    def test_compare_refuses_it_as_training_rows_even_when_asked(self):
        self.assert_refused("compare", "--baseline", NO_COMMIT, "--read-heldout", "--data", self.missing,
                            "--near", str(HELDOUT), "--output", str(self.output))

    def test_invariants_refuses_it(self):
        self.assert_refused("invariants", *self.data("--baseline", NO_COMMIT))

    def test_parity_refuses_it(self):
        self.assert_refused("parity", *self.data("--python-scores", self.missing))
        self.assert_refused("parity", "--python-scores", str(HELDOUT), "--data", self.missing,
                            "--output", str(self.output))

    def test_drift_refuses_it(self):
        self.assert_refused("drift", *self.data("--accepted", NO_COMMIT))

    def test_fresh_refuses_it(self):
        self.assert_refused("fresh", "--report", self.missing, "--report", str(HELDOUT))

    def test_no_command_writes_over_it(self):
        self.assert_refused("rules", "--data", self.missing, "--output", str(HELDOUT))
        self.assert_refused("compare", "--baseline", NO_COMMIT, "--data", self.missing,
                            "--output", str(self.output), "--rows", str(HELDOUT))

    def test_a_copy_under_another_name_counts_as_the_set(self):
        script = ("import(process.argv[1]).then(({ isHeldout }) => { "
                  "const plan = { heldout: { path: 'a/heldout.jsonl', sha256: 'sha256:same' } }; "
                  "console.log(JSON.stringify([isHeldout(plan, 'a/heldout.jsonl'), "
                  "isHeldout(plan, 'b/copy.jsonl', 'sha256:same'), isHeldout(plan, 'b/copy.jsonl', 'sha256:other'), "
                  "isHeldout(plan, 'b/copy.jsonl')])); });")
        done = subprocess.run([self.node, "-e", script, (HERE / "evaluate.mjs").as_uri()],
                              capture_output=True, text=True, cwd=HERE, timeout=120)
        self.assertEqual(done.stdout.strip(), "[true,true,false,false]", done.stderr)


class TrainRefusesTheHeldoutSet(unittest.TestCase):
    def setUp(self):
        try:
            import train
        except ImportError as error:  # numpy or scipy: the training environment of the README
            self.skipTest("train.py needs the training environment: " + str(error))
        self.train = train

    def test_read_jsonl_refuses_it_before_it_opens_a_file(self):
        self.assertEqual(self.train.HELDOUT, HELDOUT)
        opened = AssertionError("a file was opened")
        with mock.patch.object(Path, "read_text", side_effect=opened), \
                mock.patch.object(Path, "read_bytes", side_effect=opened):
            with self.assertRaises(SystemExit) as refusal:
                self.train.read_jsonl(HELDOUT)
            self.assertIn("held-out", str(refusal.exception))
            # Also when the file is named another way.
            with self.assertRaises(SystemExit):
                self.train.read_jsonl(HERE / "data" / ".." / "heldout" / "heldout.jsonl")

    def test_read_jsonl_refuses_the_same_bytes_under_another_name(self):
        with tempfile.TemporaryDirectory() as directory:
            other = Path(directory) / "rows.jsonl"
            other.write_text('{"id": "made-up", "text": "x"}\n', encoding="utf-8")
            self.assertEqual(self.train.read_jsonl(other), [{"id": "made-up", "text": "x"}])
            with mock.patch.object(self.train, "heldout_sha256", return_value=self.train.sha256(other)):
                with self.assertRaises(SystemExit) as refusal:
                    self.train.read_jsonl(other)
            self.assertIn("held-out", str(refusal.exception))

    def test_no_command_takes_it_as_an_argument(self):
        with tempfile.TemporaryDirectory() as directory:
            missing, output = str(Path(directory) / "no-such-file"), str(Path(directory) / "out.json")
            commands = [
                ["fit", "--train", missing, "--train", str(HELDOUT), "--validation", missing, "--rule-layer", missing,
                 "--plan", missing, "--output", output, "--report", output],
                ["fit", "--train", missing, "--validation", missing, "--validation", str(HELDOUT),
                 "--rule-layer", missing, "--plan", missing, "--output", output, "--report", output],
                ["scores", "--model", missing, "--data", missing, "--data", str(HELDOUT), "--output", output],
                ["crossvalidate", "--model", missing, "--validation", missing, "--validation", str(HELDOUT),
                 "--rule-layer", missing, "--plan", missing, "--output", output],
                ["scores", "--model", missing, "--data", missing, "--output", str(HELDOUT)],
            ]
            before = HELDOUT.stat()
            for command in commands:
                done = subprocess.run([sys.executable, "-B", str(HERE / "train.py"), *command], capture_output=True,
                                      text=True, cwd=HERE, timeout=300,
                                      env={**os.environ, "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"})
                self.assertNotEqual(done.returncode, 0, command)
                self.assertIn("held-out set is never read", done.stderr, command)
                self.assertFalse(Path(output).exists(), command)
            after = HELDOUT.stat()
            self.assertEqual((after.st_size, after.st_mtime_ns), (before.st_size, before.st_mtime_ns))


if __name__ == "__main__":
    unittest.main()
