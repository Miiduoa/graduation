"""Fetch pinned MLX weights into an experiment directory and verify the source objects."""

import argparse
import hashlib
import json
import os
import subprocess
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

MODELS = {
    "student": ("mlx-community/Qwen3-0.6B-4bit", "73e3e38d981303bc594367cd910ea6eb48349da8"),
    "teacher": ("mlx-community/Qwen3-4B-4bit", "4dcb3d101c2a062e5c1d4bb173588c54ea6c4d25"),
}


def digest(path, algorithm, prefix=b""):
    hasher = hashlib.new(algorithm, prefix)
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(4 * 1024 * 1024), b""):
            hasher.update(block)
    return hasher.hexdigest()


def fetch(root, name, repo, revision):
    folder = root / name
    folder.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(f"https://huggingface.co/api/models/{repo}/tree/{revision}", timeout=45) as response:
        entries = json.load(response)
    files = {}
    for entry in entries:
        filename = entry["path"]
        if filename != Path(filename).name or not filename.endswith((".json", ".txt", ".safetensors")):
            continue
        path = folder / filename
        size = entry["size"]
        if not path.exists():
            tmp = path.with_suffix(path.suffix + ".download")
            subprocess.run(["curl", "--fail", "--silent", "--show-error", "--location",
                            "--retry", "4", "--continue-at", "-", "--output", str(tmp),
                            f"https://huggingface.co/{repo}/resolve/{revision}/{filename}"], check=True)
            source = tmp
        else:
            source = path
        if source.stat().st_size != size:
            raise ValueError(f"size mismatch for {source}")
        sha256 = digest(source, "sha256")
        if "lfs" in entry:
            matches = sha256 == entry["lfs"]["oid"]
        else:
            matches = digest(source, "sha1", f"blob {size}\0".encode()) == entry["oid"]
        if not matches:
            raise ValueError(f"source object mismatch for {source}")
        if source != path:
            os.replace(source, path)
        files[filename] = "sha256:" + sha256
        print(name, filename, size, flush=True)
    if "model.safetensors" not in files or "tokenizer.json" not in files:
        raise ValueError(f"incomplete model {repo}")
    return {"repo": repo, "revision": revision, "files": files}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--student-only", action="store_true", help="Fetch only the base needed for inference")
    args = parser.parse_args()
    root = args.directory
    names = ("student",) if args.student_only else MODELS
    with ThreadPoolExecutor(max_workers=2) as executor:
        jobs = {name: executor.submit(fetch, root, name, *MODELS[name]) for name in names}
        receipt = {name: job.result() for name, job in jobs.items()}
    filename = "student-model.json" if args.student_only else "models.json"
    (root / filename).write_text(json.dumps(receipt, indent=2) + "\n")
