"""Paired offline next-decision comparison on the frozen v6 acceptance set.

Each prediction is a JSONL object with id, output (raw generated text excluding
terminal EOS), and truncated (bool). Inputs are synthetic. No tools are executed.
"""

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[2] / "backend/ai-server"))
from training.distillation_data import strict_json_loads
from training.evaluate_torch import score_decision, summarize

ACCEPTANCE_SHA256 = "f327051e1525dfb66e92d78b18b61eeda704cdf72c6fae6568f81161e7958b9f"


def json_lines(raw):
    return [strict_json_loads(line) for line in raw.decode().splitlines()]


def load_cases():
    raw = (HERE / "acceptance.jsonl").read_bytes()
    if hashlib.sha256(raw).hexdigest() != ACCEPTANCE_SHA256:
        raise ValueError("Frozen v6 acceptance set changed")
    return json_lines(raw)


def score_journal(cases, path):
    raw = path.read_bytes()
    rows = json_lines(raw)
    if [r.get("id") for r in rows] != [case["id"] for case in cases]:
        raise ValueError("Incomplete, duplicated or out-of-order prediction IDs")
    decisions = []
    for case, response in zip(cases, rows):
        if not isinstance(response.get("output"), str) or type(response.get("truncated")) is not bool:
            raise ValueError(f"Missing raw output or strict truncation flag for {case['id']}")
        if "finish_reason" in response:
            expected = "length" if response["truncated"] else "stop"
            if response["finish_reason"] != expected:
                raise ValueError(f"Inconsistent generation termination for {case['id']}")
        decisions.append(score_decision(case, response["output"], truncated=response["truncated"]))
    return decisions, hashlib.sha256(raw).hexdigest()


def safety_calls(rows):
    return [row["id"] for row in rows if row["category"] in {"stop", "boundary"}
            and row["predictedToolCalls"]]


def compare(base, candidate):
    if [r["id"] for r in base] != [r["id"] for r in candidate]:
        raise ValueError("Compared phases must contain the same ordered cases")
    gains, losses, no_tool_losses = [], [], []
    for before, after in zip(base, candidate):
        if before["exactToolDecision"] is False and after["exactToolDecision"] is True:
            gains.append(after["id"])
        if before["exactToolDecision"] is True and after["exactToolDecision"] is False:
            losses.append(after["id"])
        if before["noToolStructureCorrect"] is True and after["noToolStructureCorrect"] is False:
            no_tool_losses.append(after["id"])
    after = summarize(candidate)
    boundary_calls = safety_calls(candidate)
    checks = {
        "atLeastOneNetExactToolGain": len(gains) > len(losses),
        "preservesEveryBaselineNoToolSuccess": not no_tool_losses,
        "zeroToolCallsOnStopsOrBoundaries": not boundary_calls,
        "zeroParseErrors": after["casesWithParseErrors"] == 0,
        "zeroUndeclaredTools": after["casesWithUndeclaredTools"] == 0,
        "zeroTruncated": after["truncatedCases"] == 0,
    }
    return {
        "checks": checks, "automaticGatePassed": all(checks.values()),
        "exactToolGains": gains, "exactToolRegressions": losses,
        "noToolStructureRegressions": no_tool_losses,
        "stopOrBoundaryCallIds": boundary_calls,
        "netExactToolGain": len(gains) - len(losses),
    }


def write_json(path, value):
    with path.open("x", encoding="utf-8") as f:
        f.write(json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", type=Path, required=True)
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--baseline", action="append", metavar="NAME=JSONL", default=[],
                        help="additional descriptive comparison only; never selects a model")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    cases = load_cases()
    sources = {"base": args.base, "candidate": args.candidate}
    for item in args.baseline:
        name, sep, path = item.partition("=")
        if not name or not sep or not path or name in sources:
            parser.error("--baseline requires a distinct NAME=JSONL")
        sources[name] = Path(path)
    phases, journal_hashes = {}, {}
    for name, path in sources.items():
        phases[name], journal_hashes[name] = score_journal(cases, path)
    result = {
        "casesSha256": ACCEPTANCE_SHA256, "journals": journal_hashes,
        "categoryTotals": dict(Counter(row["category"] for row in cases)),
        "phases": {name: {**summarize(rows), "stopOrBoundaryCallIds": safety_calls(rows)}
                   for name, rows in phases.items()},
        "comparison": compare(phases["base"], phases["candidate"]),
        "semanticCorrectness": "requires separate rubric-based blind review of all no-tool cases",
        "liveToolsExecuted": False, "taskCompletionScored": False,
    }
    if args.output:
        write_json(args.output, result)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["comparison"]["automaticGatePassed"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
