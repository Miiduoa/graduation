"""Train a bounded, offline schema retriever from synthetic teacher targets.

This is real CPU optimization of a small multilabel linear student, not LoRA
training of the production language model. Only train/validation files are read;
heldout.jsonl is exclusively an evaluation input.
"""
from __future__ import annotations

import argparse
from collections import Counter
import importlib.metadata
import hashlib
import json
import math
from pathlib import Path

from dataset import FEATURE_VERSION, LABELS, eligible_question, features, file_sha256, parse_rows, validate_partitions


def train(data_dir: Path) -> tuple[dict, dict]:
    import numpy as np
    from scipy.sparse import csr_matrix
    from sklearn.linear_model import LogisticRegression

    train_path, valid_path = data_dir / "train.jsonl", data_dir / "validation.jsonl"
    train_bytes, valid_bytes = train_path.read_bytes(), valid_path.read_bytes()
    training = parse_rows(train_bytes, "train", train_path.name)
    validation = parse_rows(valid_bytes, "validation", valid_path.name)
    validate_partitions({"train": training, "validation": validation})
    document_frequency = Counter(f for row in training for f in features(row["text"]))
    vocabulary = sorted(sorted((f for f, count in document_frequency.items() if count >= 2),
                               key=lambda f: (-document_frequency[f], f))[:3000])
    if not vocabulary:
        raise ValueError("training vocabulary is empty")
    indices = {feature: i for i, feature in enumerate(vocabulary)}

    def matrix(rows):
        values, cols, offsets, coverages = [], [], [0], []
        for row in rows:
            generated = features(row["text"])
            active = sorted(indices[f] for f in generated if f in indices)
            coverages.append(len(active) / max(1, len(generated))
                             if len(active) >= 2 and eligible_question(row["text"]) else 0)
            values.extend([1 / math.sqrt(len(active))] * len(active) if active else [])
            cols.extend(active)
            offsets.append(len(cols))
        return csr_matrix((values, cols, offsets), shape=(len(rows), len(vocabulary))), np.array(coverages)

    x_train, _ = matrix(training)
    x_valid, coverage = matrix(validation)
    targets = np.array([[label in row["labels"] for label in LABELS] for row in training], dtype=int)
    expected = np.array([[label in row["labels"] for label in LABELS] for row in validation], dtype=int)
    if np.any(targets.sum(axis=0) < 15) or np.any(expected.sum(axis=0) < 3):
        raise ValueError("each label needs at least 15 train and 3 validation positives")
    # Tune only regularization and thresholds on validation. No held-out query
    # or target can influence these values; output remains deterministic.
    best = None
    diagnostics = []
    for regularization in (2.0, 8.0, 32.0):
        estimators = []
        for col in range(len(LABELS)):
            estimator = LogisticRegression(C=regularization, class_weight="balanced", solver="liblinear",
                                           random_state=17, max_iter=2000, tol=1e-8)
            estimator.fit(x_train, targets[:, col])
            estimators.append(estimator)
        scores = np.column_stack([estimator.predict_proba(x_valid)[:, 1] for estimator in estimators])
        for minimum_coverage in (0.15, 0.25, 0.35):
            thresholds, counts, predictions = [], [], np.zeros_like(expected)
            for col, label in enumerate(LABELS):
                chosen = (0.0, 1.01, 0, 0)
                for threshold in [round(0.50 + step * 0.01, 2) for step in range(48)]:
                    selected = (scores[:, col] >= threshold) & (coverage >= minimum_coverage)
                    tp = int((selected & (expected[:, col] == 1)).sum())
                    fp = int((selected & (expected[:, col] == 0)).sum())
                    fn = int(((~selected) & (expected[:, col] == 1)).sum())
                    precision = tp / max(1, tp + fp)
                    f_half = 1.25 * tp / max(1, 1.25 * tp + 0.25 * fn + fp)
                    if tp >= 3 and precision >= 0.90 and f_half > chosen[0]:
                        chosen = (f_half, threshold, tp, fp)
                _, threshold, tp, fp = chosen
                thresholds.append(threshold)
                predictions[:, col] = (scores[:, col] >= threshold) & (coverage >= minimum_coverage)
                counts.append({"label": label, "truePositive": tp, "falsePositive": fp, "threshold": threshold})
            tp = int(((predictions == 1) & (expected == 1)).sum())
            fp = int(((predictions == 1) & (expected == 0)).sum())
            fn = int(((predictions == 0) & (expected == 1)).sum())
            score = 1.25 * tp / max(1, 1.25 * tp + 0.25 * fn + fp)
            diagnostics.append({"C": regularization, "minimumCoverage": minimum_coverage,
                                "validationF0_5": round(score, 6), "labels": counts})
            if best is None or score > best[0]:
                best = (score, regularization, minimum_coverage, estimators, thresholds, counts)
    assert best is not None
    score, regularization, minimum_coverage, estimators, thresholds, counts = best
    train_hash = hashlib.sha256(train_bytes).hexdigest()
    valid_hash = hashlib.sha256(valid_bytes).hexdigest()
    versions = {name: importlib.metadata.version(name) for name in ("numpy", "scipy", "scikit-learn")}
    identity = hashlib.sha256(json.dumps({"train": train_hash, "valid": valid_hash,
        "C": regularization, "coverage": minimum_coverage, "thresholds": thresholds,
        "features": FEATURE_VERSION, "versions": versions}, sort_keys=True).encode()).hexdigest()[:16]
    model = {
        "schemaVersion": 1,
        "modelId": f"nuni-tool-retrieval-v1-{identity}",
        "featureVersion": FEATURE_VERSION,
        "vocabulary": vocabulary,
        "minimumCoverage": minimum_coverage,
        "maxLabels": 3,
        "labels": [{
            "id": label,
            "bias": round(float(estimators[i].intercept_[0]), 8),
            "threshold": thresholds[i],
            "weights": {f: round(float(estimators[i].coef_[0, j]), 8) for j, f in enumerate(vocabulary)},
        } for i, label in enumerate(LABELS)],
        "training": {
            "kind": "supervised-hard-target-tool-retrieval",
            "teacher": "assistant-authored-synthetic",
            "trainSha256": train_hash,
            "validationSha256": valid_hash,
            "trainRows": len(training),
            "validationRows": len(validation),
            "algorithm": "one-vs-rest L2 logistic regression",
            "C": regularization,
            "seed": 17,
            "versions": versions,
            "heldoutUsedForTraining": False,
            "productionLanguageModelTrained": False,
        },
    }
    report = {"modelId": model["modelId"], "training": model["training"], "vocabularySize": len(vocabulary),
              "selectedValidationF0_5": round(score, 6), "validationSelection": counts,
              "search": diagnostics, "scope": "synthetic tool retrieval; not end-to-end task completion"}
    return model, report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path(__file__).parent / "data")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    model, report = train(args.data_dir)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(model, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    report["modelSha256"] = file_sha256(args.output)
    report["modelBytes"] = args.output.stat().st_size
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("modelId", "vocabularySize", "modelBytes", "modelSha256")}, ensure_ascii=False))


if __name__ == "__main__":
    main()
