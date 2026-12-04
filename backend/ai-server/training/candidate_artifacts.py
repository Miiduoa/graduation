"""Identify a local MLX candidate without claiming model quality or activation.

Hashes bind a later evaluation to the files actually inspected. A Hugging Face
repository name alone is deliberately not treated as an immutable base revision.
This module does not load models, read feedback, or contact any provider.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re


TRAINING_INPUT_MANIFEST = "training_input_manifest.json"
_TRAINING_INPUT_FORMAT = "nuni-mlx-training-input-v1"
_SHA256 = re.compile(r"[a-f0-9]{64}\Z")


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _canonical_sha256(value: object) -> str:
    return hashlib.sha256(
        json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()


def _input_digest(path: Path, *, candidate_root: Path | None = None) -> str:
    if candidate_root is not None:
        # Resolve only after checking the lexical descendants. Otherwise a
        # linked data directory can hide an input outside the candidate.
        if not path.is_relative_to(candidate_root):
            raise ValueError("Training input is outside the candidate directory")
        current = path
        while current != candidate_root:
            if current.is_symlink():
                raise ValueError("Training input cannot use a symbolic link")
            current = current.parent
    if path.is_symlink() or not path.is_file():
        raise ValueError("Training input must be a regular file")
    return file_sha256(path)


def write_training_input_manifest(
    *, adapter_path: Path, model: str, source_sha256: str, data_directory: Path,
    lora_config: Path, command: list[str], native: bool, isolated: bool,
) -> str:
    """Snapshot actual trainer inputs before launch; never overwrite evidence."""
    if adapter_path.is_symlink():
        raise ValueError("Candidate directory cannot be a symbolic link")
    root = adapter_path.resolve()
    paths = {split: data_directory / f"{split}.jsonl" for split in ("train", "valid", "test")}
    paths["lora_config"] = lora_config
    if native:
        paths["native_manifest"] = data_directory / "manifest.json"
    files = {}
    for role, path in paths.items():
        if isolated:
            # Keep the path lexical here to reject linked descendants below.
            path = path.absolute()
            if not path.is_relative_to(adapter_path.absolute()):
                raise ValueError("Training input is outside the candidate directory")
            relative = path.relative_to(adapter_path.absolute())
            checked = root / relative
            files[role] = {"path": relative.as_posix(), "sha256": _input_digest(checked, candidate_root=root)}
        else:
            files[role] = {"path": str(path.absolute()), "sha256": _input_digest(path)}
    identity = {
        "format": _TRAINING_INPUT_FORMAT,
        "model": model,
        "source_data_sha256": source_sha256,
        "native": native,
        "isolated": isolated,
        "command": list(command),
        "files": files,
    }
    manifest = {**identity, "fingerprint": _canonical_sha256(identity)}
    payload = (json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode("utf-8")
    with (root / TRAINING_INPUT_MANIFEST).open("xb") as output:
        output.write(payload)
    digest = hashlib.sha256(payload).hexdigest()
    verify_training_inputs(adapter_path, expected_manifest_sha256=digest)
    return digest


def verify_training_inputs(
    adapter_path: Path, *, expected_manifest_sha256: str | None = None,
    require_isolated: bool = False, expected_model: str | None = None,
    expected_source_sha256: str | None = None,
) -> dict:
    """Recheck the complete expected input set and its prelaunch identity."""
    if adapter_path.is_symlink():
        raise ValueError("Candidate directory cannot be a symbolic link")
    root = adapter_path.resolve()
    manifest_path = root / TRAINING_INPUT_MANIFEST
    if manifest_path.is_symlink() or not manifest_path.is_file():
        raise ValueError("Missing independent training input manifest")
    payload = manifest_path.read_bytes()
    manifest_sha256 = hashlib.sha256(payload).hexdigest()
    if expected_manifest_sha256 is not None and manifest_sha256 != expected_manifest_sha256:
        raise ValueError("Training input manifest changed during the run")
    manifest = json.loads(payload.decode("utf-8"))
    keys = {"format", "model", "source_data_sha256", "native", "isolated", "command", "files", "fingerprint"}
    if not isinstance(manifest, dict) or set(manifest) != keys or manifest["format"] != _TRAINING_INPUT_FORMAT:
        raise ValueError("Unsupported training input manifest")
    if (type(manifest["native"]) is not bool or type(manifest["isolated"]) is not bool or
            not isinstance(manifest["model"], str) or not manifest["model"] or
            not isinstance(manifest["source_data_sha256"], str) or
            not _SHA256.fullmatch(manifest["source_data_sha256"])):
        raise ValueError("Invalid training input metadata")
    identity = {key: value for key, value in manifest.items() if key != "fingerprint"}
    if _canonical_sha256(identity) != manifest["fingerprint"]:
        raise ValueError("Training input manifest fingerprint mismatch")
    if require_isolated and not manifest["isolated"]:
        raise ValueError("Candidate evaluation requires isolated training inputs")
    if expected_model is not None and manifest["model"] != expected_model:
        raise ValueError("Training input model does not match the candidate")
    if expected_source_sha256 is not None and manifest["source_data_sha256"] != expected_source_sha256:
        raise ValueError("Training input source does not match the candidate")
    folder = "distillation_data" if manifest["native"] else "mlx_format"
    expected_paths = {split: f"{folder}/{split}.jsonl" for split in ("train", "valid", "test")}
    expected_paths["lora_config"] = "_mlx_lora_runtime.yaml"
    if manifest["native"]:
        expected_paths["native_manifest"] = f"{folder}/manifest.json"
    files = manifest["files"]
    if not isinstance(files, dict) or set(files) != set(expected_paths):
        raise ValueError("Training input manifest must contain the complete expected file set")
    resolved = {}
    for role, expected in expected_paths.items():
        item = files[role]
        if (not isinstance(item, dict) or set(item) != {"path", "sha256"} or
                not isinstance(item["path"], str) or not isinstance(item["sha256"], str) or
                not _SHA256.fullmatch(item["sha256"])):
            raise ValueError("Invalid training input file record")
        if manifest["isolated"]:
            if item["path"] != expected:
                raise ValueError("Training input path differs from its expected candidate location")
            path = root / expected
        else:
            path = Path(item["path"])
            if not path.is_absolute() or path.name != Path(expected).name:
                raise ValueError("Invalid legacy training input location")
        actual = _input_digest(path, candidate_root=root if manifest["isolated"] else None)
        if actual != item["sha256"]:
            raise ValueError("Training input changed after its prelaunch snapshot")
        resolved[role] = path.resolve()
    if any(resolved[split].parent != resolved["train"].parent for split in ("valid", "test")):
        raise ValueError("Training splits must share the actual trainer data directory")
    command = manifest["command"]
    if not isinstance(command, list) or not command or any(not isinstance(part, str) for part in command):
        raise ValueError("Invalid training command")

    def argument(flag: str) -> str:
        if command.count(flag) != 1 or command.index(flag) + 1 == len(command):
            raise ValueError("Training command is missing an unambiguous input argument")
        return command[command.index(flag) + 1]

    if (argument("--model") != manifest["model"] or
            Path(argument("--data")).resolve() != resolved["train"].parent or
            Path(argument("--adapter-path")).resolve() != root or
            Path(argument("-c")).resolve() != resolved["lora_config"] or
            command.count("--mask-prompt") != int(manifest["native"])):
        raise ValueError("Training command does not match its input snapshot")
    return {"manifest_sha256": manifest_sha256, "fingerprint": manifest["fingerprint"], "files": files}


def base_model_identity(model: str) -> dict:
    """Fingerprint local model/tokenizer files; do not guess a remote revision."""
    root = Path(model)
    if not root.is_dir():
        return {"reference": model, "fingerprint": None, "status": "unresolved_revision"}

    weights = sorted(root.glob("*.safetensors"))
    config = root / "config.json"
    if not config.is_file() or not weights:
        return {"reference": model, "fingerprint": None, "status": "missing_local_checkpoint"}

    # Include tokenizer/config metadata so different chat templates cannot share
    # a supposedly identical evaluation identity. Hash contents, not mtimes.
    files = set(weights)
    for pattern in ("*.json", "*.model", "*.jinja", "merges.txt"):
        files.update(root.glob(pattern))
    hashes = {p.name: file_sha256(p) for p in sorted(files) if p.is_file()}
    return {
        "reference": model,
        "path": str(root.resolve()),
        "files": hashes,
        "fingerprint": _canonical_sha256(hashes),
        "status": "local_files_identified",
    }


def describe_candidate(
    *,
    model: str,
    base_identity: dict,
    source_path: Path,
    source_sha256: str,
    adapter_path: Path,
) -> dict:
    """Check output identity; this is not evidence of optimizer or quality gains."""
    if file_sha256(source_path) != source_sha256:
        raise ValueError("Training source changed during the run")
    if base_model_identity(model) != base_identity:
        raise ValueError("Base checkpoint changed during the run")

    config_path = adapter_path / "adapter_config.json"
    weights_path = adapter_path / "adapters.safetensors"
    for path in (config_path, weights_path):
        if path.is_symlink() or not path.is_file() or path.stat().st_size == 0:
            raise ValueError("Trainer did not produce independent nonempty adapter files")
    config = json.loads(config_path.read_text(encoding="utf-8"))
    if not isinstance(config, dict) or config.get("model") != model:
        raise ValueError("Adapter base model does not match the requested training model")

    training_inputs = verify_training_inputs(
        adapter_path, require_isolated=True, expected_model=model,
        expected_source_sha256=source_sha256,
    )
    artifacts = {p.name: file_sha256(p) for p in (config_path, weights_path)}
    identity = {
        "base_model": base_identity,
        "source_data_sha256": source_sha256,
        "adapter_files": artifacts,
        "training_inputs": training_inputs,
    }
    return {
        "format": "nuni-mlx-candidate-v1",
        **identity,
        "fingerprint": _canonical_sha256(identity),
        "adapter_path": str(adapter_path.resolve()),
        "source_path": str(source_path.resolve()),
        "evaluation_status": "awaiting_evaluation",
        "production_activated": False,
    }


def verify_candidate_artifact(manifest: dict) -> None:
    """Reject changes to base, source, actual training inputs, or adapter files."""
    if manifest.get("format") != "nuni-mlx-candidate-v1":
        raise ValueError("Unsupported candidate manifest")
    supplied_identity = {key: manifest.get(key) for key in (
        "base_model", "source_data_sha256", "adapter_files", "training_inputs",
    )}
    if _canonical_sha256(supplied_identity) != manifest.get("fingerprint"):
        raise ValueError("Candidate manifest fingerprint does not match its identity")
    base_identity = manifest["base_model"]
    current = describe_candidate(
        model=base_identity["reference"],
        base_identity=base_identity,
        source_path=Path(manifest["source_path"]),
        source_sha256=manifest["source_data_sha256"],
        adapter_path=Path(manifest["adapter_path"]),
    )
    if current["fingerprint"] != manifest.get("fingerprint"):
        raise ValueError("Candidate artifact fingerprint no longer matches")
