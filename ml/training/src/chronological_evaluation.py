"""Shared chronological split and reporting helpers for isolated-domain training."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    balanced_accuracy_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    fbeta_score,
    matthews_corrcoef,
    roc_auc_score,
)


SPLIT_ROLES = (
    "train",
    "model_selection",
    "calibrator_fit",
    "calibrator_selection",
    "threshold_selection",
    "conformal_calibration",
)


def _describe(frame: pd.DataFrame) -> dict[str, Any]:
    ts = pd.to_numeric(frame["timestamp"], errors="coerce")
    start = float(ts.min()) if len(ts) else None
    end = float(ts.max()) if len(ts) else None
    return {
        "rows": int(len(frame)),
        "frauds": int(frame["is_fraud"].sum()),
        "fraud_rate": float(frame["is_fraud"].mean()) if len(frame) else 0.0,
        "timestamp_start": start,
        "timestamp_end": end,
        "timestamp_start_utc_anchor": pd.to_datetime(start, unit="s", utc=True).isoformat() if start is not None else None,
        "timestamp_end_utc_anchor": pd.to_datetime(end, unit="s", utc=True).isoformat() if end is not None else None,
    }


def chronological_splits(domain: str, frame: pd.DataFrame) -> tuple[dict[str, pd.DataFrame], list[str]]:
    """Make task-isolated development slices and three chronological test windows.

    Purchase preserves Sparkov's supplied train/test boundary. PaySim uses its
    original chronological ordering and reserves the final 15% for three tests.
    All fractions are row boundaries after chronological sorting, never class
    stratified, so each slice retains its observed natural prevalence.
    """
    frame = frame.sort_values("timestamp", kind="stable").reset_index(drop=True)
    if domain == "purchase" and "source_split" in frame.columns:
        development = frame.loc[frame["source_split"] == "train_csv"].reset_index(drop=True)
        holdout = frame.loc[frame["source_split"] == "test_csv"].reset_index(drop=True)
        fractions = [0.65, 0.73, 0.79, 0.83, 0.90, 1.00]
    else:
        development = frame
        holdout = None
        fractions = [0.53, 0.60, 0.66, 0.70, 0.78, 0.85]

    roles: dict[str, pd.DataFrame] = {}
    start = 0
    for role, end_fraction in zip(SPLIT_ROLES, fractions):
        end = int(len(development) * end_fraction)
        roles[role] = development.iloc[start:end].reset_index(drop=True)
        start = end

    if holdout is None:
        holdout = development.iloc[start:].reset_index(drop=True)
    boundaries = np.linspace(0, len(holdout), 4, dtype=int)
    test_names = []
    for idx in range(3):
        name = f"test_window_{idx + 1}"
        roles[name] = holdout.iloc[boundaries[idx]:boundaries[idx + 1]].reset_index(drop=True)
        test_names.append(name)
    return roles, test_names


def split_metadata(splits: dict[str, pd.DataFrame]) -> dict[str, dict[str, Any]]:
    return {name: _describe(frame) for name, frame in splits.items()}


def wilson_interval(successes: int, total: int, z: float = 1.959963984540054) -> list[float] | None:
    if total <= 0:
        return None
    p = successes / total
    den = 1.0 + z * z / total
    center = (p + z * z / (2.0 * total)) / den
    half = z * math.sqrt((p * (1.0 - p) + z * z / (4.0 * total)) / total) / den
    return [max(0.0, center - half), min(1.0, center + half)]


def _metric_values(y: np.ndarray, p: np.ndarray, threshold: float) -> dict[str, Any]:
    pred = (p >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y, pred, labels=[0, 1]).ravel()
    n = len(y)
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    specificity = tn / (tn + fp) if tn + fp else 0.0
    fpr = fp / (fp + tn) if fp + tn else 0.0
    fnr = fn / (fn + tp) if fn + tp else 0.0
    return {
        "accuracy": float(accuracy_score(y, pred)),
        "all_safe_baseline_accuracy": float(np.mean(y == 0)),
        "average_precision_ap": float(average_precision_score(y, p)) if len(np.unique(y)) == 2 else None,
        "roc_auc": float(roc_auc_score(y, p)) if len(np.unique(y)) == 2 else None,
        "precision": float(precision), "recall": float(recall),
        "specificity": float(specificity), "false_positive_rate": float(fpr),
        "false_negative_rate": float(fnr),
        "balanced_accuracy": float((recall + specificity) / 2.0),
        "mcc": float(matthews_corrcoef(y, pred)) if len(np.unique(pred)) == 2 else 0.0,
        "f1": float(f1_score(y, pred, zero_division=0)),
        "f2": float(fbeta_score(y, pred, beta=2, zero_division=0)),
        "brier_score": float(brier_score_loss(y, p)),
        "tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp),
        "confusion_matrix": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
        "alerts": int(tp + fp), "false_alerts": int(fp),
        "alerts_per_10000": float((tp + fp) / n * 10000) if n else 0.0,
        "false_alerts_per_10000": float(fp / n * 10000) if n else 0.0,
    }


def bootstrap_metric_intervals(
    y: np.ndarray, p: np.ndarray, threshold: float, seed: int = 42, replicates: int = 100,
) -> dict[str, list[float] | None]:
    """Class-stratified percentile intervals; prevalence interval is reported separately."""
    y = np.asarray(y, dtype=int)
    p = np.asarray(p, dtype=float)
    rng = np.random.default_rng(seed)
    by_class = [np.flatnonzero(y == c) for c in (0, 1)]
    if any(len(idx) == 0 for idx in by_class):
        return {}
    names = ("average_precision_ap", "roc_auc", "brier_score", "balanced_accuracy", "mcc", "f1", "f2")
    samples: dict[str, list[float]] = {name: [] for name in names}
    for _ in range(replicates):
        idx = np.concatenate([rng.choice(group, size=len(group), replace=True) for group in by_class])
        rng.shuffle(idx)
        values = _metric_values(y[idx], p[idx], threshold)
        for name in names:
            value = values[name]
            if value is not None and np.isfinite(value):
                samples[name].append(float(value))
    return {
        name: [float(np.quantile(vals, 0.025)), float(np.quantile(vals, 0.975))] if vals else None
        for name, vals in samples.items()
    }


def evaluate_window(
    y_true: np.ndarray,
    probabilities: np.ndarray,
    threshold: float,
    baseline_prevalence: float | None = None,
    seed: int = 42,
    bootstrap_replicates: int = 100,
) -> dict[str, Any]:
    y = np.asarray(y_true, dtype=int)
    p = np.asarray(probabilities, dtype=float)
    if len(y) != len(p) or len(y) == 0:
        raise ValueError("Evaluation labels and probabilities must have equal nonzero lengths")
    if not np.isfinite(p).all() or np.any((p < 0) | (p > 1)):
        raise ValueError("Probabilities must be finite and in [0, 1]")
    m = _metric_values(y, p, threshold)
    prevalence = int(y.sum()) / len(y)
    m["fraud_prevalence"] = prevalence
    baseline = prevalence if baseline_prevalence is None else float(baseline_prevalence)
    if not 0 <= baseline <= 1:
        raise ValueError("baseline_prevalence must be in [0, 1]")
    m["constant_prevalence_baseline_probability"] = baseline
    m["constant_prevalence_brier_baseline"] = float(brier_score_loss(y, np.full(len(y), baseline)))
    m["threshold"] = float(threshold)
    m["confidence_intervals_95"] = {
        "precision_wilson": wilson_interval(m["tp"], m["tp"] + m["fp"]),
        "recall_wilson": wilson_interval(m["tp"], m["tp"] + m["fn"]),
        "specificity_wilson": wilson_interval(m["tn"], m["tn"] + m["fp"]),
        "false_positive_rate_wilson": wilson_interval(m["fp"], m["tn"] + m["fp"]),
        "false_negative_rate_wilson": wilson_interval(m["fn"], m["tp"] + m["fn"]),
        "accuracy_wilson": wilson_interval(m["tn"] + m["tp"], len(y)),
        "fraud_prevalence_wilson": wilson_interval(int(y.sum()), len(y)),
        "bootstrap_method": "100 class-stratified row bootstrap replicates; conditional on observed class counts",
        **bootstrap_metric_intervals(y, p, threshold, seed, bootstrap_replicates),
    }
    return m


def reliability_bins(y_true: np.ndarray, probabilities: np.ndarray, n_bins: int = 10) -> list[dict[str, float | int]]:
    y = np.asarray(y_true, dtype=int)
    p = np.asarray(probabilities, dtype=float)
    if len(y) != len(p) or len(y) == 0:
        raise ValueError("Labels and probabilities must have equal nonzero lengths")
    values, inverse, counts = np.unique(p, return_inverse=True, return_counts=True)
    n_bins = min(int(n_bins), len(values))
    if n_bins < 1:
        return []

    # Keep large probability ties intact as their own bins. Split the remaining
    # distinct scores into approximately equal-frequency groups; this avoids a
    # single large pile of near-zero scores swallowing every other quantile.
    target = len(p) / n_bins
    heavy = np.flatnonzero(counts >= target)
    heavy_set = set(heavy.tolist())
    groups: list[list[int]] = [[int(idx)] for idx in heavy]
    remaining = [idx for idx in range(len(values)) if idx not in heavy_set]
    slots = max(0, n_bins - len(groups))
    if remaining and slots:
        slots = min(slots, len(remaining))
        remaining_rows = int(counts[remaining].sum())
        cursor = 0
        for group_index in range(slots):
            groups_left = slots - group_index
            target_rows = (remaining_rows + groups_left - 1) // groups_left
            group: list[int] = []
            group_rows = 0
            max_to_take = len(remaining) - cursor - (groups_left - 1)
            while cursor < len(remaining) and len(group) < max_to_take:
                score_id = remaining[cursor]
                count = int(counts[score_id])
                if group and abs(group_rows - target_rows) <= abs(group_rows + count - target_rows):
                    break
                group.append(score_id)
                group_rows += count
                cursor += 1
                if group_rows >= target_rows:
                    break
            if not group:
                group = [remaining[cursor]]
                group_rows = int(counts[group[0]])
                cursor += 1
            groups.append(group)
            remaining_rows -= group_rows
    # Preserve score ordering on the x-axis, including heavy tie bins.
    groups.sort(key=lambda group: values[group[0]])
    result = []
    for index, score_ids in enumerate(groups):
        mask = np.isin(inverse, score_ids)
        if mask.any():
            result.append({
                "bin": index + 1,
                "rows": int(mask.sum()),
                "mean_predicted_probability": float(p[mask].mean()),
                "observed_fraud_rate": float(y[mask].mean()),
            })
    return result


def plot_reliability(y_true: np.ndarray, probabilities: np.ndarray, path: Path, title: str) -> None:
    import matplotlib.pyplot as plt

    bins = reliability_bins(y_true, probabilities)
    path.parent.mkdir(parents=True, exist_ok=True)
    fig, ax = plt.subplots(figsize=(6, 6))
    ax.plot([0, 1], [0, 1], linestyle="--", color="gray", label="Perfect calibration")
    ax.plot(
        [row["mean_predicted_probability"] for row in bins],
        [row["observed_fraud_rate"] for row in bins],
        marker="o", label="Model",
    )
    ax.set(xlabel="Mean predicted fraud probability", ylabel="Observed fraud rate", title=title)
    ax.set_xlim(left=0)
    ax.set_ylim(bottom=0)
    ax.grid(True, alpha=0.25)
    ax.legend()
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)
