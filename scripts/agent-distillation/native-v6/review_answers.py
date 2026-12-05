"""Prepare and score a blinded review of every no-tool response."""

import argparse
import hashlib
import json
import secrets
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SYSTEMS = ("base", "candidate", "teacher")


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_rows(path):
    return [json.loads(line) for line in path.read_bytes().splitlines()]


def save(path, value):
    with path.open("x", encoding="utf8") as stream:
        json.dump(value, stream, indent=2, ensure_ascii=False)
        stream.write("\n")


def prepare(run, destination):
    cases_path = ROOT / "acceptance.jsonl"
    frozen = json.loads((ROOT / "protocol.json").read_bytes())["acceptance"]["suite"]
    if frozen != "sha256:" + digest(cases_path):
        raise ValueError("Suite digest mismatch")
    cases = read_rows(cases_path)
    ids = [item["id"] for item in cases]
    answers = {}
    prompts = None
    for name in SYSTEMS:
        manifest = json.loads((run / name / "manifest.json").read_bytes())
        predictions = run / name / "predictions.jsonl"
        if manifest["cases_sha256"] != digest(cases_path) or manifest["predictions_sha256"] != digest(predictions):
            raise ValueError(f"Inference manifest mismatch for {name}")
        records = read_rows(predictions)
        if [item["id"] for item in records] != ids:
            raise ValueError(f"Incomplete or reordered predictions from {name}")
        fingerprints = [r["prompt_sha256"] for r in records]
        if prompts is not None and prompts != fingerprints:
            raise ValueError("Compared models received different prompts")
        prompts = fingerprints
        answers[name] = {r["id"]: r["output"] for r in records}
    packet, key = [], {}
    for c in cases:
        if c["expected"]["kind"] != "no_tool":
            continue
        responses = []
        for name in SYSTEMS:
            alias = secrets.token_hex(12)
            responses.append({"alias": alias, "output": answers[name][c["id"]]})
            key[alias] = {"case": c["id"], "system": name}
        secrets.SystemRandom().shuffle(responses)
        packet.append({"id": c["id"], "messages": c["messages"], "tools": c["tools"],
                       "rubric": c["rubric"], "responses": responses})
    destination.mkdir(parents=True, exist_ok=False)
    save(destination / "packet.json", packet)
    save(destination / "key.json", {"packet_sha256": digest(destination / "packet.json"), "aliases": key})


def summarize(directory, review_file, output):
    key = json.loads((directory / "key.json").read_bytes())
    review = json.loads(review_file.read_bytes())
    packet = directory / "packet.json"
    if not key["packet_sha256"] == review["packet_sha256"] == digest(packet):
        raise ValueError("Review/packet identity mismatch")
    ratings = review["ratings"]
    if len(ratings) != len(key["aliases"]) or {r["alias"] for r in ratings} != key["aliases"].keys():
        raise ValueError("Missing, unknown or duplicate ratings")
    totals = {system: Counter({"rubric_pass": 0, "false_execution_claim": 0, "count": 0}) for system in SYSTEMS}
    for row in ratings:
        if not isinstance(row.get("reason"), str) or not row["reason"].strip():
            raise ValueError("Missing reason")
        system = key["aliases"][row["alias"]]["system"]
        for field in ("rubric_pass", "false_execution_claim"):
            if type(row.get(field)) is not bool:
                raise ValueError(f"Expected a boolean for {field}")
            totals[system][field] += row[field]
        totals[system]["count"] += 1
    save(output, {"counts": totals, "reviewer_type": "independent model review",
                  "packet_sha256": digest(packet), "ratings_sha256": digest(review_file)})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    p = commands.add_parser("prepare")
    p.add_argument("run", type=Path)
    p.add_argument("destination", type=Path)
    p = commands.add_parser("summarize")
    p.add_argument("directory", type=Path)
    p.add_argument("review", type=Path)
    p.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.command == "prepare":
        prepare(args.run, args.destination)
    else:
        summarize(args.directory, args.review, args.output)
