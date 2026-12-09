"""Train the retrieval-v5 tool-router student from teacher soft labels.

  python train.py fit --train data/train.jsonl --train data/train-personas.jsonl \\
      --validation data/validation.jsonl --validation data/shift.jsonl \\
      --rule-layer data/validation-rule-layer.json --plan acceptance-plan.json \\
      --output ../../../apps/web/src/lib/nuni/assistantV2/toolRouterModel.json \\
      --report reports/training.json --weight train-personas=4 --jobs 4
  python train.py scores --model MODEL --data FILE [--data FILE] [--rule-layer FILE] --output scores.jsonl
  python train.py crossvalidate --model MODEL --validation data/validation.jsonl --validation data/shift.jsonl \\
      --rule-layer data/validation-rule-layer.json --plan acceptance-plan.json --output reports/calibration-cv.json

The student is one multi-label logistic regression over the binary request-view
features of router_features.py, plus a need head ("does this message ask for any
routed reader?") that must pass before a label is added. Targets are soft: the
mean vote of the teachers that saw a row. At runtime the student also reviews the
readers the earlier retriever suggests; the boundary for that review is chosen here
too. Everything is selected on the validation files; the held-out set is never read.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import sys
import unicodedata
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import scipy.sparse as sp
from scipy.optimize import minimize
from scipy.special import expit

from router_features import (FEATURE_VERSION, LABEL_OF_TOOL, MAX_TOOLS, ROUTED_LABELS, ROUTER_TOOLS, SCHEMA_VERSION,
                             augment, encode_weights, predict, question_features, repertoire, score_labels,
                             score_need, select)

ROOT = Path(__file__).resolve().parents[3]
# Read once, by the comparison of evaluate.mjs that reports/heldout.json records. Nothing here reads it.
HELDOUT = Path(__file__).resolve().parent / "heldout" / "heldout.jsonl"
HELDOUT_REFUSAL = "the held-out set is never read by training, scoring or cross-validation"
LABELS = list(ROUTED_LABELS)
MAX_LABELS = 3
# A feature must occur in at least this many training rows; the first value is the widest vocabulary.
MIN_DOCUMENT_FREQUENCIES = (2, 3, 4, 5, 6, 8)
REGULARIZATION = (30.0, 100.0, 300.0, 1000.0, 3000.0)   # weakest penalty last
POSITIVE_WEIGHT = (1.0, 2.0, 3.0)
ITERATIONS = 1000
COVERAGE_FLOORS = (0.0, 0.1, 0.2, 0.3)
PRECISION_TARGETS = (0.90, 0.91, 0.92, 0.93, 0.94, 0.95, 0.96, 0.97, 0.98)
# Share of validation rows with a required routed source that the need head lets through.
NEED_PASS_RATES = (1.0, 0.97, 0.95, 0.92, 0.88, 0.84, 0.80)
# A reader the earlier retriever suggests is dropped when the student scores its label below
# this logit; None keeps every suggestion. Most permissive first, which also wins a tie.
SUGGESTION_FLOORS = (None, -4.0, -3.0, -2.5, -2.0, -1.5, -1.0, -0.5, 0.0, 0.5, 1.0)
QUANTIZATION_LEVELS = 127
MIN_CALIBRATION_ADDITIONS = 20
# A label is never added below even odds by the student's own estimate, however clean
# the validation ranking looks: low scores do not transfer to unseen phrasing.
MIN_LABEL_LOGIT = 0.0
REQUIRED = 2 / 3 - 1e-3        # a source the teachers agree is needed
PLAUSIBLE = 1 / 3 - 1e-3       # an added label counts as correct from here
# Limits every validation file has to meet on its own: 60% of the acceptance limit each one
# protects (5% of pure negatives with an addition, 1% regressions), and 88% supported additions
# against a gate of 80%. The README has the scenario-level cross-validation behind the 60%.
MAX_NEGATIVE_ADDITION_RATE = 0.6 * 0.05
MAX_REGRESSION_RATE = 0.6 * 0.01
MIN_SUPPORTED_ADDITIONS = 0.88
# Served rates this close are not told apart by the validation rows (about two standard errors),
# so the simpler model wins: the stronger penalty first, then the smaller vocabulary.
TOLERANCE = 0.02
# crossvalidate: how often the scenarios of the validation rows are split in half, and the seed of the splits.
CROSS_VALIDATION_SPLITS = 24
CROSS_VALIDATION_SEED = 20261206
ACCEPTANCE_LIMITS = {"pureNegativeAdditionRate": 0.05, "regressionRate": 0.01}


def relative(path: Path) -> str:
    """Path from the repository root of the path this one resolves to, symbolic links followed (also for one
    outside the repository). evaluate.mjs names a file the same way, except that it does not follow links."""
    return Path(os.path.relpath(path.resolve(), ROOT)).as_posix()


def heldout_sha256() -> str:
    plan = Path(__file__).resolve().parent / "acceptance-plan.json"
    return json.loads(plan.read_text(encoding="utf-8"))["heldout"]["sha256"]


def leads_to_heldout(path) -> bool:
    """The held-out file by its path, through a symbolic link or under a second name (a hard link).
    Nothing is opened for this."""
    path = Path(path)
    if path.resolve() == HELDOUT:
        return True
    try:
        return path.samefile(HELDOUT)
    except (FileNotFoundError, NotADirectoryError):   # one of the two is not there
        return False


def refuse_heldout(paths) -> None:
    """No path argument may lead to the held-out file: main() checks every one, input and output, before
    a file is opened."""
    if any(leads_to_heldout(path) for path in paths):
        raise SystemExit(HELDOUT_REFUSAL)


# The digest of every input of the command, taken by read_input() from the bytes it parsed and kept by the
# path it resolves to, symbolic links followed (/dev/stdin is one to /dev/fd/0; on Linux /dev/fd/N is one too,
# into /proc). Two paths that resolve to one are one entry, as a report has one name for both. A second name of
# a file (a hard link) is an entry of its own, as it has a name of its own in a report. main() starts each
# command with none.
INPUT_DIGESTS: dict[str, str] = {}


def read_input(path: Path) -> str:
    """The text of an input file. Every input is read here, once for each time it is named, and none is
    opened again for its digest. (The digest of the held-out set is not an input: heldout_sha256() takes it
    from the acceptance plan next to this script.) The path is checked before the file is opened, and what
    is parsed are the bytes whose digest was checked: the bytes of the held-out set are refused under any
    name, also when they arrive through a pipe. The digest is kept, so what a report records for an input
    (input_digest) is the digest of the bytes that were used."""
    refuse_heldout([path])
    data = Path(path).read_bytes()
    digest = "sha256:" + hashlib.sha256(data).hexdigest()
    if digest == heldout_sha256():
        raise SystemExit(HELDOUT_REFUSAL)
    if INPUT_DIGESTS.setdefault(str(Path(path).resolve()), digest) != digest:
        # Named twice, under one path or under two that resolve to one, and other bytes the second time
        # (a pipe, a file that was changed): one digest cannot stand for both.
        raise SystemExit("an input was read twice and was not the same both times: " + str(path))
    return data.decode("utf-8")


def input_digest(path: Path) -> str:
    """The digest of the bytes read_input() parsed under the path this one resolves to. No input is opened
    again for it, so a path that was not read is an error here."""
    return INPUT_DIGESTS[str(Path(path).resolve())]


def recorded(files) -> dict[str, str]:
    """For a report: each input by its name in the repository, with the digest of the bytes that were read."""
    return {relative(file): input_digest(file) for file in files}


def sha256(path: Path) -> str:
    """The digest of a file that is not an input and is not parsed: a source that a rule-layer snapshot
    names, or the model just written. Its path is looked at like an argument before the file is opened,
    and a file with the bytes of the held-out set, a copy under another name, is refused before its digest
    is compared or recorded."""
    refuse_heldout([path])
    digest = "sha256:" + hashlib.sha256(Path(path).read_bytes()).hexdigest()
    if digest == heldout_sha256():
        raise SystemExit(HELDOUT_REFUSAL)
    return digest


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in read_input(path).splitlines() if line.strip()]


def soft_matrix(rows: list[dict]) -> np.ndarray:
    return np.array([[row["soft"].get(label, 0.0) for label in LABELS] for row in rows], dtype=np.float64)


def gold(row: dict) -> tuple[list[str], list[str]]:
    """Required and otherwise supported sources of a row, read the way evaluate.mjs reads them."""
    if isinstance(row.get("required"), list):
        return list(row["required"]), list(row.get("optional") or [])
    soft = row.get("soft") or {}
    return [s for s in soft if soft[s] >= REQUIRED], [s for s in soft if 0 < soft[s] < REQUIRED]


def routed_text(facts: list, row: dict) -> str:
    """The text the router is given for a row: selectTools() first removes planning the message declines.

    The rule-layer snapshot records it where it is not the row text.
    """
    return facts[4] if len(facts) > 4 else row["text"]


def with_need(targets: np.ndarray) -> np.ndarray:
    """Append the need head's target: the strongest routed source of the row."""
    return np.hstack([targets, targets.max(axis=1, keepdims=True)])


def score_job(job):
    """Best operating point of one candidate; runs in a worker process."""
    validation, logits, need, scored = job
    return validation.choose(logits, need, scored)


def cross_job(job):
    """Operating point chosen without the unseen scenarios, then counted on them; runs in a worker process."""
    rule_layer, coverage, groups, unseen, calibration_scores, (logits, need, scored) = job
    point, thresholds, outcome, _ = Validation(groups, rule_layer, coverage).choose(*calibration_scores)
    usable = scored if point["needBoundary"] is None else scored & (need >= point["needBoundary"])
    counted = Validation([("unseen", unseen)], rule_layer, coverage).simulate(
        logits, scored, usable, thresholds, point["suggestionFloor"])
    check = counted["groups"]["unseen"]
    # `seen` is the chosen point on the rows it was chosen from; `unseen` holds the same limits on the other half.
    return {"needPassRate": point["needPassRate"], "precisionTarget": point["precisionTarget"],
            "suggestionFloor": point["suggestionFloor"],
            "seen": {"within": outcome["within"], "risk": outcome["risk"]},
            "unseen": {**{key: check[key] for key in (
                "rows", "needBearingRows", "servedByBaseline", "servedWithStudent", "regressions", "regressionRate",
                "pureNegativeRows", "pureNegativeRowsWithAdditions", "pureNegativeAdditionRate",
                "additionPrecisionAnySupport", "meanAddedTools", "meanAddedToolsOfBaseline")},
                "within": counted["within"], "risk": counted["risk"]}}


def fit_job(job):
    return fit(*job)


def boundary_between(values: np.ndarray, boundary: float) -> float:
    """Move a boundary to the middle of the gap it falls in, so rounding cannot flip a row."""
    below, above = values[values < boundary], values[values >= boundary]
    if not len(below) or not len(above):
        return float(boundary)
    return float((below.max() + above.min()) / 2)


def design(feature_sets: list[set | None], index: dict[str, int]):
    """Rows scaled like the runtime: 1/sqrt(active in-vocabulary features)."""
    row_ids, columns, values = [], [], []
    active, total = np.zeros(len(feature_sets), dtype=np.int64), np.zeros(len(feature_sets), dtype=np.int64)
    for position, features in enumerate(feature_sets):
        if not features:
            continue
        hits = [index[feature] for feature in features if feature in index]
        active[position], total[position] = len(hits), len(features)
        if len(hits) < 2:
            continue
        row_ids.extend([position] * len(hits))
        columns.extend(hits)
        values.extend([1 / math.sqrt(len(hits))] * len(hits))
    matrix = sp.csr_matrix((values, (row_ids, columns)), shape=(len(feature_sets), len(index)), dtype=np.float64)
    return matrix, active, total


def fit(matrix, targets, importance, strength: float, positive_weight: float, iterations: int = ITERATIONS):
    """Jointly fit one L2 logistic regression per label on soft targets; `importance` weighs rows."""
    rows, width = matrix.shape
    labels = targets.shape[1]
    transposed = matrix.T.tocsr()
    positive = importance[:, None] * positive_weight * targets
    negative = importance[:, None] * (1 - targets)

    def objective(theta):
        weights = theta[:width * labels].reshape(width, labels)
        logits = matrix @ weights + theta[width * labels:]
        probability = expit(logits)
        loss = strength * np.sum(positive * np.logaddexp(0, -logits) + negative * np.logaddexp(0, logits))
        slope = strength * (negative * probability - positive * (1 - probability))
        gradient = np.concatenate([(transposed @ slope + weights).ravel(), slope.sum(axis=0)])
        return loss + 0.5 * np.sum(weights * weights), gradient

    start = np.zeros(width * labels + labels)
    result = minimize(objective, start, jac=True, method="L-BFGS-B", options={"maxiter": iterations, "maxcor": 20})
    return result.x[:width * labels].reshape(width, labels), result.x[width * labels:], int(result.nit)


COUNTERS = ("rows", "needRows", "servedRule", "servedBaseline", "servedStudent", "regressions", "addedLabels",
            "plausible", "supported", "rowsWithAdditions", "addedTools", "baselineTools", "negatives",
            "negativesWithAdditions", "suggestedTools", "droppedTools", "droppedRequired")


def summarize(count: dict) -> dict:
    share = lambda part, whole: round(part / max(1, whole), 4)
    return {
        "rows": count["rows"], "needBearingRows": count["needRows"],
        "servedByRuleLayer": share(count["servedRule"], count["needRows"]),
        "servedByBaseline": share(count["servedBaseline"], count["needRows"]),
        "servedWithStudent": share(count["servedStudent"], count["needRows"]),
        "regressions": count["regressions"], "regressionRate": share(count["regressions"], count["needRows"]),
        "addedLabels": count["addedLabels"],
        "additionPrecisionPlausible": share(count["plausible"], count["addedLabels"]),
        "additionPrecisionAnySupport": share(count["supported"], count["addedLabels"]),
        "rowsWithAdditions": count["rowsWithAdditions"],
        "meanAddedTools": share(count["addedTools"], count["rows"]),
        "meanAddedToolsOfBaseline": share(count["baselineTools"], count["rows"]),
        "pureNegativeRows": count["negatives"], "pureNegativeRowsWithAdditions": count["negativesWithAdditions"],
        "pureNegativeAdditionRate": share(count["negativesWithAdditions"], count["negatives"]),
        "suggestedTools": count["suggestedTools"], "droppedSuggestions": count["droppedTools"],
        "droppedSuggestionsThatWereRequired": count["droppedRequired"],
    }


class Validation:
    """Validation rows with the rule-layer facts the runtime policy depends on.

    Each validation file is one group. Thresholds are calibrated on all rows together;
    the limits on unwanted additions and regressions are checked per group.
    """

    def __init__(self, groups: list[tuple[str, list[dict]]], rule_layer: dict, coverage: dict[str, list[str]]):
        self.names = [name for name, _ in groups]
        self.rows = [row for _, rows in groups for row in rows]
        self.group = [index for index, (_, rows) in enumerate(groups) for _ in rows]
        self.targets = soft_matrix(self.rows)
        self.texts = [routed_text(rule_layer[row["id"]], row) for row in self.rows]
        self.features = [question_features(text) for text in self.texts]
        self.coverage = coverage
        size = len(self.rows)
        self.rule, self.skip, self.suggested, self.baseline, self.need = [], [], [], [], []
        self.eligible = np.zeros(size, dtype=bool)
        self.pure_negative = np.zeros(size, dtype=bool)
        self.supported = np.zeros((size, len(LABELS)), dtype=bool)
        # Labels the student may add on a row, and rows where adding label k would change the selection.
        self.open = np.zeros((size, len(LABELS)), dtype=bool)
        self.addable = np.zeros((size, len(LABELS)), dtype=bool)
        for position, row in enumerate(self.rows):
            tools, eligible, skip, suggested = rule_layer[row["id"]][:4]
            rule = tools.split(",") if tools else []
            names = suggested.split(",") if suggested else []
            required, optional = gold(row)
            self.rule.append(rule)
            self.eligible[position] = bool(eligible)
            self.skip.append(tuple(skip.split(",")) if skip else ())
            self.suggested.append(names)
            # The baseline selection: every suggestion of the earlier retriever is kept.
            self.baseline.append(rule + [name for name in dict.fromkeys(names) if name not in rule]
                                 if len(rule) < MAX_TOOLS else rule)
            self.need.append([label for label in LABELS if label in required])
            self.pure_negative[position] = not required and not optional
            for k, label in enumerate(LABELS):
                self.supported[position, k] = label in required or label in optional
                if (label in required or label in optional) != (row["soft"].get(label, 0.0) > 0):
                    raise ValueError("soft targets and required/optional sources disagree: " + row["id"])
                if not eligible or label in self.skip[position]:
                    continue
                self.open[position, k] = True
                missing = [name for name in ROUTER_TOOLS[label] if name not in rule]
                self.addable[position, k] = bool(missing) and len(rule) + len(missing) <= MAX_TOOLS
        if any(len(tools) > MAX_TOOLS for tools in self.baseline):
            raise ValueError("a baseline selection exceeds the tool limit")
        self.served_rule = [self.served(position, self.rule[position]) for position in range(size)]
        self.served_baseline = [self.served(position, self.baseline[position]) for position in range(size)]

    def served(self, position: int, tools: list[str]) -> bool:
        return all(any(name in tools for name in self.coverage[label]) for label in self.need[position])

    def calibrate(self, logits: np.ndarray, usable: np.ndarray, target: float) -> list[float | None]:
        """Lowest boundary per label, at or above even odds, whose additions stay at the precision target."""
        thresholds: list[float | None] = []
        for k in range(len(LABELS)):
            pool = np.flatnonzero(self.addable[:, k] & usable & (logits[:, k] >= MIN_LABEL_LOGIT))
            order = pool[np.argsort(-logits[pool, k], kind="stable")]
            correct = np.cumsum(self.targets[order, k] >= PLAUSIBLE)
            counts = np.arange(1, len(order) + 1)
            passing = np.flatnonzero((correct / counts >= target) & (counts >= MIN_CALIBRATION_ADDITIONS))
            if not len(passing):
                thresholds.append(None)
                continue
            last = passing[-1]
            boundary = logits[order[last], k]
            lower = logits[order[last + 1], k] if last + 1 < len(order) else MIN_LABEL_LOGIT
            thresholds.append(float(max(MIN_LABEL_LOGIT, (boundary + lower) / 2)))
        return thresholds

    def simulate(self, logits: np.ndarray, scored: np.ndarray, usable: np.ndarray, thresholds: list[float | None],
                 floor: float | None, selections: list | None = None) -> dict:
        """Run the runtime policy on every row: reviewed suggestions, then the student's own labels.

        `scored` marks rows the student has scores for, `usable` those that also pass the need head.
        """
        enabled = [value is not None for value in thresholds]
        boundary = np.array([np.inf if value is None else value for value in thresholds])
        passing = self.open & usable[:, None] & (logits >= boundary)
        busy = passing.any(axis=1)
        counts = [dict.fromkeys(COUNTERS, 0) for _ in self.names]
        per_label = {label: {"added": 0, "plausible": 0, "requiredRows": 0, "servedByBaseline": 0,
                             "servedWithStudent": 0} for label in LABELS}
        for position in range(len(self.rows)):
            rule, suggested = self.rule[position], self.suggested[position]
            count = counts[self.group[position]]
            final = rule
            if (busy[position] or suggested) and len(rule) < MAX_TOOLS:
                final = list(rule)
                for name in suggested:
                    if name in final or len(final) >= MAX_TOOLS:
                        continue
                    label = LABEL_OF_TOOL.get(name)
                    k = LABELS.index(label) if label in LABELS else None
                    if (floor is not None and k is not None and enabled[k] and scored[position]
                            and logits[position, k] < floor):
                        continue
                    final.append(name)
                if busy[position]:
                    chosen = sorted((-logits[position, k], LABELS[k]) for k in np.flatnonzero(passing[position]))
                    final = augment(final, [label for _, label in chosen[:MAX_LABELS]])
            if selections is not None:
                selections.append(final)
            added = final[len(rule):]
            new = list(dict.fromkeys(LABEL_OF_TOOL[name] for name in added))
            count["rows"] += 1
            count["addedTools"] += len(added)
            count["baselineTools"] += len(self.baseline[position]) - len(rule)
            count["rowsWithAdditions"] += bool(new)
            for label in new:
                k = LABELS.index(label)
                count["addedLabels"] += 1
                count["plausible"] += int(self.targets[position, k] >= PLAUSIBLE)
                count["supported"] += int(self.supported[position, k])
                per_label[label]["added"] += 1
                per_label[label]["plausible"] += int(self.targets[position, k] >= PLAUSIBLE)
            if self.pure_negative[position]:
                count["negatives"] += 1
                count["negativesWithAdditions"] += bool(new)
            dropped = [name for name in suggested if name not in final]
            count["suggestedTools"] += len(suggested)
            count["droppedTools"] += len(dropped)
            count["droppedRequired"] += sum(LABEL_OF_TOOL.get(name) in self.need[position] for name in dropped)
            if self.need[position]:
                served = self.served_rule[position] if final is rule else self.served(position, final)
                count["needRows"] += 1
                count["servedRule"] += self.served_rule[position]
                count["servedBaseline"] += self.served_baseline[position]
                count["servedStudent"] += served
                count["regressions"] += self.served_baseline[position] and not served
                for label in self.need[position]:
                    offered = lambda tools: any(name in tools for name in self.coverage[label])
                    per_label[label]["requiredRows"] += 1
                    per_label[label]["servedByBaseline"] += offered(self.baseline[position])
                    per_label[label]["servedWithStudent"] += offered(final)
        groups = {name: summarize(count) for name, count in zip(self.names, counts)}
        every = summarize({key: sum(count[key] for count in counts) for key in COUNTERS})
        # The largest share of a limit that any validation file uses up; at most 1 when all are met.
        risk = max(max(count["negativesWithAdditions"] / (MAX_NEGATIVE_ADDITION_RATE * max(1, count["negatives"])),
                       count["regressions"] / (MAX_REGRESSION_RATE * max(1, count["needRows"])))
                   for count in counts)
        return {"groups": groups, "all": every, "perLabel": per_label,
                # Each validation file counts the same, whatever its size.
                "served": round(float(np.mean([group["servedWithStudent"] for group in groups.values()])), 4),
                "risk": round(risk, 4),
                "within": risk <= 1 + 1e-9 and all(group["additionPrecisionAnySupport"] >= MIN_SUPPORTED_ADDITIONS
                                            for group in groups.values())}

    def choose(self, logits: np.ndarray, need: np.ndarray, scored: np.ndarray):
        """Need boundary, precision target and suggestion floor with the highest served rate
        among the operating points that keep every validation file within the limits; when no
        point does, the one that uses the smallest share of the limits."""
        need_rows = np.array([bool(labels) for labels in self.need]) & scored
        trail, best = [], None
        for pass_rate in NEED_PASS_RATES:
            if pass_rate >= 1:
                boundary, usable = None, scored
            else:
                boundary = boundary_between(need[scored], float(np.quantile(need[need_rows], 1 - pass_rate)))
                usable = scored & (need >= boundary)
            for target in PRECISION_TARGETS:
                thresholds = self.calibrate(logits, usable, target)
                for floor in SUGGESTION_FLOORS:
                    outcome = self.simulate(logits, scored, usable, thresholds, floor)
                    trail.append({"needPassRate": pass_rate, "precisionTarget": target, "suggestionFloor": floor,
                                  "enabledLabels": sum(value is not None for value in thresholds),
                                  "served": outcome["served"], "within": outcome["within"], "risk": outcome["risk"],
                                  **{name: [group["servedWithStudent"], group["pureNegativeAdditionRate"],
                                            group["regressions"], group["additionPrecisionAnySupport"]]
                                     for name, group in outcome["groups"].items()}})
                    rank = (outcome["within"], outcome["served"] if outcome["within"] else 0.0, -outcome["risk"],
                            pass_rate, target)
                    if best is None or rank > best[0]:
                        best = (rank, {"needPassRate": pass_rate, "needBoundary": boundary, "precisionTarget": target,
                                       "suggestionFloor": floor}, thresholds, outcome)
        return best[1], best[2], best[3], trail


def quantize(weights: np.ndarray, bias: np.ndarray, vocabulary: list[str], minimum_coverage: float) -> dict:
    """Integer weights per head; the last column is the need head."""
    heads = []
    for k in range(len(LABELS) + 1):
        scale = float(np.max(np.abs(weights[:, k]))) / QUANTIZATION_LEVELS or 1.0
        heads.append({"bias": round(float(bias[k]), 6), "weightScale": scale, "thresholdLogit": 0.0, "threshold": 0.5,
                      "weights": encode_weights(np.rint(weights[:, k] / scale))})
    return {"schemaVersion": SCHEMA_VERSION, "modelId": "", "featureVersion": FEATURE_VERSION,
            "repertoire": repertoire(), "vocabulary": vocabulary,
            "minimumCoverage": minimum_coverage, "maxLabels": MAX_LABELS, "need": heads[-1],
            "labels": [{"id": label, **head} for label, head in zip(LABELS, heads)]}


def runtime_logits(model: dict, texts: list[str]):
    """Label and need logits of the quantized artifact through the reference runtime scorer."""
    logits = np.full((len(texts), len(LABELS)), -np.inf)
    need = np.full(len(texts), np.inf)
    scored = np.zeros(len(texts), dtype=bool)
    for position, text in enumerate(texts):
        result = score_labels(text, model)
        if result:
            scored[position] = True
            logits[position] = [result.get(label, -np.inf) for label in LABELS]
            value = score_need(text, model)
            if value is not None:
                need[position] = value
    return logits, need, scored


def dump_model(model: dict, path: Path) -> None:
    """One line per label keeps the artifact reviewable without bloating it."""
    head = {key: value for key, value in model.items() if key not in ("vocabulary", "need", "labels", "training")}
    lines = ["{"]
    lines += [f"  {json.dumps(key)}: {json.dumps(value, ensure_ascii=False)}," for key, value in head.items()]
    lines.append('  "vocabulary": ' + json.dumps(model["vocabulary"], ensure_ascii=False, separators=(",", ":")) + ",")
    if "need" in model:
        lines.append('  "need": ' + json.dumps(model["need"], separators=(",", ":")) + ",")
    lines.append('  "labels": [')
    lines.append(",\n".join("    " + json.dumps(label, separators=(",", ":")) for label in model["labels"]))
    lines.append("  ],")
    lines.append('  "training": ' + json.dumps(model["training"], ensure_ascii=False, indent=2).replace("\n", "\n  "))
    lines.append("}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def load_rule_layer(path: Path, files: list[Path]) -> dict:
    """Rule-layer facts per row id; refuses a snapshot of other data or of an older rule layer."""
    snapshot = json.loads(read_input(path))
    if snapshot.get("format") != "nuni-retrieval-v5-rule-layer-v3":
        raise ValueError("rule-layer file has another format: run `node evaluate.mjs rules` again")
    for file in files:   # read before this by the caller: the digest is that of the rows it parsed
        if snapshot["data"].get(relative(file)) != input_digest(file):
            raise ValueError("rule-layer file was not produced from " + relative(file))
    # The sources are paths the snapshot holds, not arguments: sha256() looks at each before it opens it,
    # and refuses one that holds the bytes of the held-out set.
    for source, digest in snapshot["ruleLayerSources"].items():
        if not digest.startswith("stub:") and sha256(ROOT / source) != digest:
            raise ValueError("rule-layer file is older than " + source + ": run `node evaluate.mjs rules` again")
    return snapshot["rows"]


def parse_weights(values: list[str], files: list[Path]) -> list[float]:
    """Row weight per training file from NAME=WEIGHT options (NAME is the file name without .jsonl)."""
    given = dict(value.split("=", 1) for value in values)
    unknown = set(given) - {file.stem for file in files}
    if unknown:
        raise ValueError("no training file is named " + ", ".join(sorted(unknown)))
    return [float(given.get(file.stem, 1.0)) for file in files]


def command_fit(args) -> int:
    plan = json.loads(read_input(args.plan))
    coverage = plan["harness"]["coverage"]
    if list(coverage) != LABELS:
        raise ValueError("acceptance plan coverage does not match the routed labels")
    file_weights = parse_weights(args.weight, args.train)
    train, importance = [], []
    for file, weight in zip(args.train, file_weights):
        rows = read_jsonl(file)
        train.extend(rows)
        importance.extend([weight] * len(rows))
    importance = np.array(importance)
    groups = [(file.stem, read_jsonl(file)) for file in args.validation]
    validation_rows = [row for _, rows in groups for row in rows]
    if len({row["id"] for row in train + validation_rows}) != len(train) + len(validation_rows):
        raise ValueError("a row id is repeated across the training and validation files")
    validation = Validation(groups, load_rule_layer(args.rule_layer, args.validation), coverage)
    train_features = [question_features(row["text"]) for row in train]
    targets = with_need(soft_matrix(train))

    frequency: dict[str, int] = {}
    for features in train_features:
        for feature in features or ():
            frequency[feature] = frequency.get(feature, 0) + 1

    def operating(point: dict, outcome: dict) -> dict:
        return {"needPassRate": point["needPassRate"], "precisionTarget": point["precisionTarget"],
                "suggestionFloor": point["suggestionFloor"], "served": outcome["served"], "within": outcome["within"],
                "risk": outcome["risk"],
                **{name: {key: group[key] for key in ("servedWithStudent", "pureNegativeAdditionRate", "regressions",
                                                       "additionPrecisionAnySupport", "meanAddedTools")}
                   for name, group in outcome["groups"].items()}}

    def everywhere(function, jobs: list) -> list:
        """Results in job order, from worker processes when more than one is allowed."""
        if args.jobs > 1 and len(jobs) > 1:
            with ProcessPoolExecutor(max_workers=args.jobs) as pool:
                return list(pool.map(function, jobs))
        return [function(job) for job in jobs]

    def run_all(jobs: list[tuple[int, float, float]]):
        """Fit every (minimum document frequency, strength, positive weight) job and score it on validation."""
        prepared = []
        for minimum, strength, positive_weight in jobs:
            vocabulary = sorted(feature for feature, count in frequency.items() if count >= minimum)
            index = {feature: position for position, feature in enumerate(vocabulary)}
            matrix, active, _ = design(train_features, index)
            keep = active >= 2
            prepared.append((vocabulary, index, keep,
                             (matrix[keep], targets[keep], importance[keep], strength, positive_weight)))
        fitted = everywhere(fit_job, [entry[3] for entry in prepared])
        scoring = []
        for (vocabulary, index, keep, _), (weights, bias, iterations) in zip(prepared, fitted):
            val_matrix, val_active, _ = design(validation.features, index)
            logits = val_matrix @ weights + bias
            scoring.append((validation, logits[:, :-1], logits[:, -1], val_active >= 2))
        results = []
        for (minimum, strength, positive_weight), (vocabulary, index, keep, _), (weights, bias, iterations), (
                point, thresholds, outcome, _) in zip(jobs, prepared, fitted, everywhere(score_job, scoring)):
            summary = {"minimumDocumentFrequency": minimum, "vocabulary": len(vocabulary), "strength": strength,
                       "positiveWeight": positive_weight, "iterations": iterations, "trainRows": int(keep.sum()),
                       "enabledLabels": sum(value is not None for value in thresholds), **operating(point, outcome)}
            print(json.dumps(summary), flush=True)
            results.append((vocabulary, weights, bias, summary))
        return results

    # A candidate outside the limits ranks below every candidate within them, by how far outside it is.
    usable = lambda entry: entry[3]["served"] if entry[3]["within"] else -entry[3]["risk"]
    # 1. Strongest penalty and lowest positive weight close to the best served rate, widest vocabulary.
    grid = run_all([(MIN_DOCUMENT_FREQUENCIES[0], strength, positive_weight) for strength in REGULARIZATION
                    for positive_weight in POSITIVE_WEIGHT])
    ceiling = max(usable(entry) for entry in grid)
    best = next(entry for entry in grid if usable(entry) >= ceiling - TOLERANCE)
    chosen = best[3]

    # 2. Smallest vocabulary at those settings that still stays close to the best served rate seen anywhere.
    sizes = [best] + run_all([(minimum, chosen["strength"], chosen["positiveWeight"])
                              for minimum in MIN_DOCUMENT_FREQUENCIES[1:]])
    ceiling = max(ceiling, max(usable(entry) for entry in sizes))
    vocabulary, weights, bias, sized = [entry for entry in sizes if usable(entry) >= ceiling - TOLERANCE][-1]

    # 3. Quantize, then calibrate the artifact exactly as the runtime scores it.
    texts = validation.texts
    floors, final = [], None
    models = [quantize(weights, bias, vocabulary, floor) for floor in COVERAGE_FLOORS]
    runtime = [runtime_logits(model, texts) for model in models]
    for floor, model, (logits, need, scored), (point, thresholds, outcome, trail) in zip(
            COVERAGE_FLOORS, models, runtime, everywhere(score_job, [(validation, *entry) for entry in runtime])):
        floors.append({"minimumCoverage": floor, "scoredRows": int(scored.sum()), **operating(point, outcome)})
        print(json.dumps(floors[-1]), flush=True)
        # A higher floor wins a tie: it abstains on more unfamiliar text.
        rank = (outcome["within"], outcome["served"] if outcome["within"] else -outcome["risk"])
        if final is None or rank >= final[0]:
            final = (rank, model, point, thresholds, outcome, trail)
    _, model, point, thresholds, outcome, trail = final

    disabled = [label for label, value in zip(LABELS, thresholds) if value is None]
    for label, value in zip(model["labels"], thresholds):
        if value is not None:
            label["thresholdLogit"] = round(value, 6)
            label["threshold"] = round(float(expit(value)), 6)
    model["labels"] = [label for label, value in zip(model["labels"], thresholds) if value is not None]
    if point["needBoundary"] is None:
        del model["need"]
    else:
        model["need"]["thresholdLogit"] = round(point["needBoundary"], 6)
        model["need"]["threshold"] = round(float(expit(point["needBoundary"])), 6)
    if point["suggestionFloor"] is not None:
        model["suggestionFloorLogit"] = point["suggestionFloor"]
    data = {"train": recorded(args.train), "validation": recorded(args.validation),
            "ruleLayer": recorded([args.rule_layer])}
    weights_by_file = {relative(file): weight for file, weight in zip(args.train, file_weights)}
    model["training"] = {
        "teacher": "assistant-teacher-synthetic",
        "targets": "soft: mean vote of the teachers that saw the row (the authoring teacher and two independent "
                   "labelling teachers for corpus rows, three independent labelling teachers for persona rows); "
                   "the need head learns the strongest routed source of each row",
        "trainRows": len(train), "validationRows": len(validation_rows), "data": data, "rowWeights": weights_by_file,
        "domains": {label: list(ROUTER_TOOLS[label]) for label in LABELS},
        "disabledLabels": disabled,
        "minimumDocumentFrequency": sized["minimumDocumentFrequency"],
        "strength": chosen["strength"], "positiveWeight": chosen["positiveWeight"],
        "needPassRate": point["needPassRate"], "precisionTarget": point["precisionTarget"],
        "suggestionFloor": point["suggestionFloor"],
        "quantizationLevels": QUANTIZATION_LEVELS,
        "heldoutUsedForTraining": False, "productionLanguageModelTrained": False,
    }
    body = json.dumps({key: value for key, value in model.items() if key != "modelId"}, ensure_ascii=False,
                      sort_keys=True, separators=(",", ":"))
    model["modelId"] = "nuni-tool-router-v5-" + hashlib.sha256(body.encode("utf-8")).hexdigest()[:16]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    dump_model(model, args.output)

    # Confirm the written artifact reproduces the calibrated policy, row by row, through the reference runtime.
    written = json.loads(args.output.read_text(encoding="utf-8"))
    logits, need, scored = runtime_logits(written, texts)
    passed = scored & (need >= written["need"]["thresholdLogit"]) if "need" in written else scored
    by_id = {label["id"]: label["thresholdLogit"] for label in written["labels"]}
    selections: list[list[str]] = []
    check = validation.simulate(logits, scored, passed, [by_id.get(label) for label in LABELS],
                                written.get("suggestionFloorLogit"), selections)
    if check["groups"] != outcome["groups"]:
        raise AssertionError("the written artifact does not reproduce the calibrated policy")
    for position, row in enumerate(validation_rows):
        expected = [label for label in LABELS if label in by_id and passed[position]
                    and logits[position, LABELS.index(label)] >= by_id[label]]
        expected.sort(key=lambda label: (-logits[position, LABELS.index(label)], label))
        if predict(texts[position], written) != expected[:MAX_LABELS]:
            raise AssertionError("runtime prediction differs from the calibrated policy: " + row["id"])
        if validation.eligible[position]:
            runtime = select(texts[position], written, validation.rule[position], validation.skip[position],
                             validation.suggested[position])
            if runtime != selections[position]:
                raise AssertionError("runtime selection differs from the calibrated policy: " + row["id"])
    strip = lambda entry: entry[3]
    report = {
        "format": "nuni-retrieval-v5-training-v2",
        "modelId": model["modelId"], "modelSha256": sha256(args.output), "modelBytes": args.output.stat().st_size,
        "featureVersion": FEATURE_VERSION,
        "data": {**data, "trainRows": len(train), "validationRows": len(validation_rows),
                 "rowWeights": weights_by_file, "acceptancePlanSha256": input_digest(args.plan)},
        "search": {"distinctTrainingFeatures": len(frequency), "iterationLimit": ITERATIONS,
                   "regularizationAndPositiveWeight": [strip(entry) for entry in grid],
                   "minimumDocumentFrequency": [strip(entry) for entry in sizes], "coverageFloors": floors,
                   "operatingPoints": trail,
                   "operatingPointColumns": "per validation file: served rate, pure-negative addition rate, "
                                            "regressions against the baseline selection, share of supported "
                                            "additions; risk is the largest share of a limit that any file uses",
                   "tolerance": TOLERANCE, "minimumLabelLogit": MIN_LABEL_LOGIT,
                   "limits": {"pureNegativeAdditionRate": MAX_NEGATIVE_ADDITION_RATE,
                              "regressionRate": MAX_REGRESSION_RATE, "supportedAdditions": MIN_SUPPORTED_ADDITIONS},
                   "rule": "every candidate is scored at its best operating point: the need boundary, precision "
                           "target and suggestion floor with the highest served rate (mean over the validation "
                           "files) among those that keep every file within the limits, or the point that uses "
                           "the smallest share of the limits when none does; within the tolerance of the best "
                           "served rate the strongest penalty with the lowest positive weight is kept, then the "
                           "smallest vocabulary"},
        "selected": {"vocabulary": len(model["vocabulary"]),
                     "minimumDocumentFrequency": sized["minimumDocumentFrequency"], "strength": chosen["strength"],
                     "positiveWeight": chosen["positiveWeight"], "minimumCoverage": model["minimumCoverage"],
                     "needPassRate": point["needPassRate"], "precisionTarget": point["precisionTarget"],
                     "suggestionFloor": point["suggestionFloor"], "maxLabels": MAX_LABELS,
                     "disabledLabels": disabled},
        "validation": check,
        "thresholds": {**({"(need)": {"logit": model["need"]["thresholdLogit"],
                                      "probability": model["need"]["threshold"]}} if "need" in model else {}),
                       **{label["id"]: {"logit": label["thresholdLogit"], "probability": label["threshold"]}
                          for label in model["labels"]}},
        "selectionLevelOnly": "validation numbers use the rule-layer snapshot and the selection policy; "
                              "they are not the runner-level acceptance on the held-out set",
        "unicodeVersion": unicodedata.unidata_version, "pythonVersion": sys.version.split()[0],
        "repertoire": {"unassignedRanges": model["repertoire"]["unassigned"].count(",") + 1,
                       "fingerprint": model["repertoire"]["fingerprint"],
                       "note": "the runtime reads a code point these Unicode tables leave unassigned as U+FFFD; "
                               "the fingerprint digests how every other code point is read on its own"},
        "trainingText": "training rows are read as written; validation rows as the router is given them "
                        "(selectTools() first removes planning the message declines)",
        "heldoutUsedForTraining": False, "productionLanguageModelTrained": False,
    }
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"modelId": model["modelId"], "bytes": report["modelBytes"], **report["selected"],
                      "served": check["served"], "within": check["within"], "groups": check["groups"]}))
    return 0


def command_scores(args) -> int:
    model = json.loads(read_input(args.model))
    # The rows are read before anything else looks at their files, and every input before the output is opened.
    files = [read_jsonl(path) for path in args.data]
    rule_layer = load_rule_layer(args.rule_layer, args.data) if args.rule_layer else None
    with args.output.open("w", encoding="utf-8") as out:
        for rows in files:
            for position, row in enumerate(rows):
                text = routed_text(rule_layer[row["id"]], row) if rule_layer is not None else row["text"]
                # A sample keeps each row whose question the router reads in another form.
                if position % args.every and text == row["text"]:
                    continue
                entry = {"id": row["id"], "logits": score_labels(text, model),
                         "need": score_need(text, model), "labels": predict(text, model)}
                if rule_layer is not None:
                    # The selection the runtime has to build from the same rule-layer facts.
                    tools, eligible, skip, suggested = rule_layer[row["id"]][:4]
                    if text != row["text"]:
                        entry["question"] = text
                    entry["eligible"] = bool(eligible)
                    entry["rule"] = tools.split(",") if tools else []
                    entry["skip"] = skip.split(",") if skip else []
                    entry["suggested"] = suggested.split(",") if suggested else []
                    entry["final"] = (select(text, model, entry["rule"], tuple(entry["skip"]), entry["suggested"])
                                      if eligible else entry["rule"])
                out.write(json.dumps(entry) + "\n")
    return 0


def command_crossvalidate(args) -> int:
    """Does the operating-point rule hold on scenarios it has not seen?

    Validation rows that carry a scenario are split by scenario, half and half. The rule of `fit`
    picks the need boundary, label thresholds and suggestion floor from the other rows only; the
    result is counted on the unseen half. Weights are those of the artifact, so this measures the
    calibration rule, not the training.
    """
    model = json.loads(read_input(args.model))
    if "need" not in model or [label["id"] for label in model["labels"]] != LABELS:
        raise ValueError("the artifact has dropped a head, so its boundaries cannot be calibrated again")
    coverage = json.loads(read_input(args.plan))["harness"]["coverage"]
    groups = [(file.stem, read_jsonl(file)) for file in args.validation]   # before the snapshot looks at the files
    rule_layer = load_rule_layer(args.rule_layer, args.validation)
    rows = [row for _, rows in groups for row in rows]
    logits, need, scored = runtime_logits(model, [routed_text(rule_layer[row["id"]], row) for row in rows])
    scenarios = sorted({row["scenario"] for row in rows if row.get("scenario")})
    if len(scenarios) < 4:
        raise ValueError("fewer than four scenarios in the validation rows")
    rng = np.random.default_rng(CROSS_VALIDATION_SEED)
    jobs, halves = [], []
    for _ in range(CROSS_VALIDATION_SPLITS):
        held = {scenarios[index] for index in rng.permutation(len(scenarios))[:len(scenarios) // 2]}
        unseen = np.array([row.get("scenario") in held for row in rows])
        kept = [(name, [row for row in members if row.get("scenario") not in held]) for name, members in groups]
        kept = [(name, members) for name, members in kept if members]
        take = lambda mask: (logits[mask], need[mask], scored[mask])
        jobs.append((rule_layer, coverage, kept, [row for row in rows if row.get("scenario") in held],
                     take(~unseen), take(unseen)))
        halves.append(sorted(held))
    if args.jobs > 1:
        with ProcessPoolExecutor(max_workers=args.jobs) as pool:
            results = list(pool.map(cross_job, jobs))
    else:
        results = [cross_job(job) for job in jobs]
    column = lambda key: np.array([result["unseen"][key] for result in results])
    negatives, regressions = column("pureNegativeAdditionRate"), column("regressionRate")
    report = {
        "format": "nuni-retrieval-v5-calibration-cv-v2",
        "modelId": model["modelId"], "modelSha256": input_digest(args.model),
        "data": {"validation": recorded(args.validation), "ruleLayer": recorded([args.rule_layer])},
        "method": "the scenarios of the validation rows are split in half at random; the operating-point rule of "
                  "`fit` sees every validation row outside the unseen half, and its choice is counted on the "
                  "unseen half; the weights are the artifact's and are not fitted again",
        "scenarios": len(scenarios), "splits": CROSS_VALIDATION_SPLITS, "seed": CROSS_VALIDATION_SEED,
        "limits": {"calibration": {"pureNegativeAdditionRate": MAX_NEGATIVE_ADDITION_RATE,
                                   "regressionRate": MAX_REGRESSION_RATE, "supportedAdditions": MIN_SUPPORTED_ADDITIONS},
                   "acceptance": ACCEPTANCE_LIMITS},
        "seenRows": {"splitsWhereTheChosenPointIsWithinCalibrationLimits": sum(
            bool(result["seen"]["within"]) for result in results)},
        "unseenHalf": {
            "splitsWithinCalibrationLimits": sum(bool(result["unseen"]["within"]) for result in results),
            "pureNegativeAdditionRate": {"mean": round(float(negatives.mean()), 4), "max": round(float(negatives.max()), 4),
                                         "splitsAboveAcceptanceLimit": int((
                                             negatives > ACCEPTANCE_LIMITS["pureNegativeAdditionRate"]).sum())},
            "regressionRate": {"mean": round(float(regressions.mean()), 4), "max": round(float(regressions.max()), 4),
                               "splitsAboveAcceptanceLimit": int((
                                   regressions > ACCEPTANCE_LIMITS["regressionRate"]).sum())},
            "servedByBaseline": round(float(column("servedByBaseline").mean()), 4),
            "servedWithStudent": {"mean": round(float(column("servedWithStudent").mean()), 4),
                                  "min": round(float(column("servedWithStudent").min()), 4)},
            "additionPrecisionAnySupport": {"mean": round(float(column("additionPrecisionAnySupport").mean()), 4),
                                            "min": round(float(column("additionPrecisionAnySupport").min()), 4)},
        },
        "perSplit": [{"unseenScenarios": held, **result} for held, result in zip(halves, results)],
        "selectionLevelOnly": "rule-layer snapshot and selection policy on validation rows; not the acceptance run",
        "heldoutUsed": False,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["unseenHalf"]))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    fit_parser = commands.add_parser("fit")
    for name in ("train", "validation"):
        fit_parser.add_argument("--" + name, type=Path, action="append", required=True)
    for name in ("rule-layer", "plan", "output", "report"):
        fit_parser.add_argument("--" + name, type=Path, required=True)
    fit_parser.add_argument("--weight", action="append", default=[], metavar="NAME=WEIGHT",
                            help="row weight of one training file, by its name without .jsonl (default 1)")
    fit_parser.add_argument("--jobs", type=int, default=1, help="fits to run in parallel; results do not depend on it")
    fit_parser.set_defaults(run=command_fit)
    scores = commands.add_parser("scores")
    scores.add_argument("--model", type=Path, required=True)
    scores.add_argument("--data", type=Path, action="append", required=True)
    scores.add_argument("--rule-layer", type=Path, help="also write the selection built from these rule-layer facts")
    scores.add_argument("--output", type=Path, required=True)
    scores.add_argument("--every", type=int, default=1, help="write every Nth row of each file, and each row the router reads in another form")
    scores.set_defaults(run=command_scores)
    cross = commands.add_parser("crossvalidate")
    cross.add_argument("--model", type=Path, required=True)
    cross.add_argument("--validation", type=Path, action="append", required=True)
    for name in ("rule-layer", "plan", "output"):
        cross.add_argument("--" + name, type=Path, required=True)
    cross.add_argument("--jobs", type=int, default=1, help="splits to run in parallel; results do not depend on it")
    cross.set_defaults(run=command_crossvalidate)
    args = parser.parse_args()
    refuse_heldout(path for value in vars(args).values()
                   for path in (value if isinstance(value, list) else [value]) if isinstance(path, Path))
    INPUT_DIGESTS.clear()
    return args.run(args)


if __name__ == "__main__":
    sys.exit(main())
