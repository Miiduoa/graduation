"""The held-out set was evaluated once. These tests check that the tools refuse to read it again.

  python3 -m unittest discover -s scripts/agent-distillation/retrieval-v5 -p 'test_*.py' -v

Every call that names the held-out file names it by its path, or by a symbolic link made here. The tools
refuse a path argument that leads to it before they open anything, and each such call is built so that
the file is neither opened nor written even if that refusal were lost. evaluate.mjs is given an input that
does not exist first; map-skip-study.mjs a commit that does not exist; and train.py is called in this
process, with every read and write of a file replaced by a failure.

A copy under another name (stopped by the digest check), a second name of the file itself (a hard link),
a path that is another file once it is normalised, bytes that arrive through a pipe, and a report or a
snapshot that names the file or a copy of it as one of its sources, in the working tree or in a commit,
are not tried on the real file: that would take a copy or a link of it, or open it if the refusal were
lost. evaluate.mjs and map-skip-study.mjs are tried on a stand-in: a scratch tree with a copy of the
scripts, a made-up file where the plan names the held-out set, and a plan that holds the digest of that
file. The stand-in is not JSON, so a tool that parsed it before the check would fail in another way, and
none of those calls gets as far as a bundle. For train.py the path and the digest it compares with are
replaced, in this process, by those of a made-up file.

A few tests are about what a report records and not about the held-out set: the digest of an input is that
of the bytes that were parsed, and one name does not stand for two contents.

The tests of train.py need the training environment (numpy and scipy); without it they are skipped.
"""
import contextlib
import errno
import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
HELDOUT = HERE / "heldout" / "heldout.jsonl"
NO_COMMIT = "0" * 40
REFUSAL = "this is the held-out set"
STAND_IN = "a made-up stand-in for the held-out set: not one of its rows, and not JSON\n"


def link(make, target: Path, name: Path, test: unittest.TestCase) -> Path:
    """A symbolic link (os.symlink) or a second name (os.link) of the target, where the system allows one."""
    try:
        make(target, name)
    except (OSError, NotImplementedError) as error:
        test.skipTest("no link can be made here: " + str(error))
    return name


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
        done = subprocess.run([self.node, str(HERE / "map-skip-study.mjs"), "--ref", NO_COMMIT, "--output", str(HELDOUT)],
                              capture_output=True, text=True, cwd=HERE, timeout=120)
        self.assertNotEqual(done.returncode, 0)
        self.assertIn(REFUSAL, done.stderr)
        after = HELDOUT.stat()
        self.assertEqual((after.st_size, after.st_mtime_ns), (self.before.st_size, self.before.st_mtime_ns))

    def test_a_symbolic_link_to_it_is_refused_like_its_path(self):
        name = str(link(os.symlink, HELDOUT, self.scratch / "another-name.jsonl", self))
        self.assert_refused("rules", "--data", self.missing, "--data", name, "--output", str(self.output))
        self.assert_refused("rules", "--data", self.missing, "--output", name)
        self.assert_refused("compare", "--baseline", NO_COMMIT, "--data", self.missing,
                            "--output", str(self.output), "--rows", name)
        self.assert_refused("parity", "--python-scores", name, "--data", self.missing, "--output", str(self.output))
        self.assert_refused("fresh", "--report", self.missing, "--report", name)

    def test_a_copy_under_another_name_counts_as_the_set(self):
        script = ("import(process.argv[1]).then(({ isHeldout }) => { "
                  "const plan = { heldout: { path: 'a/heldout.jsonl', sha256: 'sha256:same' } }; "
                  "console.log(JSON.stringify([isHeldout(plan, 'a/heldout.jsonl'), "
                  "isHeldout(plan, 'b/copy.jsonl', 'sha256:same'), isHeldout(plan, 'b/copy.jsonl', 'sha256:other'), "
                  "isHeldout(plan, 'b/copy.jsonl')])); });")
        done = subprocess.run([self.node, "-e", script, (HERE / "evaluate.mjs").as_uri()],
                              capture_output=True, text=True, cwd=HERE, timeout=120)
        self.assertEqual(done.stdout.strip(), "[true,true,false,false]", done.stderr)


class EvaluateRefusesAStandInUnderAnyName(unittest.TestCase):
    """The checks that cannot be tried on the real file, on a made-up one in a scratch copy of the scripts."""

    def setUp(self):
        self.node = shutil.which("node")
        if self.node is None:
            self.skipTest("node is not installed")
        if not (ROOT / "node_modules" / "esbuild").exists():
            self.skipTest("the packages of the repository are not installed")
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        # Resolved: node finds a script by its real path, and the temporary folder may be behind a link.
        self.tree = Path(scratch.name).resolve() / "tree"
        tree = self.tree
        self.folder = tree / "scripts" / "agent-distillation" / "retrieval-v5"
        (self.folder / "heldout").mkdir(parents=True)
        for name in ("evaluate.mjs", "harness.mjs", "map-skip-study.mjs"):
            shutil.copy(HERE / name, self.folder / name)
        link(os.symlink, ROOT / "node_modules", tree / "node_modules", self)
        self.standin = self.folder / "heldout" / "heldout.jsonl"
        self.standin.write_text(STAND_IN, encoding="utf-8")
        plan = json.loads((HERE / "acceptance-plan.json").read_text(encoding="utf-8"))
        plan["heldout"]["sha256"] = "sha256:" + hashlib.sha256(STAND_IN.encode("utf-8")).hexdigest()
        (self.folder / "acceptance-plan.json").write_text(json.dumps(plan), encoding="utf-8")
        self.rows = self.folder / "rows.jsonl"
        self.rows.write_text('{"id": "made-up", "text": "x", "soft": {}}\n', encoding="utf-8")
        self.output = self.folder / "report.json"
        self.other = self.folder / "elsewhere"
        self.other.mkdir()

    def run_script(self, script, *arguments, stdin=None):
        return subprocess.run([self.node, str(self.folder / script), *map(str, arguments)], input=stdin,
                              stdin=subprocess.DEVNULL if stdin is None else None,
                              capture_output=True, text=True, cwd=self.folder, timeout=120)

    def assert_refused(self, *arguments, script="evaluate.mjs", stdin=None):
        done = self.run_script(script, *arguments, stdin=stdin)
        self.assertNotEqual(done.returncode, 0, arguments)
        self.assertIn(REFUSAL, done.stderr, arguments)
        self.assertFalse(self.output.exists(), arguments)
        self.assertEqual(self.standin.read_text(encoding="utf-8"), STAND_IN, arguments)

    def as_input(self, name):
        """Every way a command takes an input, with the stand-in under the given name."""
        self.assert_refused("rules", "--data", name, "--output", self.output)
        self.assert_refused("invariants", "--baseline", NO_COMMIT, "--data", name, "--output", self.output)
        self.assert_refused("compare", "--baseline", NO_COMMIT, "--data", name, "--output", self.output)
        self.assert_refused("compare", "--baseline", NO_COMMIT, "--data", self.rows, "--near", name, "--output", self.output)
        self.assert_refused("compare", "--baseline", NO_COMMIT, "--read-heldout", "--data", self.rows, "--near", name,
                            "--output", self.output)
        self.assert_refused("parity", "--data", name, "--python-scores", self.rows, "--output", self.output)
        self.assert_refused("parity", "--data", self.rows, "--python-scores", name, "--output", self.output)
        self.assert_refused("drift", "--accepted", NO_COMMIT, "--data", name, "--output", self.output)
        self.assert_refused("fresh", "--report", name)

    def as_output(self, name):
        self.assert_refused("rules", "--data", self.rows, "--output", name)
        self.assert_refused("compare", "--baseline", NO_COMMIT, "--data", self.rows, "--output", self.output, "--rows", name)
        self.assert_refused("--ref", NO_COMMIT, "--output", name, script="map-skip-study.mjs")

    def test_the_stand_in_is_what_the_scratch_plan_names(self):
        self.as_input(self.standin)
        self.as_output(self.standin)
        # Without the stand-in the same calls end in another way: the refusal above is not what every call
        # gets. Nor does a path that is no file as it is given (a trailing slash) and another file as it is opened.
        for report in (str(self.rows), str(self.rows) + os.sep):
            done = self.run_script("evaluate.mjs", "fresh", "--report", report)
            self.assertNotIn(REFUSAL, done.stderr, report)
            self.assertIn("records no sources", done.stdout, report)
        # And the one comparison that may read the set gets as far as parsing it: the stand-in is not JSON.
        done = self.run_script("evaluate.mjs", "compare", "--baseline", NO_COMMIT, "--read-heldout",
                               "--data", self.standin, "--output", self.output)
        self.assertNotEqual(done.returncode, 0)
        self.assertNotIn(REFUSAL, done.stderr)
        self.assertIn("SyntaxError", done.stderr)

    def test_the_path_is_refused_whatever_is_there(self):
        """With other bytes than the plan records, and with no file: the path alone is enough. That holds
        for an argument and for a source that a report names."""
        name = lambda file: Path(file).relative_to(self.tree).as_posix()
        names_it = self.other / "report-that-names-it.json"
        names_it.write_text(json.dumps({"candidateSources": {name(self.standin): "sha256:" + "0" * 64}}), encoding="utf-8")
        calls = (["rules", "--data", self.standin, "--output", self.output],
                 ["compare", "--baseline", NO_COMMIT, "--read-heldout", "--data", self.rows, "--near", self.standin,
                  "--output", self.output],
                 ["parity", "--data", self.rows, "--python-scores", self.standin, "--output", self.output],
                 ["drift", "--accepted", NO_COMMIT, "--data", self.standin, "--output", self.output],
                 ["fresh", "--report", self.standin],
                 ["fresh", "--report", names_it],
                 ["rules", "--data", self.rows, "--output", self.standin],
                 # Only `compare` may be asked to read it: the option frees no other command.
                 ["rules", "--read-heldout", "--data", self.standin, "--output", self.output])
        other = "other bytes than the plan records\n"
        self.standin.write_text(other, encoding="utf-8")
        for arguments in calls:
            done = self.run_script("evaluate.mjs", *arguments)
            self.assertNotEqual(done.returncode, 0, arguments)
            self.assertIn(REFUSAL, done.stderr, arguments)
            self.assertEqual(self.standin.read_text(encoding="utf-8"), other, arguments)
        # Through a link as well, as long as the link leads somewhere: the bytes behind it are not what refuses it.
        with self.subTest("a source through a symbolic link"):
            symbolic = link(os.symlink, self.standin, self.other / "link.jsonl", self)
            names_a_link = self.other / "report-that-names-a-link.json"
            names_a_link.write_text(json.dumps({"ruleLayerSources": {name(symbolic): "sha256:" + "0" * 64}}), encoding="utf-8")
            done = self.run_script("evaluate.mjs", "fresh", "--report", names_a_link)
            self.assertNotEqual(done.returncode, 0)
            self.assertIn(REFUSAL, done.stderr)
        self.standin.unlink()
        for arguments in calls:
            done = self.run_script("evaluate.mjs", *arguments)
            self.assertNotEqual(done.returncode, 0, arguments)
            self.assertIn(REFUSAL, done.stderr, arguments)
            self.assertFalse(self.standin.exists(), arguments)
        self.assertFalse(self.output.exists())

    def test_a_copy_under_another_name_is_refused_before_it_is_parsed(self):
        copy = self.other / "rows-of-something.jsonl"
        shutil.copy(self.standin, copy)
        self.as_input(copy)

    def test_a_symbolic_link_is_refused_as_input_and_as_output(self):
        name = link(os.symlink, self.standin, self.other / "link.jsonl", self)
        self.as_input(name)
        self.as_output(name)
        # Also through a directory that is a link.
        folder = link(os.symlink, self.folder / "heldout", self.other / "folder", self)
        self.as_input(folder / "heldout.jsonl")
        self.as_output(folder / "heldout.jsonl")

    def test_a_second_name_of_the_file_is_refused_as_input_and_as_output(self):
        name = link(os.link, self.standin, self.other / "second-name.jsonl", self)
        self.as_input(name)
        self.as_output(name)

    def test_a_path_is_looked_at_as_the_command_opens_it_and_as_it_is_given(self):
        """The commands open path.resolve() of an argument: without a trailing slash, and with `folder/..`
        folded before a link is followed. Either that path or the path as given can be the stand-in."""
        symbolic = link(os.symlink, self.standin, self.other / "link.jsonl", self)
        second = link(os.link, self.standin, self.other / "second-name.jsonl", self)
        # For the system `elsewhere/detour/..` is the folder of the scripts; for path.resolve() it is `elsewhere`.
        detour = link(os.symlink, self.folder / "heldout", self.other / "detour", self)
        for name in (str(symbolic) + os.sep,                                   # no file as given, the link as opened
                     str(second) + os.sep,
                     os.path.join(str(detour), os.pardir, "link.jsonl"),       # no file as given, the link as opened
                     os.path.join(str(detour), os.pardir, "heldout", "heldout.jsonl")):   # the stand-in as given only
            self.as_output(name)
            self.as_input(name)

    def test_a_path_that_cannot_be_looked_at_ends_the_command(self):
        """Not every failure to look at a path means that nothing is there: two links that point at each other."""
        first, second = self.other / "round", self.other / "and-round"
        link(os.symlink, second, first, self)
        link(os.symlink, first, second, self)
        done = self.run_script("evaluate.mjs", "rules", "--data", self.other / "no-such-file.jsonl", "--output", first)
        self.assertNotEqual(done.returncode, 0)
        # The command ended on its paths: it did not get as far as the data file that does not exist.
        self.assertIn("ELOOP", done.stderr)
        self.assertNotIn("no-such-file", done.stderr)

    def test_the_script_runs_and_refuses_when_it_is_reached_through_a_link(self):
        alias = link(os.symlink, self.tree, self.tree.parent / "alias", self)
        folder = alias / self.folder.relative_to(self.tree)
        run = lambda *arguments: subprocess.run([self.node, str(folder / "evaluate.mjs"), *map(str, arguments)],
                                                capture_output=True, text=True, cwd=folder, timeout=120)
        done = run("fresh", "--report", folder / "rows.jsonl")
        self.assertIn("records no sources", done.stdout, done.stderr)
        for arguments in (["rules", "--data", folder / "heldout" / "heldout.jsonl", "--output", folder / "report.json"],
                          ["rules", "--data", folder / "rows.jsonl", "--output", folder / "heldout" / "heldout.jsonl"]):
            done = run(*arguments)
            self.assertNotEqual(done.returncode, 0, arguments)
            self.assertIn(REFUSAL, done.stderr, arguments)
            self.assertFalse(self.output.exists(), arguments)
            self.assertEqual(self.standin.read_text(encoding="utf-8"), STAND_IN, arguments)

    def test_what_arrives_through_a_pipe_is_checked_and_then_parsed(self):
        """A pipe can be read once. Its bytes are checked like those of a file, and what is parsed are the
        bytes that were checked: a second read would find the pipe empty and parse nothing."""
        pipe = "/dev/stdin"
        if not Path("/dev/fd").is_dir():   # the script is given a pipe of its own: this process may have no input
            self.skipTest("no /dev/fd here")
        calls = (["rules", "--data", pipe, "--output", self.output],
                 ["parity", "--data", self.rows, "--python-scores", pipe, "--output", self.output],
                 ["drift", "--accepted", NO_COMMIT, "--data", pipe, "--output", self.output])
        for arguments in (*calls, ["fresh", "--report", pipe]):
            self.assert_refused(*arguments, stdin=STAND_IN)
        for arguments in calls:
            done = self.run_script("evaluate.mjs", *arguments, stdin="not a row\n")
            self.assertNotEqual(done.returncode, 0, arguments)
            self.assertNotIn(REFUSAL, done.stderr, arguments)
            self.assertIn("SyntaxError", done.stderr, arguments)
        # A report is parsed from what was checked too: this one is JSON and names no source, and an empty
        # second read would be no JSON at all.
        done = self.run_script("evaluate.mjs", "fresh", "--report", pipe, stdin='{"made-up": true}\n')
        self.assertIn("records no sources", done.stdout, done.stderr)

    def test_a_name_that_is_given_twice_is_refused(self):
        """One digest stands for a name in a report. A pipe that is named twice is empty the second time, and
        the report would record the digest of nothing for the rows that were parsed under that name."""
        pipe = "/dev/stdin"
        if not Path("/dev/fd").is_dir():   # the script is given a pipe of its own: this process may have no input
            self.skipTest("no /dev/fd here")
        row = '{"id": "made-up-2", "text": "y", "soft": {}}\n'
        again = "/dev/./stdin"   # the same name once the path is normalised
        twice = (["rules", "--data", pipe, "--data", pipe, "--output", self.output],
                 ["rules", "--data", pipe, "--data", again, "--output", self.output],
                 ["invariants", "--baseline", NO_COMMIT, "--data", pipe, "--data", pipe, "--output", self.output],
                 ["compare", "--baseline", NO_COMMIT, "--data", pipe, "--data", pipe, "--output", self.output],
                 ["compare", "--baseline", NO_COMMIT, "--data", self.rows, "--near", pipe, "--near", pipe,
                  "--output", self.output],
                 ["parity", "--data", pipe, "--data", pipe, "--python-scores", self.rows, "--output", self.output],
                 ["drift", "--accepted", NO_COMMIT, "--data", pipe, "--data", pipe, "--output", self.output])
        for arguments in twice:
            done = self.run_script("evaluate.mjs", *arguments, stdin=row)
            self.assertNotEqual(done.returncode, 0, arguments)
            self.assertIn("a data file is given twice", done.stderr, arguments)
            self.assertFalse(self.output.exists(), arguments)
        # A file is not taken twice either, and it is not opened for that answer: a copy of the stand-in that
        # is named twice is not what the command ends on.
        copy = self.other / "rows-of-something.jsonl"
        shutil.copy(self.standin, copy)
        for name in (self.rows, copy):
            for command in (["rules"], ["drift", "--accepted", NO_COMMIT]):
                done = self.run_script("evaluate.mjs", *command, "--data", name, "--data", name,
                                       "--output", self.output)
                self.assertNotEqual(done.returncode, 0, (command, name))
                self.assertIn("a data file is given twice", done.stderr, (command, name))
                self.assertNotIn(REFUSAL, done.stderr, (command, name))
        # Two names are two inputs: the same rows under another name get as far as being parsed. So does a
        # pipe under a second name, where it is empty by then: no link is followed for a name.
        for names in ((pipe, self.rows), (pipe, "/dev/fd/0", self.rows)):
            done = self.run_script("evaluate.mjs", "rules", *(part for name in names for part in ("--data", name)),
                                   "--output", self.output, stdin=self.rows.read_text(encoding="utf-8"))
            self.assertNotEqual(done.returncode, 0, names)
            self.assertNotIn("a data file is given twice", done.stderr, names)
            self.assertIn("duplicate row ids", done.stderr, names)
        # The --data and the --near files of compare are two groups, each recorded on its own: a name may be in
        # both. The call gets as far as the second file of the --near group, the copy of the stand-in, which is
        # refused by its bytes.
        for name in (self.rows, pipe):
            done = self.run_script("evaluate.mjs", "compare", "--baseline", NO_COMMIT, "--data", name, "--near", name,
                                   "--near", copy, "--output", self.output, stdin=self.rows.read_text(encoding="utf-8"))
            self.assertNotEqual(done.returncode, 0, name)
            self.assertNotIn("a data file is given twice", done.stderr, name)
            self.assertIn(REFUSAL, done.stderr, name)
            self.assertFalse(self.output.exists(), name)

    def test_a_source_that_a_report_names_is_looked_at_like_an_argument(self):
        """`fresh` opens the files a report names as its sources. They are not arguments, and one that leads
        to the stand-in is refused all the same before it is opened; a copy under another name is refused
        by its bytes. Either way its digest is not printed."""
        digest = "sha256:" + hashlib.sha256(STAND_IN.encode("utf-8")).hexdigest()
        name = lambda file: Path(file).relative_to(self.tree).as_posix()
        symbolic = link(os.symlink, self.standin, self.other / "link.jsonl", self)
        copy = self.other / "rows-of-something.jsonl"
        shutil.copy(self.standin, copy)
        report = self.other / "report-that-names-it.json"
        for sources in ({"candidateSources": {name(self.standin): "sha256:" + "0" * 64}},
                        {"ruleLayerSources": {name(self.standin): "sha256:" + "0" * 64}},
                        {"sources": {"candidateFiles": {name(self.standin): "sha256:" + "0" * 64}}},
                        {"candidateSources": {name(symbolic): "sha256:" + "0" * 64}},
                        # After a source that is another file, which was compared.
                        {"candidateSources": {name(self.rows): "sha256:" + "0" * 64, name(self.standin): digest}},
                        # A copy: with another digest on record, which would be printed, and with its own.
                        {"candidateSources": {name(copy): "sha256:" + "0" * 64}},
                        {"candidateSources": {name(copy): digest}}):
            report.write_text(json.dumps(sources), encoding="utf-8")
            done = self.run_script("evaluate.mjs", "fresh", "--report", report)
            self.assertNotEqual(done.returncode, 0, sources)
            self.assertIn(REFUSAL, done.stderr, sources)
            self.assertNotIn(digest, done.stdout, sources)
            self.assertEqual(self.standin.read_text(encoding="utf-8"), STAND_IN, sources)
        # The refusal is not what every report gets: a source that is another file is opened and compared.
        report.write_text(json.dumps({"candidateSources": {name(self.rows): "sha256:" + "0" * 64}}), encoding="utf-8")
        done = self.run_script("evaluate.mjs", "fresh", "--report", report)
        self.assertNotIn(REFUSAL, done.stderr)
        self.assertIn("sha256:" + hashlib.sha256(self.rows.read_bytes()).hexdigest(), done.stdout, done.stderr)
        # Nor is a source the bundle replaced, which stands for no file: nothing is opened for it.
        report.write_text(json.dumps({"candidateSources": {name(self.standin): "stub:made-up"}}), encoding="utf-8")
        done = self.run_script("evaluate.mjs", "fresh", "--report", report)
        self.assertNotIn(REFUSAL, done.stderr)
        self.assertIn("records no sources", done.stdout, done.stderr)

    def test_a_source_is_checked_in_a_commit_as_it_is_in_the_working_tree(self):
        """`fresh --ref` takes the bytes of a source from a commit. The path is looked at all the same, and a
        copy that the commit holds under another name is refused by its bytes. The commit is one of the
        scratch tree, made here; git is kept from finding any other repository."""
        git = shutil.which("git")
        if git is None:
            self.skipTest("git is not installed")
        environment = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
        environment["GIT_CEILING_DIRECTORIES"] = str(self.tree.parent)
        digest = lambda data: "sha256:" + hashlib.sha256(data).hexdigest()
        name = lambda file: Path(file).relative_to(self.tree).as_posix()
        copy = self.other / "rows-of-something.jsonl"
        shutil.copy(self.standin, copy)
        committed = self.rows.read_bytes()
        for arguments in (["init", "--quiet"], ["add", "--", name(self.rows), name(copy)],   # not the stand-in itself
                          ["commit", "--quiet", "--message", "made-up"]):
            subprocess.run([git, "-c", "user.name=made-up", "-c", "user.email=made-up@example.invalid",
                            "-c", "commit.gpgsign=false", "-c", "core.hooksPath=" + str(self.tree / "no-hooks"),
                            "-c", "init.defaultBranch=made-up", *arguments],
                           cwd=self.tree, env=environment, check=True, capture_output=True, timeout=120)
        report = self.other / "report-that-names-it.json"

        def fresh(sources):
            report.write_text(json.dumps({"candidateSources": sources}), encoding="utf-8")
            return subprocess.run([self.node, str(self.folder / "evaluate.mjs"), "fresh", "--ref", "HEAD",
                                   "--report", str(report)], stdin=subprocess.DEVNULL, capture_output=True, text=True,
                                  cwd=self.folder, env=environment, timeout=120)

        def assert_refused(sources):
            done = fresh(sources)
            self.assertNotEqual(done.returncode, 0, sources)
            self.assertIn(REFUSAL, done.stderr, sources)
            self.assertNotIn(digest(STAND_IN.encode("utf-8")), done.stdout, sources)
            self.assertEqual(self.standin.read_text(encoding="utf-8"), STAND_IN, sources)

        unlike = "sha256:" + "0" * 64
        # By its path, which the commit does not hold: without the look at the path the answer would be
        # that the source is missing.
        assert_refused({name(self.standin): unlike})
        # As a copy that the commit holds, also once the working tree no longer has it.
        assert_refused({name(copy): unlike})
        copy.unlink()
        assert_refused({name(self.rows): digest(committed), name(copy): unlike})
        # The refusal is not what every source gets, and the bytes are those of the commit: the rows are
        # compared as they were committed, not as they are now.
        self.rows.write_text("changed since the commit\n", encoding="utf-8")
        done = fresh({name(self.rows): unlike})
        self.assertNotIn(REFUSAL, done.stderr)
        self.assertIn(digest(committed), done.stdout, done.stderr)
        done = fresh({name(self.rows): digest(committed)})
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn('"everyRecordedSourceMatches": true', done.stdout)


class TrainRefusesTheHeldoutSet(unittest.TestCase):
    def setUp(self):
        try:
            import train
        except ModuleNotFoundError as error:  # numpy or scipy: the training environment of the README
            if error.name not in ("numpy", "scipy"):
                raise
            self.skipTest("train.py needs the training environment: " + str(error))
        self.train = train
        # Only a command (main) forgets the inputs of the one before it. A test that reads without a command
        # starts with none as well: a pipe of an earlier test may have had the same name.
        kept = mock.patch.dict(train.INPUT_DIGESTS, clear=True)
        kept.start()
        self.addCleanup(kept.stop)

    def piped(self, data: bytes) -> Path:
        """A pipe that holds the data, under the name its reading end has in this process. It is fed by a
        writer of its own, so the data may be more than a pipe holds at once."""
        reader, writer = os.pipe()
        self.addCleanup(os.close, reader)

        def feed():
            try:
                with os.fdopen(writer, "wb") as out:
                    out.write(data)
            except BrokenPipeError:   # it was not read
                pass

        threading.Thread(target=feed, daemon=True).start()
        return Path("/dev/fd") / str(reader)

    def run_command(self, *arguments):
        """A command of train.py in this process; what it prints is dropped."""
        with mock.patch.object(sys, "argv", ["train.py", *map(str, arguments)]), \
                contextlib.redirect_stdout(io.StringIO()):
            return self.train.main()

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
            output = Path(directory) / "out.jsonl"
            digest = "sha256:" + hashlib.sha256(other.read_bytes()).hexdigest()
            with mock.patch.object(self.train, "heldout_sha256", return_value=digest):
                with self.assertRaises(SystemExit) as refusal:
                    self.train.read_jsonl(other)
                self.assertIn("held-out", str(refusal.exception))
                # And for a whole command, as an input that is not a file of rows.
                arguments = ["train.py", "scores", "--model", str(other), "--data", str(Path(directory) / "no-such-file"),
                             "--output", str(output)]
                with mock.patch.object(sys, "argv", arguments), self.assertRaises(SystemExit) as refusal:
                    self.train.main()
                self.assertEqual(str(refusal.exception), self.train.HELDOUT_REFUSAL)
                # Rows are read, and refused, before the rule-layer snapshot looks at their files: the command
                # ends on the refusal, not on a snapshot that was made from other data.
                snapshot = Path(directory) / "snapshot.json"
                snapshot.write_text(json.dumps({"format": "nuni-retrieval-v5-rule-layer-v3", "data": {},
                                                "ruleLayerSources": {}, "rows": {}}), encoding="utf-8")
                model = str(ROOT / "apps" / "web" / "src" / "lib" / "nuni" / "assistantV2" / "toolRouterModel.json")
                for command in (
                        ["scores", "--model", model, "--data", str(other), "--rule-layer", str(snapshot),
                         "--output", str(output)],
                        ["crossvalidate", "--model", model, "--validation", str(other), "--rule-layer", str(snapshot),
                         "--plan", str(HERE / "acceptance-plan.json"), "--output", str(output)]):
                    with mock.patch.object(sys, "argv", ["train.py", *command]), \
                            self.assertRaises(SystemExit) as refusal:
                        self.train.main()
                    self.assertEqual(str(refusal.exception), self.train.HELDOUT_REFUSAL, command)
            self.assertFalse(output.exists())

    def test_a_link_to_a_stand_in_is_refused_like_its_path(self):
        with tempfile.TemporaryDirectory() as directory:
            standin, missing = Path(directory) / "stand-in.jsonl", str(Path(directory) / "no-such-file")
            standin.write_text(STAND_IN, encoding="utf-8")
            other = Path(directory) / "other.jsonl"
            other.write_text(STAND_IN, encoding="utf-8")
            # By its path alone where no file is.
            gone = (Path(directory) / "gone.jsonl").resolve()
            with mock.patch.object(self.train, "HELDOUT", gone), self.assertRaises(SystemExit):
                self.train.refuse_heldout([Path(directory) / "gone.jsonl"])
            with mock.patch.object(self.train, "HELDOUT", standin.resolve()):
                self.train.refuse_heldout([other, Path(missing)])
                # Each kind of link on its own: where the system cannot make one, the other is still tried.
                for make in (os.symlink, os.link):
                    with self.subTest(link=make.__name__):
                        name = link(make, standin, Path(directory) / (make.__name__ + ".jsonl"), self)
                        with self.assertRaises(SystemExit) as refusal:
                            self.train.refuse_heldout([name])
                        self.assertIn("held-out", str(refusal.exception))
                        # The whole command: its output is the first file it would open to write. The model
                        # it reads before that does not exist, so nothing is written even if the refusal
                        # were lost.
                        with self.assertRaises(SystemExit) as refusal:
                            self.run_command("scores", "--model", missing, "--data", missing, "--output", name)
                        self.assertEqual(str(refusal.exception), self.train.HELDOUT_REFUSAL)
            self.assertEqual(standin.read_text(encoding="utf-8"), STAND_IN)

    def test_bytes_that_arrive_through_a_pipe_are_checked_before_they_are_parsed(self):
        """A pipe has no bytes to compare until it is read: what is read is checked, and only then parsed."""
        if not Path("/dev/fd").is_dir():
            self.skipTest("no /dev/fd here")
        piped = self.piped
        rows = b'{"id": "made-up", "text": "x"}\n'
        self.assertEqual(self.train.read_jsonl(piped(rows)), [{"id": "made-up", "text": "x"}])
        model = ROOT / "apps" / "web" / "src" / "lib" / "nuni" / "assistantV2" / "toolRouterModel.json"
        with tempfile.TemporaryDirectory() as directory:
            missing, output = str(Path(directory) / "no-such-file"), Path(directory) / "out.jsonl"
            digest = "sha256:" + hashlib.sha256(rows).hexdigest()
            with mock.patch.object(self.train, "heldout_sha256", return_value=digest):
                with self.assertRaises(SystemExit) as refusal:
                    self.train.read_jsonl(piped(rows))
                self.assertEqual(str(refusal.exception), self.train.HELDOUT_REFUSAL)
                # A whole command: as the rows to score, after a model that is read first, and as the model.
                for arguments in (["--model", str(model), "--data", str(piped(rows))],
                                  ["--model", str(piped(rows)), "--data", missing]):
                    command = ["train.py", "scores", *arguments, "--output", str(output)]
                    with mock.patch.object(sys, "argv", command), self.assertRaises(SystemExit) as refusal:
                        self.train.main()
                    self.assertEqual(str(refusal.exception), self.train.HELDOUT_REFUSAL, arguments)
            # Every input was read before the output was opened.
            self.assertFalse(output.exists())

    def test_no_command_takes_it_as_an_argument(self):
        """In this process, with every read and write of a file replaced by a failure: the path is enough to
        refuse, and the held-out file would stay unopened even if that refusal were lost."""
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
            opened = AssertionError("a file was opened")

            def refused(commands):
                with contextlib.ExitStack() as patches:
                    for method in ("open", "read_text", "read_bytes", "write_text", "write_bytes"):
                        patches.enter_context(mock.patch.object(Path, method, side_effect=opened))
                    for command in commands:
                        with self.assertRaises(SystemExit) as refusal:
                            self.run_command(*command)
                        self.assertEqual(str(refusal.exception), self.train.HELDOUT_REFUSAL, command)

            refused(commands)
            # And through a symbolic link, where the system can make one.
            with self.subTest("through a symbolic link"):
                name = str(link(os.symlink, HELDOUT, Path(directory) / "another-name.jsonl", self))
                refused([["scores", "--model", missing, "--data", missing, "--data", name, "--output", output],
                         ["scores", "--model", missing, "--data", missing, "--output", name]])
            self.assertFalse(Path(output).exists())
            after = HELDOUT.stat()
            self.assertEqual((after.st_size, after.st_mtime_ns), (before.st_size, before.st_mtime_ns))
            # The message is what a command line ends on: a refusal is an exit with it, not a traceback.
            self.assertIn("held-out set is never read", self.train.HELDOUT_REFUSAL)

    def test_a_path_that_cannot_be_looked_at_ends_the_command(self):
        """Not every failure to look at a path means that nothing is there. A path through a file, where
        nothing can be, is no file, like one that is missing; two links that point at each other end the
        command before it opens anything."""
        with tempfile.TemporaryDirectory() as directory:
            missing, a_file = Path(directory) / "no-such-file", Path(directory) / "a-file"
            a_file.write_text("x", encoding="utf-8")
            self.assertIsNone(self.train.refuse_heldout([missing, a_file / "below-a-file"]))
            first, second = Path(directory) / "round", Path(directory) / "and-round"
            link(os.symlink, second, first, self)
            link(os.symlink, first, second, self)
            opened = AssertionError("a file was opened")
            with contextlib.ExitStack() as patches:
                for method in ("open", "read_text", "read_bytes", "write_text", "write_bytes"):
                    patches.enter_context(mock.patch.object(Path, method, side_effect=opened))
                # (Python before 3.13 reports the loop as a RuntimeError, when it resolves the path.)
                with self.assertRaises((OSError, RuntimeError)) as failure:
                    self.run_command("scores", "--model", missing, "--data", missing, "--output", first)
            if isinstance(failure.exception, OSError):
                self.assertEqual(failure.exception.errno, errno.ELOOP)

    def test_a_plan_and_a_snapshot_are_checked_like_any_other_input(self):
        """Not only rows and models: under any name, the bytes of the set are refused as the acceptance plan
        and as the rule-layer snapshot as well, before they are parsed (the made-up file is not JSON)."""
        model = ROOT / "apps" / "web" / "src" / "lib" / "nuni" / "assistantV2" / "toolRouterModel.json"
        plan = HERE / "acceptance-plan.json"
        with tempfile.TemporaryDirectory() as directory:
            standin, output = Path(directory) / "plan-or-snapshot.json", Path(directory) / "out.json"
            standin.write_text(STAND_IN, encoding="utf-8")
            missing = Path(directory) / "no-such-file"
            first, second = Path(directory) / "first.jsonl", Path(directory) / "second.jsonl"
            first.write_text('{"id": "made-up-1", "text": "x"}\n', encoding="utf-8")
            second.write_text('{"id": "made-up-2", "text": "x"}\n', encoding="utf-8")
            digest = "sha256:" + hashlib.sha256(STAND_IN.encode("utf-8")).hexdigest()
            commands = (
                # As the plan: the first input `fit` reads, and the one `crossvalidate` reads after its model.
                ["fit", "--plan", standin, "--train", missing, "--validation", missing, "--rule-layer", missing,
                 "--output", output, "--report", output],
                ["crossvalidate", "--model", model, "--plan", standin, "--validation", missing,
                 "--rule-layer", missing, "--output", output],
                # As the snapshot, which each command reads after its rows.
                ["fit", "--plan", plan, "--train", first, "--validation", second, "--rule-layer", standin,
                 "--output", output, "--report", output],
                ["scores", "--model", model, "--data", first, "--rule-layer", standin, "--output", output],
                ["crossvalidate", "--model", model, "--plan", plan, "--validation", first, "--rule-layer", standin,
                 "--output", output])
            with mock.patch.object(self.train, "heldout_sha256", return_value=digest):
                for command in commands:
                    with self.assertRaises(SystemExit) as refusal:
                        self.run_command(*command)
                    self.assertEqual(str(refusal.exception), self.train.HELDOUT_REFUSAL, command[:1] + command[3:5])
            self.assertFalse(output.exists())

    def test_a_source_that_a_snapshot_names_is_looked_at_like_an_argument(self):
        """A rule-layer snapshot names the files it was made from, and each is opened to compare its digest.
        They are not arguments; one that leads to the held-out file is refused all the same, before it is
        opened."""
        model = ROOT / "apps" / "web" / "src" / "lib" / "nuni" / "assistantV2" / "toolRouterModel.json"
        with tempfile.TemporaryDirectory() as directory:
            standin, rows, source = (Path(directory) / name for name in ("stand-in.jsonl", "rows.jsonl", "a-source.ts"))
            standin.write_text(STAND_IN, encoding="utf-8")
            rows.write_text('{"id": "made-up", "text": "x"}\n', encoding="utf-8")
            source.write_text("a made-up source\n", encoding="utf-8")
            snapshot, output = Path(directory) / "snapshot.json", Path(directory) / "out.jsonl"
            digest = lambda file: "sha256:" + hashlib.sha256(file.read_bytes()).hexdigest()
            unlike = "sha256:" + "0" * 64
            # As a snapshot names a file: from the root of the repository. (Not resolved: a link keeps its name.)
            name = lambda file: os.path.relpath(file, ROOT)

            def write(sources):
                snapshot.write_text(json.dumps({
                    "format": "nuni-retrieval-v5-rule-layer-v3", "data": {self.train.relative(rows): digest(rows)},
                    "ruleLayerSources": sources, "rows": {"made-up": ["", 0, "", ""]}}), encoding="utf-8")

            opened, read_bytes = [], Path.read_bytes

            def watched(path):
                opened.append(Path(path).resolve())
                return read_bytes(path)

            command = ("scores", "--model", model, "--data", rows, "--rule-layer", snapshot, "--output", output)
            with mock.patch.object(self.train, "HELDOUT", standin.resolve()), \
                    mock.patch.object(Path, "read_bytes", watched):
                names = [name(standin), str(standin)]   # from the root, and as a path of its own
                with self.subTest("through a symbolic link"):
                    names.append(name(link(os.symlink, standin, Path(directory) / "link.jsonl", self)))
                for held in names:
                    # After a source that is another file, which is opened and compared.
                    write({name(source): digest(source), held: unlike})
                    with self.assertRaises(SystemExit) as refusal:
                        self.run_command(*command)
                    self.assertEqual(str(refusal.exception), self.train.HELDOUT_REFUSAL, held)
                self.assertIn(source.resolve(), opened)
                self.assertNotIn(standin.resolve(), opened)
                # A copy under another name has to be opened before it is known what it holds. It is refused
                # by its bytes, and not compared: the command does not end on a snapshot that is out of date.
                copy = Path(directory) / "copy.jsonl"
                shutil.copy(standin, copy)
                write({name(source): digest(source), name(copy): unlike})
                held_out = "sha256:" + hashlib.sha256(STAND_IN.encode("utf-8")).hexdigest()   # not read for it here
                with mock.patch.object(self.train, "heldout_sha256", return_value=held_out), \
                        self.assertRaises(SystemExit) as refusal:
                    self.run_command(*command)
                self.assertEqual(str(refusal.exception), self.train.HELDOUT_REFUSAL)
                self.assertFalse(output.exists())
                # The refusal is not what every snapshot gets. A source that is another file is compared,
                write({name(source): unlike})
                with self.assertRaises(ValueError) as stale:
                    self.run_command(*command)
                self.assertIn("older than", str(stale.exception))
                # and one that the bundle replaced stands for no file: nothing is opened for it.
                write({name(source): digest(source), name(standin): "stub:made-up"})
                self.assertEqual(self.run_command(*command), 0)
                self.assertNotIn(standin.resolve(), opened)
            self.assertTrue(output.exists())
            self.assertEqual(standin.read_text(encoding="utf-8"), STAND_IN)

    def test_a_report_records_the_digest_of_the_bytes_that_were_parsed(self):
        """Every input through a pipe, which can be read once: a second read for the digest would find
        nothing. The snapshot is compared with the rows that were parsed, and the report records the model,
        the rows and the snapshot that were used. (The halves are not counted here: that takes real rows.)"""
        if not Path("/dev/fd").is_dir():
            self.skipTest("no /dev/fd here")
        digest = lambda data: "sha256:" + hashlib.sha256(data).hexdigest()
        model = (ROOT / "apps" / "web" / "src" / "lib" / "nuni" / "assistantV2" / "toolRouterModel.json").read_bytes()
        plan = (HERE / "acceptance-plan.json").read_bytes()
        ids = ["made-up-%d" % number for number in range(4)]
        rows = "".join(json.dumps({"id": name, "text": "x", "scenario": "scenario of " + name}) + "\n"
                       for name in ids).encode("utf-8")
        row_pipe = self.piped(rows)
        relative = self.train.relative
        snapshot = json.dumps({"format": "nuni-retrieval-v5-rule-layer-v3", "data": {relative(row_pipe): digest(rows)},
                               "ruleLayerSources": {}, "rows": {name: ["", 0, "", ""] for name in ids}}).encode("utf-8")
        model_pipe, plan_pipe, snapshot_pipe = self.piped(model), self.piped(plan), self.piped(snapshot)
        half = {"within": True, "pureNegativeAdditionRate": 0.0, "regressionRate": 0.0, "servedByBaseline": 0.0,
                "servedWithStudent": 0.0, "additionPrecisionAnySupport": 1.0}
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "report.json"
            with mock.patch.object(self.train, "cross_job", return_value={"seen": {"within": True}, "unseen": half}):
                self.assertEqual(self.run_command("crossvalidate", "--model", model_pipe, "--plan", plan_pipe,
                                                  "--validation", row_pipe, "--rule-layer", snapshot_pipe,
                                                  "--output", output), 0)
            report = json.loads(output.read_text(encoding="utf-8"))
        self.assertEqual(report["modelSha256"], digest(model))
        self.assertEqual(report["data"], {"validation": {relative(row_pipe): digest(rows)},
                                          "ruleLayer": {relative(snapshot_pipe): digest(snapshot)}})
        # The plan is not in this report; `fit` records it, from the same one read.
        self.assertEqual(self.train.input_digest(plan_pipe), digest(plan))

    def test_fit_records_the_digest_of_the_bytes_that_were_parsed(self):
        """The same for `fit`, which also writes what it read into the model: every input through a pipe. The
        rows are the first ones of the training and the calibration data and the search is cut down to one
        candidate, so this takes seconds; what is tested is what the report records, not the model."""
        if not Path("/dev/fd").is_dir():
            self.skipTest("no /dev/fd here")
        digest = lambda data: "sha256:" + hashlib.sha256(data).hexdigest()
        first = lambda name, count: b"".join((HERE / "data" / name).read_bytes().splitlines(keepends=True)[:count])
        rows, validation, plan = first("train.jsonl", 60), first("validation.jsonl", 40), (HERE / "acceptance-plan.json").read_bytes()
        facts = json.loads((HERE / "data" / "validation-rule-layer.json").read_text(encoding="utf-8"))["rows"]
        validation_pipe = self.piped(validation)
        relative = self.train.relative
        snapshot = json.dumps({
            "format": "nuni-retrieval-v5-rule-layer-v3", "data": {relative(validation_pipe): digest(validation)},
            "ruleLayerSources": {}, "rows": {row["id"]: facts[row["id"]] for row in map(json.loads, validation.splitlines())},
        }).encode("utf-8")
        row_pipe, plan_pipe, snapshot_pipe = self.piped(rows), self.piped(plan), self.piped(snapshot)
        with tempfile.TemporaryDirectory() as directory, contextlib.ExitStack() as one_candidate:
            for name, only in (("REGULARIZATION", (300.0,)), ("POSITIVE_WEIGHT", (1.0,)),
                               ("MIN_DOCUMENT_FREQUENCIES", (2,)), ("COVERAGE_FLOORS", (0.0,))):
                one_candidate.enter_context(mock.patch.object(self.train, name, only))
            output, report = Path(directory) / "model.json", Path(directory) / "training.json"
            self.assertEqual(self.run_command("fit", "--train", row_pipe, "--validation", validation_pipe,
                                              "--rule-layer", snapshot_pipe, "--plan", plan_pipe,
                                              "--output", output, "--report", report), 0)
            written, model = json.loads(report.read_text(encoding="utf-8")), output.read_bytes()
        data = {"train": {relative(row_pipe): digest(rows)}, "validation": {relative(validation_pipe): digest(validation)},
                "ruleLayer": {relative(snapshot_pipe): digest(snapshot)}}
        self.assertEqual({key: written["data"][key] for key in data}, data)
        self.assertEqual(written["data"]["acceptancePlanSha256"], digest(plan))
        self.assertEqual(json.loads(model)["training"]["data"], data)
        # The model is not an input: its digest is that of the file as it was written.
        self.assertEqual(written["modelSha256"], digest(model))

    def test_an_input_that_is_named_twice_has_to_be_the_same_both_times(self):
        """One digest stands for an input in a report. A pipe that is named twice is empty the second time:
        under one path, and under two paths that resolve to one (another spelling of it, or a symbolic link
        to it, as /dev/stdin is one to /dev/fd/0), which a report would record under one name."""
        if not Path("/dev/fd").is_dir():
            self.skipTest("no /dev/fd here")
        model = ROOT / "apps" / "web" / "src" / "lib" / "nuni" / "assistantV2" / "toolRouterModel.json"
        rows = b'{"id": "made-up", "text": "x"}\n'
        # The same folder, spelled another way: a path is kept as it is given.
        another_way = lambda path: path.parent / os.pardir / path.parent.name / path.name
        with tempfile.TemporaryDirectory() as directory:
            output, pipe = Path(directory) / "out.jsonl", self.piped(rows)
            with self.assertRaises(SystemExit) as failure:
                self.run_command("scores", "--model", model, "--data", pipe, "--data", pipe, "--output", output)
            self.assertIn("read twice", str(failure.exception))
            pipe = self.piped(rows)
            self.assertNotEqual(str(another_way(pipe)), str(pipe))
            with self.assertRaises(SystemExit) as failure:
                self.run_command("scores", "--model", model, "--data", pipe, "--data", another_way(pipe),
                                 "--output", output)
            self.assertIn("read twice", str(failure.exception))
            self.assertFalse(output.exists())
            # Through a symbolic link the two paths differ in more than their spelling: folding the `..` of
            # a path does not make them one, the link has to be followed.
            with self.subTest("a pipe through a symbolic link"):
                pipe = self.piped(rows)
                with self.assertRaises(SystemExit) as failure:
                    self.run_command("scores", "--model", model, "--data", pipe,
                                     "--data", link(os.symlink, pipe, Path(directory) / "pipe-link", self),
                                     "--output", output)
                self.assertIn("read twice", str(failure.exception))
                self.assertFalse(output.exists())
            # A file that is named twice is the same both times, under one path and under two,
            file = Path(directory) / "rows.jsonl"
            file.write_bytes(rows)
            for second in (file, another_way(file)):
                self.assertEqual(self.run_command("scores", "--model", model, "--data", file, "--data", second,
                                                  "--output", output), 0)
                self.assertEqual(len(output.read_text(encoding="utf-8").splitlines()), 2)
            changed = rows + rows.replace(b"made-up", b"made-up-2")
            with self.subTest("a file through a symbolic link"):
                linked = link(os.symlink, file, Path(directory) / "rows-link.jsonl", self)
                self.assertEqual(self.run_command("scores", "--model", model, "--data", file, "--data", linked,
                                                  "--output", output), 0)
                self.assertEqual(len(output.read_text(encoding="utf-8").splitlines()), 2)
                # and a file that changed between two reads is refused under each of the three paths.
                for second in (file, another_way(file), linked):
                    self.train.INPUT_DIGESTS.clear()
                    file.write_bytes(rows)
                    self.train.read_input(file)
                    file.write_bytes(changed)
                    with self.assertRaises(SystemExit) as failure:
                        self.train.read_input(second)
                    self.assertIn("read twice", str(failure.exception), second)
            # A second name of the file (a hard link) is a name of its own in a report: it is an entry of its
            # own, with the digest of what was read under it.
            with self.subTest("a second name of a file"):
                second_name = link(os.link, file, Path(directory) / "rows-second-name.jsonl", self)
                digest = lambda data: "sha256:" + hashlib.sha256(data).hexdigest()
                self.train.INPUT_DIGESTS.clear()
                file.write_bytes(rows)
                self.train.read_input(file)
                file.write_bytes(changed)   # written in place: the second name is the same file still
                self.train.read_input(second_name)
                relative = self.train.relative
                self.assertEqual(self.train.recorded([file, second_name]),
                                 {relative(file): digest(rows), relative(second_name): digest(changed)})
            # and each command starts anew: the file may have changed since the command before.
            file.write_bytes(rows)
            self.assertEqual(self.run_command("scores", "--model", model, "--data", file, "--output", output), 0)
            self.assertEqual(len(output.read_text(encoding="utf-8").splitlines()), 1)
            file.write_bytes(changed)
            self.assertEqual(self.run_command("scores", "--model", model, "--data", file, "--output", output), 0)
            self.assertEqual(len(output.read_text(encoding="utf-8").splitlines()), 2)


if __name__ == "__main__":
    unittest.main()
