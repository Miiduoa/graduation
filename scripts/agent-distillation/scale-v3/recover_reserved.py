"""Recover the original reserved48 data bytes without recreating its manifest.

Run from the repository root:
    python scripts/agent-distillation/scale-v3/recover_reserved.py \
        --output-dir /absolute/path/to/new-reserved48-recovery

The original 96-row data and manifest, and the recovered 48-row output, must
match their fixed SHA-256 values. Only row IDs determine membership; original
line bytes and order are preserved. No questions, answers, or generated model
outputs are printed. The receipt is not an evaluation manifest or acceptance.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path


SOURCE_DATA_SHA256 = "904548475e7d1431fd09789939ae9c383c380ae28ecba967eb18dd648a36a7ef"
SOURCE_MANIFEST_SHA256 = "5e83036cc632c65c93ca7dc4045c0df8325ac1b91757126af72fab6177c2918f"
RESERVED_DATA_SHA256 = "d41da61b93f21ae534f5d45cc77281d59c3feba3274170c0621fd46349f1ce87"
MISSING_RESERVED_MANIFEST_SHA256 = "f8f46997abdb94838f94210f8689f62dd4e26345c77b83b6b254e6a0ceba445b"
DATA_FILE = "reserved48.jsonl"
RECEIPT_FILE = "data-recovery.json"
SOURCE_DIRECTORY = Path(__file__).resolve().parent.parent / "scale-v2"


def _digest(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def _pinned_bytes(path: Path, expected: str, label: str) -> bytes:
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"{label} must be a regular, unlinked file")
    payload = path.read_bytes()
    if _digest(payload) != expected:
        raise ValueError(f"{label} SHA-256 differs from the original frozen source")
    return payload


def recover_reserved(source_data: Path, source_manifest: Path, output_dir: Path) -> dict:
    """Write only exact recovered data and a non-acceptance receipt to a new dir."""
    raw = _pinned_bytes(source_data, SOURCE_DATA_SHA256, "Source data")
    manifest_raw = _pinned_bytes(source_manifest, SOURCE_MANIFEST_SHA256, "Source manifest")
    metadata = json.loads(manifest_raw)
    primary_ids = metadata.get("primaryCaseIds")
    if (metadata.get("sha256") != SOURCE_DATA_SHA256
            or metadata.get("dataFile") != "heldout.jsonl"
            or metadata.get("rows") != 96
            or metadata.get("frozenBeforeTraining") is not True
            or metadata.get("realUserData") is not False
            or not isinstance(primary_ids, list)
            or len(primary_ids) != 48
            or any(not isinstance(value, str) or not value for value in primary_ids)
            or len(set(primary_ids)) != 48):
        raise ValueError("Original source metadata or primary ID inventory is invalid")

    primary = set(primary_ids)
    seen, selected = set(), []
    for line in raw.splitlines(keepends=True):
        row = json.loads(line)
        case_id = row.get("id") if isinstance(row, dict) else None
        if not isinstance(case_id, str) or not case_id or case_id in seen:
            raise ValueError("Original data must have unique string row IDs")
        seen.add(case_id)
        if case_id not in primary:
            selected.append(line)
    if len(seen) != 96 or not primary.issubset(seen) or len(selected) != 48:
        raise ValueError("Original source and reserved ID counts differ")
    recovered = b"".join(selected)
    if _digest(recovered) != RESERVED_DATA_SHA256:
        raise ValueError("Recovered data SHA-256 differs from the original reserved48 freeze")

    receipt = {
        "format": "nuni-reserved48-data-recovery-v1",
        "sourceDataSha256": SOURCE_DATA_SHA256,
        "sourceManifestSha256": SOURCE_MANIFEST_SHA256,
        "derivation": "Preserve original JSONL line bytes and order; exclude original primaryCaseIds.",
        "outputFile": DATA_FILE,
        "outputSha256": RESERVED_DATA_SHA256,
        "outputBytes": len(recovered),
        "outputRows": len(selected),
        "exactOutputMatch": True,
        "questionOrAnswerContentsDisclosed": False,
        "newCasesAuthored": False,
        "isEvaluationManifest": False,
        "originalReservedManifestRecovered": False,
        "expectedOriginalReservedManifestSha256": MISSING_RESERVED_MANIFEST_SHA256,
        "evaluationExecuted": False,
        "acceptanceStatus": "blocked-pending-original-manifest-recovery",
    }
    receipt_bytes = (json.dumps(receipt, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    # mkdir and exclusive file opens refuse existing files, directories and
    # symlink destinations. Never use rename over a caller's existing folder.
    output_dir.mkdir(parents=True, exist_ok=False)
    with (output_dir / DATA_FILE).open("xb") as stream:
        stream.write(recovered)
    with (output_dir / RECEIPT_FILE).open("xb") as stream:
        stream.write(receipt_bytes)
    return receipt


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-data", type=Path, default=SOURCE_DIRECTORY / "heldout.jsonl")
    parser.add_argument("--source-manifest", type=Path, default=SOURCE_DIRECTORY / "heldout-manifest.json")
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()
    try:
        receipt = recover_reserved(args.source_data, args.source_manifest, args.output_dir)
    except (OSError, ValueError) as exc:
        parser.exit(2, f"Reserved48 recovery refused: {exc}\n")
    print(json.dumps(receipt, ensure_ascii=False))


if __name__ == "__main__":
    main()
