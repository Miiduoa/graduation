"""Download or verify the immutable Qwen3-1.7B teacher. No inference is performed."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import urllib.request

SERVER = Path(__file__).resolve().parents[4] / "backend" / "ai-server"
sys.path.insert(0, str(SERVER))
from training import download_base, torch_distill  # noqa: E402

REPOSITORY = "Qwen/Qwen3-1.7B"
REVISION = "70d244cc86ccca08cf5af4e1e306ecf908b1ad5e"
# These files (including the chat template) match the pinned student's bytes.
SHARED_FILES = ("LICENSE", "generation_config.json", "merges.txt", "tokenizer.json", "tokenizer_config.json", "vocab.json")
FILES = {
    **{name: download_base.BASE_FILES[name] for name in SHARED_FILES},
    "config.json": {"bytes": 726, "sha256": "1ddb5b89ebc90dcb417a45c213d818577e65976454d29385c8f6140771d95197"},
    "model.safetensors.index.json": {"bytes": 25605, "sha256": "0d660e94b165eb912669a5249dff44b83188c4777a07ddb9611fb78d91b0578d"},
    "model-00001-of-00002.safetensors": {
        "bytes": 3441185608, "sha256": "169ad53ec313c3a34b06c0809216e4fc072cce444a5d4ff2b59690d064130ed5",
    },
    "model-00002-of-00002.safetensors": {
        "bytes": 622329984, "sha256": "912becff8d60672aa8628ef08c05898d9adf17c2ad4ae3caf99b065622fdeff9",
    },
}


def manifest_bytes():
    value = {"repository": REPOSITORY, "revision": REVISION, "files": FILES}
    return (json.dumps(value, indent=2, sort_keys=True) + "\n").encode("utf-8")


def verify_snapshot(model_dir: Path) -> dict:
    """Return the same identity schema as the student's unsharded identify_base."""
    if model_dir.is_symlink() or not model_dir.is_dir():
        raise ValueError("Expected an unlinked teacher snapshot directory")
    if {p.name for p in model_dir.iterdir()} != {*FILES, download_base.MANIFEST}:
        raise ValueError("Teacher snapshot inventory differs from the pinned revision")
    manifest = torch_distill.checked_file(model_dir, download_base.MANIFEST)
    raw = manifest_bytes()
    if manifest.read_bytes() != raw:
        raise ValueError("Teacher download manifest changed")
    for name, expected in FILES.items():
        path = torch_distill.checked_file(model_dir, name)
        if path.stat().st_size != expected["bytes"] or torch_distill.sha_file(path) != expected["sha256"]:
            raise ValueError(f"Incorrect size or digest for teacher file {name}")
    manifest_entry = {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
    return torch_distill.with_fingerprint({
        "repository": REPOSITORY, "revision": REVISION, "files": {**FILES, download_base.MANIFEST: manifest_entry},
    })


def download(output: Path) -> dict:
    if output.exists() or output.is_symlink():
        return verify_snapshot(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent, prefix=".teacher-download-") as parent:
        staged = Path(parent) / "snapshot"
        staged.mkdir()
        for name, expected in FILES.items():
            url = f"https://huggingface.co/{REPOSITORY}/resolve/{REVISION}/{name}"
            with urllib.request.urlopen(url, timeout=120) as source:
                download_base._copy_verified(source, staged / name, expected)
        (staged / download_base.MANIFEST).write_bytes(manifest_bytes())
        identity = verify_snapshot(staged)
        if output.exists() or output.is_symlink():
            raise FileExistsError(f"Teacher snapshot already exists at {output}")
        staged.rename(output)
        return identity


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    print(json.dumps((verify_snapshot if args.verify_only else download)(args.output), indent=2, sort_keys=True))
