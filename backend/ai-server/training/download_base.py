"""Download or verify the exact public Qwen3-0.6B snapshot used by CPU runs.

The eight files, byte counts, and SHA-256 values below identify revision
c1899de289a04d12100db370d81485cdf75e47ca of Qwen/Qwen3-0.6B. The weight hash
also matches that revision's Hugging Face LFS metadata. No credentials,
remote Python code, mutable branch names, or inference API are needed.

Usage: python -m training.download_base --output /absolute/path/to/base
Existing snapshots are verified and never refreshed or overwritten.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
import urllib.request


REPOSITORY = "Qwen/Qwen3-0.6B"
REVISION = "c1899de289a04d12100db370d81485cdf75e47ca"
BASE_FILES = {
    "LICENSE": {
        "sha256": "832dd9e00a68dd83b3c3fb9f5588dad7dcf337a0db50f7d9483f310cd292e92e",
        "bytes": 11343,
    },
    "config.json": {
        "sha256": "660db3b73d788119c04535e48cf9be5f55bc3100841a718637ae695b442f27dd",
        "bytes": 726,
    },
    "generation_config.json": {
        "sha256": "2325da0f15bb848e018c5ae071b7943332e9f871d6b60e2ed22ca97d4cb993d2",
        "bytes": 239,
    },
    "merges.txt": {
        "sha256": "8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5",
        "bytes": 1671853,
    },
    "model.safetensors": {
        "sha256": "f47f71177f32bcd101b7573ec9171e6a57f4f4d31148d38e382306f42996874b",
        "bytes": 1503300328,
    },
    "tokenizer.json": {
        "sha256": "aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4",
        "bytes": 11422654,
    },
    "tokenizer_config.json": {
        "sha256": "d5d09f07b48c3086c508b30d1c9114bd1189145b74e982a265350c923acd8101",
        "bytes": 9732,
    },
    "vocab.json": {
        "sha256": "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910",
        "bytes": 2776833,
    },
}
MANIFEST = "download_manifest.json"


def manifest_bytes() -> bytes:
    """Reproduce the original download manifest byte for byte."""
    value = {"repository": REPOSITORY, "revision": REVISION, "files": BASE_FILES}
    return (json.dumps(value, indent=2) + "\n").encode("utf-8")


def verify_snapshot(output: Path) -> dict:
    """Verify pinned bytes independently of any mutable local manifest."""
    if output.is_symlink() or not output.is_dir():
        raise ValueError("Expected an unlinked snapshot directory")
    if {entry.name for entry in output.iterdir()} != {*BASE_FILES, MANIFEST}:
        raise ValueError("Snapshot inventory differs from the pinned eight-file snapshot")
    manifest_path = output / MANIFEST
    if manifest_path.is_symlink() or not manifest_path.is_file() or manifest_path.read_bytes() != manifest_bytes():
        raise ValueError("Snapshot download manifest differs from the pinned snapshot")
    for name, expected in BASE_FILES.items():
        path = output / name
        if path.is_symlink() or not path.is_file() or path.stat().st_size != expected["bytes"]:
            raise ValueError(f"Snapshot file size or type differs: {name}")
        digest = hashlib.sha256()
        with path.open("rb") as source:
            for chunk in iter(lambda: source.read(8 * 1024 * 1024), b""):
                digest.update(chunk)
        if digest.hexdigest() != expected["sha256"]:
            raise ValueError(f"Snapshot SHA-256 differs: {name}")
    return {"repository": REPOSITORY, "revision": REVISION,
            "files": len(BASE_FILES), "bytes": sum(info["bytes"] for info in BASE_FILES.values()),
            "download_manifest_sha256": hashlib.sha256(manifest_bytes()).hexdigest()}


def _copy_verified(response, path: Path, expected: dict) -> None:
    digest, count = hashlib.sha256(), 0
    with path.open("xb") as target:
        for chunk in iter(lambda: response.read(8 * 1024 * 1024), b""):
            count += len(chunk)
            if count > expected["bytes"]:
                raise ValueError(f"Download exceeds the pinned byte count: {path.name}")
            digest.update(chunk)
            target.write(chunk)
    if count != expected["bytes"] or digest.hexdigest() != expected["sha256"]:
        raise ValueError(f"Download byte count or SHA-256 differs: {path.name}")


def download_snapshot(output: Path, *, opener=None) -> dict:
    """Only publish a complete verified snapshot; clean failed staging data."""
    output = output.absolute()
    if output.exists() or output.is_symlink():
        return {**verify_snapshot(output), "downloaded": False}
    opener = opener or urllib.request.urlopen
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix=f".{output.name}-download-", dir=output.parent))
    try:
        for name, expected in BASE_FILES.items():
            url = f"https://huggingface.co/{REPOSITORY}/resolve/{REVISION}/{name}"
            request = urllib.request.Request(url, headers={"User-Agent": "nuni-pinned-base-download/1"})
            with opener(request, timeout=60) as response:
                _copy_verified(response, temporary / name, expected)
            print(json.dumps({"event": "base_file_verified", "name": name, **expected}), flush=True)
        (temporary / MANIFEST).write_bytes(manifest_bytes())
        result = verify_snapshot(temporary)
        if output.exists() or output.is_symlink():
            raise FileExistsError("Output appeared during download; refusing to replace it")
        temporary.rename(output)
        return {**result, "downloaded": True}
    finally:
        if temporary.exists():
            shutil.rmtree(temporary)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    try:
        result = verify_snapshot(args.output) if args.verify_only else download_snapshot(args.output)
    except (OSError, ValueError) as exc:
        parser.exit(2, f"Pinned base rejected: {exc}\n")
    print(json.dumps({"event": "base_snapshot_verified", **result}), flush=True)


if __name__ == "__main__":
    main()
