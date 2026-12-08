"""Merge teacher outputs into the frozen retrieval-v5 dataset files.

Three subcommands, all offline and deterministic:

  heldout  POOL LABEL_DIR OUT_DIR            -> heldout.jsonl + heldout-manifest.json
  corpus   CORPUS LABEL_DIR HELDOUT OUT_DIR  -> data/train.jsonl, data/validation.jsonl,
                                                data/manifest.json
  personas --shift-pool POOL --shift-labels DIR --train-pool POOL --train-labels DIR
           --heldout HELDOUT --out-dir OUT_DIR [--exclude FILE ...]
                                             -> data/shift.jsonl, data/train-personas.jsonl,
                                                data/personas-manifest.json

The acceptance set is frozen first. Training and development rows whose normalized
text equals an acceptance row are removed, never the other way round. No row text
is printed.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

from router_features import ACTIONS, SOURCES

PROVENANCE = "assistant-teacher-synthetic"
OWNER_PROVENANCE = "owner-authored-suite"


def normalized(text: str) -> str:
    import unicodedata
    value = unicodedata.normalize("NFKC", text).lower()
    return "".join(c for c in value if unicodedata.category(c)[0] in "LN")


def sha256(path: Path) -> str:
    return "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def write_jsonl(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n" for row in rows),
                    encoding="utf-8")


def load_votes(label_dir: Path, teachers: tuple[str, ...]) -> dict[str, dict[int, dict]]:
    """Read every validated `<TEACHER>-NNN.labels.jsonl` file; later duplicates are rejected."""
    votes: dict[str, dict[int, dict]] = {teacher: {} for teacher in teachers}
    for teacher in teachers:
        for path in sorted(label_dir.glob(f"{teacher}-[0-9][0-9][0-9].labels.jsonl")):
            for row in read_jsonl(path):
                if set(row) != {"i", "d", "m", "a"}:
                    raise ValueError(f"{path.name}: unexpected keys")
                if row["i"] in votes[teacher]:
                    raise ValueError(f"{path.name}: duplicate id {row['i']}")
                if any(x not in SOURCES for x in row["d"] + row["m"]) or set(row["d"]) & set(row["m"]):
                    raise ValueError(f"{path.name}: invalid sources for id {row['i']}")
                if row["a"] not in ACTIONS:
                    raise ValueError(f"{path.name}: invalid action for id {row['i']}")
                votes[teacher][row["i"]] = {"d": sorted(row["d"]), "m": sorted(row["m"]), "a": row["a"]}
    return votes


def vote_value(vote: dict, source: str) -> float:
    return 1.0 if source in vote["d"] else 0.5 if source in vote["m"] else 0.0


def majority_action(actions: list[str]) -> str:
    counts = Counter(actions)
    best, count = counts.most_common(1)[0]
    return best if count * 2 > len(actions) else "none"


def build_heldout(args) -> int:
    pool = read_jsonl(args.pool)
    teachers = ("A", "B", "C")
    votes = load_votes(args.label_dir, teachers)
    rows, incomplete = [], 0
    for item in pool:
        row_votes = [votes[t].get(item["i"]) for t in teachers]
        if any(v is None for v in row_votes):
            incomplete += 1
            continue
        required = [s for s in SOURCES if sum(s in v["d"] for v in row_votes) >= 2]
        supported = [s for s in SOURCES if any(s in v["d"] or s in v["m"] for v in row_votes)]
        row = {
            "id": f"hold5-{len(rows) + 1:04d}",
            "text": item["t"],
            "subset": item["subset"],
            "required": required,
            "optional": [s for s in supported if s not in required],
            "action": majority_action([v["a"] for v in row_votes]),
            "teachers": {t: v for t, v in zip(teachers, row_votes)},
            "provenance": PROVENANCE if item["subset"] == "personas" else OWNER_PROVENANCE,
            "split": "heldout",
        }
        if item["subset"] == "personas":
            # One persona wrote about ten messages; evaluation resamples whole personas.
            row["scenario"] = item.get("batch", "")
            row["persona"] = item.get("persona", "")
            row["moment"] = item.get("moment", "")
        if item["subset"] == "owner-cases":
            row["owner"] = {"intent": item.get("ownerIntent", ""), "tool": item.get("ownerTool", ""),
                            "category": item.get("ownerCategory", ""), "role": item.get("ownerRole", "")}
        rows.append(row)
    out = args.out_dir / "heldout.jsonl"
    write_jsonl(out, rows)
    exact = sum(len({json.dumps(sorted(v["d"])) for v in row["teachers"].values()}) == 1 for row in rows)
    manifest = {
        "format": "nuni-retrieval-v5-heldout-v1",
        "rows": len(rows),
        "subsets": dict(Counter(row["subset"] for row in rows)),
        "droppedWithoutThreeTeachers": incomplete,
        "heldoutSha256": sha256(out),
        "gold": "required = at least two of three independent teachers marked the source definite; "
                "optional = any other teacher support; everything else is unwanted",
        "teacherExactAgreementOnDefiniteSets": round(exact / max(1, len(rows)), 4),
        "requiredSourceCounts": dict(Counter(s for row in rows for s in row["required"])),
        "rowsWithoutRequiredSource": sum(not row["required"] for row in rows),
        "usedForTrainingOrSelection": False,
    }
    (args.out_dir / "heldout-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
                                                         encoding="utf-8")
    print(json.dumps({k: manifest[k] for k in ("rows", "subsets", "droppedWithoutThreeTeachers", "heldoutSha256",
                                                 "teacherExactAgreementOnDefiniteSets")}, ensure_ascii=False))
    return 0


def build_corpus(args) -> int:
    corpus = read_jsonl(args.corpus)
    teachers = ("A", "B")
    votes = load_votes(args.label_dir, teachers)
    heldout_keys = {normalized(row["text"]) for row in read_jsonl(args.heldout)}
    splits: dict[str, list[dict]] = {"train": [], "validation": []}
    dropped = Counter()
    agreement = Counter()
    for item in corpus:
        if normalized(item["t"]) in heldout_keys:
            dropped["equalsHeldoutText"] += 1
            continue
        row_votes = {t: votes[t].get(item["i"]) for t in teachers}
        present = {t: v for t, v in row_votes.items() if v is not None}
        if not present:
            dropped["noIndependentTeacher"] += 1
            continue
        author = {"d": [s for s in item["gen_n"] if s in SOURCES], "m": [], "a": item["gen_a"]}
        voters = [author, *present.values()]
        soft = {}
        for source in SOURCES:
            value = sum(vote_value(v, source) for v in voters) / len(voters)
            if value > 0:
                soft[source] = round(value, 4)
        if len(present) == 2:
            agreement["definiteSetsEqual" if present["A"]["d"] == present["B"]["d"] else "definiteSetsDiffer"] += 1
        row = {
            "id": f"kd5-{item['i']:05d}",
            "text": item["t"],
            "split": item["split"],
            "family": item["batch"],
            "soft": soft,
            "action": majority_action([v["a"] for v in voters]),
            "author": {"d": author["d"], "a": author["a"]},
            "teachers": present,
            "provenance": PROVENANCE,
        }
        splits[item["split"]].append(row)
    data_dir = args.out_dir / "data"
    for split, rows in splits.items():
        write_jsonl(data_dir / f"{split}.jsonl", rows)
    families = {split: {row["family"] for row in rows} for split, rows in splits.items()}
    if families["train"] & families["validation"]:
        # Contrast batches are split by contrast group, every other batch is one family.
        shared = sorted(f for f in families["train"] & families["validation"] if not f.startswith("contrast-"))
        if shared:
            raise ValueError(f"family leaks across splits: {shared[:5]}")
    manifest = {
        "format": "nuni-retrieval-v5-corpus-v1",
        "provenance": PROVENANCE,
        "softTargets": "mean vote of the authoring teacher (1 per intended source) and up to two independent "
                       "labelling teachers (definite = 1, maybe = 0.5)",
        "trainRows": len(splits["train"]),
        "validationRows": len(splits["validation"]),
        "trainSha256": sha256(data_dir / "train.jsonl"),
        "validationSha256": sha256(data_dir / "validation.jsonl"),
        "dropped": dict(dropped),
        "independentTeacherAgreement": dict(agreement),
        "rowsWithOneIndependentTeacher": sum(len(row["teachers"]) == 1 for rows in splits.values() for row in rows),
        "sourceMass": {split: {s: round(sum(row["soft"].get(s, 0) for row in rows), 1) for s in SOURCES}
                       for split, rows in splits.items()},
        "heldoutSha256": sha256(args.heldout),
    }
    (data_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: manifest[k] for k in ("trainRows", "validationRows", "dropped", "independentTeacherAgreement",
                                                 "rowsWithOneIndependentTeacher")}, ensure_ascii=False))
    return 0


def persona_rows(pool: Path, label_dir: Path, prefix: str, split: str, excluded: set[str], dropped: Counter):
    """Rows of one persona pool with the votes of its three independent labelling teachers."""
    teachers = ("A", "B", "C")
    votes = load_votes(label_dir, teachers)
    rows = []
    for item in read_jsonl(pool):
        key = normalized(item["t"])
        if key in excluded:
            dropped[split + "EqualsFrozenText"] += 1
            continue
        row_votes = [votes[t].get(item["i"]) for t in teachers]
        if any(v is None for v in row_votes):
            dropped[split + "WithoutThreeTeachers"] += 1
            continue
        excluded.add(key)
        soft = {}
        for source in SOURCES:
            value = sum(vote_value(v, source) for v in row_votes) / len(row_votes)
            if value > 0:
                soft[source] = round(value, 4)
        required = [s for s in SOURCES if sum(s in v["d"] for v in row_votes) >= 2]
        rows.append({
            "id": f"{prefix}-{item['i']:05d}",
            "text": item["t"],
            "split": split,
            "subset": "personas",
            "family": item["batch"],
            # One persona wrote about ten messages; evaluation resamples whole personas.
            "scenario": item["batch"],
            "persona": item.get("persona", ""),
            "moment": item.get("moment", ""),
            "soft": soft,
            "required": required,
            "optional": [s for s in soft if s not in required],
            "action": majority_action([v["a"] for v in row_votes]),
            "teachers": {t: v for t, v in zip(teachers, row_votes)},
            "provenance": PROVENANCE,
        })
    return rows


def build_personas(args) -> int:
    """Persona messages from new scenario settings: one pool calibrates (shift), the other trains."""
    excluded = {normalized(row["text"]) for path in [args.heldout, *args.exclude] for row in read_jsonl(path)}
    dropped = Counter()
    # The shift set is fixed first; a training row that repeats one of its texts is dropped.
    splits = {"shift": persona_rows(args.shift_pool, args.shift_labels, "dev5", "shift", excluded, dropped),
              "train": persona_rows(args.train_pool, args.train_labels, "per5", "train", excluded, dropped)}
    scenarios = {split: sorted({row["scenario"] for row in rows}) for split, rows in splits.items()}
    if set(scenarios["shift"]) & set(scenarios["train"]):
        raise ValueError("a scenario batch is in both the shift and the training pool")
    data_dir = args.out_dir / "data"
    files = {"shift": data_dir / "shift.jsonl", "train": data_dir / "train-personas.jsonl"}
    for split, rows in splits.items():
        write_jsonl(files[split], rows)
    exact = {split: round(sum(len({json.dumps(v["d"]) for v in row["teachers"].values()}) == 1 for row in rows)
                          / max(1, len(rows)), 4) for split, rows in splits.items()}
    manifest = {
        "format": "nuni-retrieval-v5-personas-v2",
        "provenance": PROVENANCE,
        "process": "the persona prompt of the acceptance set with new scenario settings, written without router "
                   "labels in view, then three independent labelling passes",
        "softTargets": "mean vote of three independent labelling teachers (definite = 1, maybe = 0.5)",
        "gold": "as the acceptance set: required = at least two of three teachers marked the source definite; "
                "optional = any other teacher support",
        "use": "shift.jsonl is never trained on and calibrates the operating point; train-personas.jsonl is "
               "training data; no scenario setting is shared between them or with the acceptance set",
        "scenarios": {split: len(names) for split, names in scenarios.items()},
        "shiftRows": len(splits["shift"]),
        "trainRows": len(splits["train"]),
        "shiftSha256": sha256(files["shift"]),
        "trainSha256": sha256(files["train"]),
        "dropped": dict(dropped),
        "teacherExactAgreementOnDefiniteSets": exact,
        "rowsWithoutRequiredSource": {split: sum(not row["required"] for row in rows) for split, rows in splits.items()},
        "rowsWithoutAnySource": {split: sum(not row["soft"] for row in rows) for split, rows in splits.items()},
        "requiredSourceCounts": {split: dict(Counter(s for row in rows for s in row["required"]))
                                 for split, rows in splits.items()},
        "heldoutSha256": sha256(args.heldout),
    }
    (data_dir / "personas-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
                                                     encoding="utf-8")
    print(json.dumps({k: manifest[k] for k in ("scenarios", "shiftRows", "trainRows", "dropped",
                                                 "teacherExactAgreementOnDefiniteSets", "rowsWithoutAnySource")},
                     ensure_ascii=False))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    heldout = commands.add_parser("heldout")
    heldout.add_argument("pool", type=Path)
    heldout.add_argument("label_dir", type=Path)
    heldout.add_argument("out_dir", type=Path)
    heldout.set_defaults(run=build_heldout)
    corpus = commands.add_parser("corpus")
    corpus.add_argument("corpus", type=Path)
    corpus.add_argument("label_dir", type=Path)
    corpus.add_argument("heldout", type=Path)
    corpus.add_argument("out_dir", type=Path)
    corpus.set_defaults(run=build_corpus)
    personas = commands.add_parser("personas")
    for name in ("shift-pool", "shift-labels", "train-pool", "train-labels", "heldout", "out-dir"):
        personas.add_argument("--" + name, type=Path, required=True)
    personas.add_argument("--exclude", type=Path, nargs="*", default=[], help="files whose texts must not be repeated")
    personas.set_defaults(run=build_personas)
    args = parser.parse_args()
    return args.run(args)


if __name__ == "__main__":
    sys.exit(main())
