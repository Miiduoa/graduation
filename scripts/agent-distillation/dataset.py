"""Shared, offline data contract for the small tool-retrieval student.

Targets are assistant-authored synthetic demonstrations, not production traces.
The model only retrieves schemas; no label authorizes or performs an action.
"""
from __future__ import annotations

import hashlib
import json
import math
import re
import unicodedata
from pathlib import Path

LABELS = (
    "coursework", "food_menu", "food_orders", "timetable", "calendar",
    "availability", "campus_map", "transit",
)
FEATURE_VERSION = "nfkc_lower_alnum_char_1_3_binary_l2_v1"


def eligible_question(text: str) -> bool:
    # Keep aligned with toolRetrieval.ts. Mixed negation deliberately abstains;
    # the existing parser/LLM handles it rather than letting a bag of n-grams act.
    return (0 < len(text.encode("utf-16-le")) // 2 <= 1000
            and not any(unicodedata.category(c) in {"Cc", "Cf", "Zl", "Zp"} for c in text)
            and not re.search(r'[「」『』“”"`]|不要|不用|不必|不需要|無須|先別|別幫|不是要|翻譯|這句話|假設|範例|例如', text)
            and not re.search(r"\b(?:don't|do not|no need|translate|example)\b", text, re.I | re.ASCII))


def normalized(text: str) -> str:
    # Unicode category L/N matches the TypeScript runtime's /[\p{L}\p{N}]/u.
    value = unicodedata.normalize("NFKC", text).lower()
    return "".join(c for c in value if unicodedata.category(c)[0] in "LN")


def features(text: str) -> set[str]:
    value = normalized(text)
    return {value[i:i + n] for n in (1, 2, 3) for i in range(len(value) - n + 1)}


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def parse_rows(raw: bytes, split: str, source: str = "dataset") -> list[dict]:
    """Parse the same immutable bytes whose fingerprint identifies training."""
    rows: list[dict] = []
    for number, line in enumerate(raw.decode("utf-8").splitlines(), 1):
        if not line.strip():
            continue
        row = json.loads(line)
        if not isinstance(row, dict):
            raise ValueError(f"{source}:{number}: expected object")
        for key in ("id", "family", "text"):
            if not isinstance(row.get(key), str) or not row[key].strip():
                raise ValueError(f"{source}:{number}: missing {key}")
        if len(row["text"]) > 1000 or not normalized(row["text"]):
            raise ValueError(f"{source}:{number}: invalid text")
        labels = row.get("labels")
        if (not isinstance(labels, list) or any(x not in LABELS for x in labels)
                or len(set(labels)) != len(labels)):
            raise ValueError(f"{source}:{number}: invalid labels")
        if row.get("split") != split:
            raise ValueError(f"{source}:{number}: incorrect split")
        if row.get("provenance") != "assistant-authored-synthetic":
            raise ValueError(f"{source}:{number}: unreviewed provenance")
        rows.append(row)
    if not rows:
        raise ValueError(f"{source}: empty dataset")
    return rows


def load_rows(path: Path, split: str) -> list[dict]:
    return parse_rows(path.read_bytes(), split, path.name)


def validate_partitions(partitions: dict[str, list[dict]]) -> None:
    """Reject reused IDs/text and family leakage, including validation/test."""
    ids: set[str] = set()
    texts: dict[str, str] = {}
    families: dict[str, str] = {}
    for split, rows in partitions.items():
        for row in rows:
            if row["id"] in ids:
                raise ValueError(f"duplicate id: {row['id']}")
            ids.add(row["id"])
            text = normalized(row["text"])
            if text in texts:
                raise ValueError(f"duplicate normalized text: {row['id']}")
            texts[text] = split
            previous = families.setdefault(row["family"], split)
            if previous != split:
                raise ValueError(f"family leaks across splits: {row['family']}")


def label_scores(text: str, model: dict) -> dict[str, float]:
    if not eligible_question(text):
        return {}
    all_features = features(text)
    active = all_features.intersection(model["vocabulary"])
    if (len(active) < 2 or not all_features or
            len(active) / len(all_features) < model["minimumCoverage"]):
        return {}
    scale = 1 / math.sqrt(len(active))
    result = {}
    for label in model["labels"]:
        if not 0 <= label["threshold"] <= 1:
            continue
        value = label["bias"] + math.fsum(label["weights"].get(f, 0) for f in sorted(active)) * scale
        result[label["id"]] = 1 / (1 + math.exp(-max(-40, min(40, value))))
    return result


def predict(text: str, model: dict) -> list[str]:
    scores = label_scores(text, model)
    selected = [(label["id"], scores.get(label["id"], -1)) for label in model["labels"]
                if scores.get(label["id"], -1) >= label["threshold"]]
    selected.sort(key=lambda item: (-item[1], item[0]))
    return [label for label, _ in selected[:model["maxLabels"]]]
