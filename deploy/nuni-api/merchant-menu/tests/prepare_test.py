"""Prepare safety tests use synthetic git trees, never a deployment checkout."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("merchant_menu_prepare", HERE / "prepare.py")
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)

APP = '''import { FoodMerchantWorkspaceService } from "./food/food-merchant-workspace-service";
function syntheticFixture() {
  app.get("/v1/auth/platform/merchant-workspaces/:tenantId/:locationId", async (request) => {
    return foodMerchantWorkspace.getOwn(request);
  });
}
'''


class PrepareTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="merchant-menu-prepare-test-")
        self.checkout = Path(self.temp.name)
        self.app = self.checkout / "apps/api/src/app.ts"
        self.app.parent.mkdir(parents=True)
        self.app.write_text(APP)
        self.git("init", "--quiet")
        self.git("config", "user.email", "test@example.invalid")
        self.git("config", "user.name", "Fixture")
        self.git("add", ".")
        self.git("commit", "--quiet", "-m", "synthetic test fixture")
        self.source = prepare.manifest()
        # A test-only mock supplies a synthetic commit. CLI has no pin override.
        self.source["upstreamCommit"] = self.git("rev-parse", "HEAD")
        self.source["inputAnchors"] = {"apps/api/src/app.ts": {
            "sha256": hashlib.sha256(APP.encode()).hexdigest(),
            "gitBlobSha": self.git("rev-parse", "HEAD:apps/api/src/app.ts"),
        }}
        self.source["patchedAppSha256"] = hashlib.sha256(prepare.patch_app(APP).encode()).hexdigest()

    def tearDown(self):
        self.temp.cleanup()

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.checkout, text=True).strip()

    def run_mocked(self, apply=False):
        with patch.object(prepare, "manifest", return_value=self.source):
            return prepare.prepare(self.checkout, apply)

    def test_real_pin_rejects_unreviewed_checkout(self):
        with self.assertRaisesRegex(ValueError, "reviewed upstream commit"):
            prepare.prepare(self.checkout, True)
        self.assertEqual(self.git("status", "--porcelain"), "")

    def test_dry_run_and_apply_are_exact_and_do_not_stage_or_commit(self):
        original = self.git("rev-parse", "HEAD")
        plan = self.run_mocked()
        self.assertEqual(self.git("status", "--porcelain"), "")
        self.assertFalse(plan["applied"])
        self.assertFalse(plan["deploys"])
        applied = self.run_mocked(True)
        self.assertEqual(applied["files"], plan["files"])
        self.assertEqual(self.app.read_text(), prepare.patch_app(APP))
        for name in ["contracts.ts", "service.ts", "routes.ts"]:
            self.assertEqual((self.checkout / "apps/api/src/merchant-menu" / name).read_bytes(), (HERE / name).read_bytes())
        self.assertEqual(self.git("rev-parse", "HEAD"), original)
        self.assertEqual(self.git("diff", "--cached", "--name-only"), "")
        self.assertEqual(self.git("diff", "--name-only"), "apps/api/src/app.ts")
        self.assertEqual(len(self.git("ls-files", "--others", "--exclude-standard").splitlines()), 3)
        with self.assertRaisesRegex(ValueError, "clean isolated"):
            self.run_mocked(True)

    def test_dirty_unstaged_staged_and_untracked_are_rejected(self):
        for kind in ["unstaged", "staged", "untracked"]:
            with self.subTest(kind=kind):
                if kind == "untracked":
                    (self.checkout / "unreviewed.txt").write_text("extra")
                else:
                    self.app.write_text(APP + "// changed\n")
                    if kind == "staged":
                        self.git("add", ".")
                with self.assertRaisesRegex(ValueError, "clean isolated"):
                    self.run_mocked(True)
                self.git("reset", "--hard", "--quiet", "HEAD")
                extra = self.checkout / "unreviewed.txt"
                if extra.exists():
                    extra.unlink()

    def test_hash_drift_rejected_before_mutation(self):
        self.source["inputAnchors"]["apps/api/src/app.ts"]["sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "source hash mismatch"):
            self.run_mocked(True)
        self.assertEqual(self.git("status", "--porcelain"), "")

    def test_git_blob_drift_rejected_before_mutation(self):
        self.source["inputAnchors"]["apps/api/src/app.ts"]["gitBlobSha"] = "0" * 40
        with self.assertRaisesRegex(ValueError, "git blob mismatch"):
            self.run_mocked(True)

    def test_overlay_drift_rejected_before_mutation(self):
        self.source["overlaySha256"]["service.ts"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "Candidate checksum changed"):
            self.run_mocked(True)
        self.assertEqual(self.git("status", "--porcelain"), "")

    def test_patched_app_drift_rejected_before_mutation(self):
        self.source["patchedAppSha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "Patched app hash"):
            self.run_mocked(True)

    def test_missing_duplicate_and_reapplied_anchor_rejected(self):
        for source in [APP.replace("app.get", "app.post"), APP + APP, prepare.patch_app(APP)]:
            with self.subTest(source=source[:30]):
                with self.assertRaisesRegex(ValueError, "integration anchors"):
                    prepare.patch_app(source)


if __name__ == "__main__":
    unittest.main()
