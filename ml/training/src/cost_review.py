"""
cost_review.py — Cost view and review-budget curves for Member 1 (§8 of design v5).

Two required plots:
1. COST VIEW [MUST]:
   Expected cost using the cost matrix from config.py.
   Assumptions must be stated clearly in the report.
   cost_fn = missed fraud = transaction amount (dynamic per row)
   cost_fp = false alarm  = COST_FP (fixed review cost, see config.py)

2. REVIEW-BUDGET CURVE [MUST]:
   If analysts can review only the top-k% highest-scored transactions,
   what recall and fraud-amount-caught do we achieve?
   k values: 0.5%, 1%, 2%, 5% (and more if useful).
   This is Figure 3 of the 3-figure demo (§17 of design v5).

3. ABSTENTION CURVE [NICE]:
   Performance on the kept cases when the x% of cases closest to the threshold
   are sent to human review (abstention based on calibrated probability distance
   from the threshold).
   This gives Members 2 and 3 evidence for their uncertainty thresholds.
   Note: the uncertainty METHOD is Member 2's responsibility.

All outputs logged to MLflow as artifacts.
"""

import logging
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score, f1_score, recall_score

from config import COST_FP, FIGURES_DIR, TABLES_DIR, TARGET_COL

logger = logging.getLogger(__name__)


def compute_expected_cost(
    y_true: pd.Series,
    y_prob: np.ndarray,
    amounts: pd.Series,
    threshold: float,
) -> Dict[str, float]:
    """
    Compute expected cost at a given threshold using the cost matrix.

    Cost assumptions (stated as assumptions in the report):
        False Negative (missed fraud) : transaction amount (varies per row)
        False Positive (false alarm)  : COST_FP from config.py (fixed)
        True Negative (correct legit) : 0
        True Positive (correct fraud) : 0

    Args:
        y_true: True labels.
        y_prob: Calibrated probabilities (positive class).
        amounts: Transaction amounts (for fn cost calculation).
        threshold: Decision threshold.

    Returns:
        Dict with keys: total_cost, fn_cost, fp_cost, n_fn, n_fp.
    """
    y = np.asarray(y_true, dtype=int).ravel()
    p = np.asarray(y_prob, dtype=float).ravel()
    amount = np.asarray(amounts, dtype=float).ravel()
    if not (len(y) == len(p) == len(amount)):
        raise ValueError("y_true, y_prob, and amounts must have equal lengths")
    if not np.isfinite(p).all() or not np.isfinite(amount).all():
        raise ValueError("Probabilities and amounts must be finite")
    if np.any((p < 0) | (p > 1)) or np.any(amount < 0):
        raise ValueError("Probabilities must be in [0, 1] and amounts must be nonnegative")
    if not 0 <= threshold <= 1:
        raise ValueError("threshold must be in [0, 1]")

    pred = p >= threshold
    fraud = y == 1
    fp = pred & ~fraud
    fn = ~pred & fraud
    fn_cost = float(amount[fn].sum())
    fp_cost = float(fp.sum() * COST_FP)
    return {
        "total_cost": fn_cost + fp_cost,
        "fn_cost": fn_cost,
        "fp_cost": fp_cost,
        "n_fn": int(fn.sum()),
        "n_fp": int(fp.sum()),
        "cost_per_transaction": (fn_cost + fp_cost) / len(y) if len(y) else 0.0,
        "threshold": float(threshold),
        "assumptions": {
            "missed_fraud_cost": "full transaction amount",
            "false_alert_cost": float(COST_FP),
            "true_positive_cost": 0.0,
            "true_negative_cost": 0.0,
        },
    }


def review_budget_curve(
    y_true: pd.Series,
    y_prob: np.ndarray,
    amounts: pd.Series,
    k_values: Optional[List[float]] = None,
) -> pd.DataFrame:
    """
    Compute recall and fraud-amount-caught for different analyst review budgets.

    At each k (fraction of all transactions), analysts review the top-k%
    highest-scored transactions. We compute:
        recall         : fraction of actual frauds caught
        amount_caught  : sum of fraud amounts caught / total fraud amount

    Args:
        y_true: True labels (fraudTest).
        y_prob: Calibrated probabilities (positive class).
        amounts: Transaction amounts.
        k_values: List of budget fractions, e.g. [0.005, 0.01, 0.02, 0.05].
                  Default: [0.005, 0.01, 0.02, 0.03, 0.05, 0.10].

    Returns:
        DataFrame with columns: k_pct, n_reviewed, recall, amount_caught_pct.
        Written to TABLES_DIR / "review_budget.csv".
    """
    y = np.asarray(y_true, dtype=int).ravel()
    p = np.asarray(y_prob, dtype=float).ravel()
    amount = np.asarray(amounts, dtype=float).ravel()
    if not (len(y) == len(p) == len(amount)):
        raise ValueError("y_true, y_prob, and amounts must have equal lengths")
    if not np.isfinite(p).all() or not np.isfinite(amount).all():
        raise ValueError("Probabilities and amounts must be finite")
    if np.any((p < 0) | (p > 1)) or np.any(amount < 0):
        raise ValueError("Probabilities must be in [0, 1] and amounts must be nonnegative")
    if k_values is None:
        k_values = [0.005, 0.01, 0.02, 0.05, 0.10]
    if any(not 0 <= float(k) <= 1 for k in k_values):
        raise ValueError("Review budget fractions must be in [0, 1]")

    n = len(y)
    n_fraud = int((y == 1).sum())
    total_fraud_amount = float(amount[y == 1].sum())
    order = np.argsort(-p, kind="stable")
    rows = []
    for k in k_values:
        n_reviewed = min(n, int(np.ceil(float(k) * n))) if k > 0 else 0
        chosen = order[:n_reviewed]
        fraud_caught = int((y[chosen] == 1).sum())
        caught_amount = float(amount[chosen][y[chosen] == 1].sum())
        false_alerts = n_reviewed - fraud_caught
        missed = (y == 1).copy()
        missed[chosen] = False
        missed_fraud_cost = float(amount[missed].sum())
        false_alert_cost = float(false_alerts * COST_FP)
        rows.append({
            "k_pct": float(k) * 100.0,
            "n_reviewed": int(n_reviewed),
            "frauds_caught": fraud_caught,
            "false_alerts": int(false_alerts),
            "recall": fraud_caught / n_fraud if n_fraud else 0.0,
            "alerts_per_10000": n_reviewed / n * 10000 if n else 0.0,
            "false_alerts_per_10000": false_alerts / n * 10000 if n else 0.0,
            "amount_caught_pct": caught_amount / total_fraud_amount if total_fraud_amount else 0.0,
            "fraud_prevalence": n_fraud / n if n else 0.0,
            "missed_fraud_cost": missed_fraud_cost,
            "false_alert_cost": false_alert_cost,
            "expected_cost": missed_fraud_cost + false_alert_cost,
            "cost_assumptions": {
                "missed_fraud": "full transaction amount",
                "false_alert": float(COST_FP),
                "reviewed_fraud_review_cost": 0.0,
            },
        })
    return pd.DataFrame(rows)


def expected_cost_threshold_curve(
    y_true: pd.Series,
    y_prob: np.ndarray,
    amounts: pd.Series,
    thresholds: Optional[List[float]] = None,
) -> pd.DataFrame:
    """Compute the configured expected cost across probability thresholds."""
    if thresholds is None:
        thresholds = list(np.linspace(0.01, 0.99, 99))
    rows = []
    for threshold in thresholds:
        result = compute_expected_cost(y_true, y_prob, amounts, float(threshold))
        rows.append(result)
    return pd.DataFrame(rows)


def plot_review_budget_curve(budget_df: pd.DataFrame) -> Path:
    """
    Plot recall and amount-caught vs review budget (%).

    This is Figure 3 of the 3-figure demo (§17 of design v5).
    Saved to FIGURES_DIR / "review_budget_curve.png".

    Args:
        budget_df: Output of review_budget_curve().

    Returns:
        Path to the saved figure.
    """
    if budget_df.empty:
        raise ValueError("budget_df must contain at least one review budget")
    FIGURES_DIR.mkdir(parents=True, exist_ok=True)
    path = FIGURES_DIR / "review_budget_curve.png"
    import matplotlib.pyplot as plt

    fig, ax = plt.subplots(figsize=(8, 5))
    x = budget_df["k_pct"].to_numpy()
    ax.plot(x, budget_df["recall"] * 100, marker="o", label="Fraud recall")
    if "amount_caught_pct" in budget_df:
        ax.plot(x, budget_df["amount_caught_pct"] * 100, marker="s", label="Fraud amount caught")
    ax.set(xlabel="Transactions sent for review (%)", ylabel="Caught (%)", ylim=(0, 100))
    ax.grid(True, alpha=0.25)
    ax.legend()
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)
    return path


def plot_expected_cost_threshold_curve(cost_df: pd.DataFrame, path: Path) -> Path:
    """Save expected transaction cost against the decision threshold."""
    if cost_df.empty:
        raise ValueError("cost_df must contain at least one threshold")
    path.parent.mkdir(parents=True, exist_ok=True)
    import matplotlib.pyplot as plt

    fig, ax = plt.subplots(figsize=(8, 5))
    ax.plot(cost_df["threshold"], cost_df["total_cost"], label="Expected cost")
    ax.set(xlabel="Fraud probability threshold", ylabel="Expected cost (dataset amount units)")
    ax.grid(True, alpha=0.25)
    ax.legend()
    fig.tight_layout()
    fig.savefig(path, dpi=160)
    plt.close(fig)
    return path


def abstention_curve(
    y_true: pd.Series,
    y_prob: np.ndarray,
    threshold: float,
    abstain_fractions: Optional[List[float]] = None,
) -> pd.DataFrame:
    """
    [NICE] Compute performance on kept cases when abstaining on uncertain predictions.

    At each abstention fraction x:
        - Remove the x% of cases whose score is closest to threshold.
        - Compute PR-AUC, F1, recall on the remaining cases.

    This shows how performance improves if uncertain cases are routed to humans.
    Evidence for Member 2 (uncertainty thresholds) and Member 3 (business rules).

    Args:
        y_true: True labels.
        y_prob: Calibrated probabilities.
        threshold: Decision threshold from part C.
        abstain_fractions: E.g. [0.05, 0.10, 0.15, 0.20, 0.25].

    Returns:
        DataFrame with columns: abstain_pct, n_kept, pr_auc, f1, recall.
    """
    y = np.asarray(y_true, dtype=int).ravel()
    p = np.asarray(y_prob, dtype=float).ravel()
    if len(y) != len(p) or not np.isfinite(p).all():
        raise ValueError("Labels and finite probabilities must have equal lengths")
    if len(y) == 0:
        raise ValueError("Cannot calculate an abstention curve on empty data")
    if abstain_fractions is None:
        abstain_fractions = [0.05, 0.10, 0.15, 0.20, 0.25]
    distance = np.abs(p - float(threshold))
    n = len(y)
    rows = []
    for fraction in abstain_fractions:
        if not 0 <= fraction < 1:
            raise ValueError("Abstention fractions must be in [0, 1)")
        n_abstain = int(np.ceil(float(fraction) * n))
        abstain_idx = np.argsort(distance, kind="stable")[:n_abstain]
        keep = np.ones(n, dtype=bool)
        keep[abstain_idx] = False
        y_keep, p_keep = y[keep], p[keep]
        pred = (p_keep >= threshold).astype(int)
        rows.append({
            "abstain_pct": float(fraction) * 100,
            "n_abstained": n_abstain,
            "n_kept": int(keep.sum()),
            "average_precision": float(average_precision_score(y_keep, p_keep)) if len(np.unique(y_keep)) == 2 else None,
            "f1": float(f1_score(y_keep, pred, zero_division=0)),
            "recall": float(recall_score(y_keep, pred, zero_division=0)),
        })
    return pd.DataFrame(rows)
