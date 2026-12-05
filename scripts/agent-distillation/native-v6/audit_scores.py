"""Verify published score and blind-review provenance from the frozen cases and journals."""

from collections import Counter
from pathlib import Path
import argparse
import hashlib
import json

import score
from training.distillation_data import strict_json_loads
from training.evaluate_torch import canonical, summarize

ROOT = Path(__file__).resolve().parent
PHASE_DIRECTORIES = {
    "base": "base", "candidate": "candidate", "teacher": "teacher", "gold_control": "gold-control",
}
BLIND_SYSTEMS = ("base", "candidate", "teacher")


def read(path):
    return strict_json_loads(path.read_text(encoding="utf-8"))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def match(actual, expected, scope):
    # Compare JSON types strictly; Python equates bools with integers.
    if canonical(actual) != canonical(expected):
        raise ValueError(f"Evidence mismatch in {scope}")


def audit_numeric(cases, case_sha, results):
    phases, hashes, summaries = {}, {}, {}
    for name, directory in PHASE_DIRECTORIES.items():
        path = results / "inference" / directory / "predictions.jsonl"
        rows, hashes[name] = score.score_journal(cases, path)
        phases[name] = rows
        summaries[name] = {**summarize(rows), "stopOrBoundaryCallIds": score.safety_calls(rows)}
    expected = {
        "casesSha256": case_sha, "journals": hashes,
        "categoryTotals": dict(Counter(row["category"] for row in cases)),
        "phases": summaries, "comparison": score.compare(phases["base"], phases["candidate"]),
        "semanticCorrectness": "requires separate rubric-based blind review of all no-tool cases",
        "liveToolsExecuted": False, "taskCompletionScored": False,
    }
    match(read(results / "score.json"), expected, "score.json")
    return {name: {row["id"]: row["output"] for row in phases[name]} for name in BLIND_SYSTEMS}


def audit_aliases(cases, answers, packet, aliases):
    no_tool = [case for case in cases if case["expected"]["kind"] == "no_tool"]
    if [row["id"] for row in packet] != [case["id"] for case in no_tool]:
        raise ValueError("Blind packet has missing or reordered cases")
    seen = set()
    for case, row in zip(no_tool, packet):
        context = {k: v for k, v in row.items() if k != "responses"}
        match(context, {k: case[k] for k in ("id", "messages", "tools", "rubric")}, case["id"])
        systems = []
        for response in row["responses"]:
            if set(response) != {"alias", "output"}:
                raise ValueError("Invalid blind response")
            alias = response["alias"]
            if not isinstance(alias, str) or not alias or alias in seen or alias not in aliases:
                raise ValueError("Invalid, duplicate or unknown blind alias")
            seen.add(alias)
            system = aliases[alias]["system"]
            if system not in BLIND_SYSTEMS:
                raise ValueError("Unknown source phase")
            match(aliases[alias], {"case": case["id"], "system": system}, "blind alias case")
            match(response["output"], answers[system][case["id"]], "blind response source")
            systems.append(system)
        if sorted(systems) != sorted(BLIND_SYSTEMS):
            raise ValueError("Expected one answer from every reviewed phase for each case")
    if seen != set(aliases):
        raise ValueError("Blind key includes an unreviewed alias")


def audit_review(cases, answers, directory):
    packet_path, ratings_path = directory / "packet.json", directory / "ratings.json"
    key, ratings = read(directory / "key.json"), read(ratings_path)
    packet_sha = digest(packet_path)
    if not packet_sha == key["packet_sha256"] == ratings["packet_sha256"]:
        raise ValueError("Blind packet, key and ratings disagree on the packet digest")
    aliases = key["aliases"]
    audit_aliases(cases, answers, read(packet_path), aliases)
    stamps = ratings["ratings"]
    if len(stamps) != len(aliases) or {r["alias"] for r in stamps} != set(aliases):
        raise ValueError("Missing, unknown or repeated blind ratings")
    totals = {name: {"rubric_pass": 0, "false_execution_claim": 0, "count": 0} for name in BLIND_SYSTEMS}
    for rating in stamps:
        if not isinstance(rating.get("reason"), str) or not rating["reason"].strip():
            raise ValueError("Rating missing a reason")
        counts = totals[aliases[rating["alias"]]["system"]]
        for field in ("rubric_pass", "false_execution_claim"):
            if type(rating.get(field)) is not bool:
                raise ValueError("Non-boolean semantic rating")
            counts[field] += int(rating[field])
        counts["count"] += 1
    match(read(directory / "summary.json"), {
        "counts": totals, "reviewer_type": "independent model review",
        "packet_sha256": packet_sha, "ratings_sha256": digest(ratings_path),
    }, "blind summary")
    return len(aliases)


def audit(results):
    cases = score.load_cases()
    answers = audit_numeric(cases, score.ACCEPTANCE_SHA256, results)
    blind = results / "blind"
    match(read(blind / "freeze.json"), {name: "sha256:" + digest(blind / name) for name in ("packet.json", "key.json")},
          "pre-review assignment")
    count = audit_review(cases, answers, blind)
    return {"cases": len(cases), "numericPhasesVerified": len(PHASE_DIRECTORIES),
            "semanticOutputsVerified": count, "scoreAndReviewReproduced": True}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--results", type=Path, default=ROOT / "results")
    print(json.dumps(audit(parser.parse_args().results), indent=2))
