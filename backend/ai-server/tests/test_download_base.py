"""Offline integrity tests for the immutable public model downloader."""
from contextlib import redirect_stdout
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from training import download_base


class PinnedBaseDownloadTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.output = self.root / "base"
        self.payloads = {"config.json": b'{"model_type":"test"}\n', "model.safetensors": b"test weights"}
        self.pins = {name: {"sha256": hashlib.sha256(value).hexdigest(), "bytes": len(value)}
                     for name, value in self.payloads.items()}
        self.pin_patch = mock.patch.object(download_base, "BASE_FILES", self.pins)
        self.pin_patch.start()
        self.addCleanup(self.pin_patch.stop)

    def opener(self, request, *, timeout):
        self.assertEqual(timeout, 60)
        self.assertIn(f"/resolve/{download_base.REVISION}/", request.full_url)
        self.assertTrue(request.full_url.startswith(f"https://huggingface.co/{download_base.REPOSITORY}/"))
        return io.BytesIO(self.payloads[request.full_url.rsplit("/", 1)[1]])

    def download(self, opener=None):
        with redirect_stdout(io.StringIO()):
            return download_base.download_snapshot(self.output, opener=opener or self.opener)

    def test_manifest_is_stable_and_download_is_verified_before_reuse(self):
        result = self.download()
        self.assertTrue(result["downloaded"])
        self.assertEqual(result["revision"], download_base.REVISION)
        self.assertEqual((self.output / download_base.MANIFEST).read_bytes(), download_base.manifest_bytes())
        manifest = json.loads(download_base.manifest_bytes())
        self.assertEqual(manifest["files"], self.pins)
        failing_opener = mock.Mock(side_effect=AssertionError("Verified existing model must not make network requests"))
        self.assertFalse(self.download(failing_opener)["downloaded"])
        failing_opener.assert_not_called()

    def test_corrupt_or_oversized_download_is_not_published(self):
        for payload in (b"wrong hash!", b"a" * 100):
            with self.subTest(payload=payload):
                with self.assertRaisesRegex(ValueError, "byte count|SHA-256"):
                    self.download(lambda *args, **kwargs: io.BytesIO(payload))
                self.assertFalse(self.output.exists())
                self.assertEqual(list(self.root.iterdir()), [])

    def test_existing_corrupt_model_is_rejected_without_overwrite(self):
        self.download()
        path = self.output / "model.safetensors"
        path.write_bytes(b"evil weights")
        opener = mock.Mock(side_effect=AssertionError("Must not fetch to repair corruption silently"))
        with self.assertRaisesRegex(ValueError, "size|SHA-256"):
            self.download(opener)
        self.assertEqual(path.read_bytes(), b"evil weights")
        opener.assert_not_called()

    def test_locally_rehashed_manifest_cannot_redefine_trusted_base(self):
        self.download()
        (self.output / "model.safetensors").write_bytes(b"fake weights")
        manifest = json.loads(download_base.manifest_bytes())
        manifest["files"]["model.safetensors"]["sha256"] = hashlib.sha256(b"fake weights").hexdigest()
        (self.output / download_base.MANIFEST).write_text(json.dumps(manifest, indent=2) + "\n")
        with self.assertRaisesRegex(ValueError, "manifest"):
            download_base.verify_snapshot(self.output)

    def test_extra_file_and_symbolic_links_are_rejected(self):
        self.download()
        extra = self.output / "modeling_remote.py"
        extra.write_text("unused = True\n")
        with self.assertRaisesRegex(ValueError, "inventory"):
            download_base.verify_snapshot(self.output)
        extra.unlink()
        original = self.output / "model.safetensors"
        outside = self.root / "weights"
        original.rename(outside)
        original.symlink_to(outside)
        with self.assertRaisesRegex(ValueError, "type"):
            download_base.verify_snapshot(self.output)


if __name__ == "__main__":
    unittest.main()
