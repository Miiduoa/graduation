"""Download or verify the exact public SmolLM2-1.7B-Instruct snapshot used by CPU runs.

The eight files, byte counts, and SHA-256 values below identify revision
31b70e2e869a7173562077fd711b654946d38674 of HuggingFaceTB/SmolLM2-1.7B-Instruct.
The weight hash was computed 2026-12-10 from a complete 3,422,777,952-byte
download (small files re-verified the same day). No credentials,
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


REPOSITORY = "HuggingFaceTB/SmolLM2-1.7B-Instruct"
REVISION = "31b70e2e869a7173562077fd711b654946d38674"
BASE_FILES = {
    "config.json": {
        "sha256": "994f50b16abb4ae00880baefe03c10260b5bd608d2bf586f7056ca05a534feea",
        "bytes": 908,
    },
    "generation_config.json": {
        "sha256": "87b916edaaab66b3899b9d0dd0752727dff6666686da0504d89ae0a6e055a013",
        "bytes": 132,
    },
    "merges.txt": {
        "sha256": "0b54e8aa4e53d5383e2e4bc635a56b43f9647f7b13832d5d9ecd8f82dac4f510",
        "bytes": 466391,
    },
    "model.safetensors": {
        "sha256": "f55217be716b6a997b97b9d8d7eb6fad02e00858f5010ec24f64603c3a98a0e8",
        "bytes": 3422777952,
    },
    "special_tokens_map.json": {
        "sha256": "2b7379f3ae813529281a5c602bc5a11c1d4e0a99107aaa597fe936c1e813ca52",
        "bytes": 655,
    },
    "tokenizer.json": {
        "sha256": "9ca9acddb6525a194ec8ac7a87f24fbba7232a9a15ffa1af0c1224fcd888e47c",
        "bytes": 2104556,
    },
    "tokenizer_config.json": {
        "sha256": "4ec77d44f62efeb38d7e044a1db318f6a939438425312dfa333b8382dbad98df",
        "bytes": 3764,
    },
    "vocab.json": {
        "sha256": "82b84012e3add4d01d12ba14442026e49b8cbbaead1f79ecf3d919784f82dc79",
        "bytes": 800662,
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
