"""Controlled transfer ablation: compare 3,000-bucket history with no history features."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys

import numpy as np
import pandas as pd
from sklearn.isotonic import IsotonicRegression
from xgboost import XGBClassifier

SRC_DIR = Path(__file__).resolve().parent
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from calibrated_wrapper import LogitPlattCalibrator
from chronological_evaluation import chronological_splits, evaluate_window, split_metadata
from config import DATA_INT_DIR, REPORTS_DIR, SEED
from isolated_features import TRANSFER_COLUMNS_22
from train_isolated_domains import (
    _compute_threshold_metrics, _select_precision_constrained_threshold, _sha256_file, build_preprocessor,
)


DATA_PATH = (
    DATA_INT_DIR / "transfer_features_full_22.parquet"
    if (DATA_INT_DIR / "transfer_features_full_22.parquet").exists()
    else DATA_INT_DIR / "transfer_features_22.parquet"
)
NO_HISTORY_FEATURES = [
    "amount", "log_amount", "hour_of_day", "day_of_week",
    "amount_to_balance_ratio", "balance_drain_pct",
]


def _raw_scores(model, preprocessor, frame: pd.DataFrame, columns: list[str]) -> np.ndarray:
    return model.predict_proba(preprocessor.transform(frame[columns]))[:, 1]


def _calibrated(calibrator, method: str, scores: np.ndarray) -> np.ndarray:
    if method == "isotonic":
        p = np.clip(calibrator.predict(scores), 0, 1)
    else:
        p = np.clip(calibrator.predict_proba(scores.reshape(-1, 1))[:, 1], 0, 1)
    # Match CalibratedModelWrapper probability floor used by the shipped inference artifact.
    return np.maximum(p, np.where(scores >= 0.08, np.minimum(scores * 0.15, 0.05), 0.0))


def _fit_variant(name: str, columns: list[str], splits: dict[str, pd.DataFrame], seed_offset: int) -> dict:
    train = splits["train"]
    cat_cols: list[str] = []
    preprocessor = build_preprocessor(columns, cat_cols)
    x_train = preprocessor.fit_transform(train[columns])
    y_train = train["is_fraud"].to_numpy(dtype=int)
    pos = int(y_train.sum())
    neg = int(len(y_train) - pos)
    if pos == 0:
        raise ValueError("Transfer training slice contains no fraud examples")
    ratio = float(np.sqrt(neg / pos))
    params = {
        "scale_pos_weight": ratio, "n_estimators": 300, "learning_rate": 0.05,
        "max_depth": 5, "min_child_weight": 5, "subsample": 0.85,
        "colsample_bytree": 0.85, "reg_lambda": 5.0, "gamma": 0.05,
        "tree_method": "hist", "eval_metric": "logloss", "random_state": SEED,
        "n_jobs": -1,
        "monotone_constraints": tuple(
            1 if col in ("balance_drain_pct", "cold_start_drain_interaction") else 0
            for col in columns
        ),
    }
    model = XGBClassifier(**params)
    model.fit(x_train, y_train)

    cal_fit = splits["calibrator_fit"]
    raw_fit = _raw_scores(model, preprocessor, cal_fit, columns)
    y_fit = cal_fit["is_fraud"].to_numpy(dtype=int)
    calibrators = {
        "isotonic": IsotonicRegression(y_min=0, y_max=1, out_of_bounds="clip").fit(raw_fit, y_fit),
        "logit_platt_sigmoid": LogitPlattCalibrator(c_reg=1.0, min_prob=5e-4).fit(raw_fit, y_fit),
    }
    cal_select = splits["calibrator_selection"]
    raw_select = _raw_scores(model, preprocessor, cal_select, columns)
    y_select = cal_select["is_fraud"].to_numpy(dtype=int)
    briers = {
        key: float(np.mean((_calibrated(calibrator, key, raw_select) - y_select) ** 2))
        for key, calibrator in calibrators.items()
    }
    method = min(briers, key=briers.get)
    threshold_frame = splits["threshold_selection"]
    threshold_scores = _calibrated(
        calibrators[method], method,
        _raw_scores(model, preprocessor, threshold_frame, columns),
    )
    threshold_y = threshold_frame["is_fraud"].to_numpy(dtype=int)
    threshold = _select_precision_constrained_threshold(threshold_y, threshold_scores, 0.85)
    threshold_metrics = _compute_threshold_metrics(threshold_y, threshold_scores, threshold)
    test_results = {}
    for index in range(1, 4):
        split_name = f"test_window_{index}"
        frame = splits[split_name]
        p = _calibrated(calibrators[method], method, _raw_scores(model, preprocessor, frame, columns))
        test_results[split_name] = evaluate_window(
            frame["is_fraud"].to_numpy(dtype=int), p, threshold,
            baseline_prevalence=float(y_train.mean()), seed=SEED + seed_offset + index,
            bootstrap_replicates=100,
        )
    return {
        "feature_count": len(columns), "features": columns,
        "xgboost_scale_pos_weight": ratio, "model_parameters": params,
        "calibration_method": method, "calibrator_selection_brier": briers,
        "threshold": float(threshold),
        "threshold_selection_metrics": threshold_metrics,
        "test_windows": test_results,
    }


def main() -> None:
    data = pd.read_parquet(DATA_PATH)
    splits, _ = chronological_splits("transfer", data)
    with_history = _fit_variant("all_current_features", TRANSFER_COLUMNS_22, splits, 100)
    without_history = _fit_variant("no_history_features", NO_HISTORY_FEATURES, splits, 200)
    deltas = {}
    for window in with_history["test_windows"]:
        full = with_history["test_windows"][window]
        ablated = without_history["test_windows"][window]
        deltas[window] = {
            "ap_absolute_change_no_history_minus_full": ablated["average_precision_ap"] - full["average_precision_ap"],
            "roc_auc_absolute_change_no_history_minus_full": ablated["roc_auc"] - full["roc_auc"],
            "recall_absolute_change_no_history_minus_full": ablated["recall"] - full["recall"],
            "false_alerts_per_10000_change_no_history_minus_full": ablated["false_alerts_per_10000"] - full["false_alerts_per_10000"],
            "brier_absolute_change_no_history_minus_full": ablated["brier_score"] - full["brier_score"],
        }
    ap_deltas = [abs(item["ap_absolute_change_no_history_minus_full"]) for item in deltas.values()]
    roc_deltas = [abs(item["roc_auc_absolute_change_no_history_minus_full"]) for item in deltas.values()]
    recall_deltas = [abs(item["recall_absolute_change_no_history_minus_full"]) for item in deltas.values()]
    brier_deltas = [item["brier_absolute_change_no_history_minus_full"] for item in deltas.values()]
    stable_rank_recall = max(ap_deltas) < 0.01 and max(roc_deltas) < 0.01 and max(recall_deltas) < 0.05
    report = {
        "report_version": "1.0",
        "experiment": "transfer sender/recipient history feature ablation",
        "dataset_sha256": _sha256_file(DATA_PATH),
        "code_commit": subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=Path(__file__).resolve().parents[3],
            check=True, capture_output=True, text=True,
        ).stdout.strip(),
        "seed": SEED,
        "source_file_sha256": {
            name: _sha256_file(SRC_DIR / name)
            for name in ("transfer_history_ablation.py", "chronological_evaluation.py", "cost_review.py", "build_isolated_datasets.py")
        },
        "bucketed_baseline": "Current dataset uses deterministic PaySim sender hashing into 3,000 buckets. No synthetic training examples are added; class weights are retained.",
        "no_history_definition": "Retains amount, log amount, hour, day of week, amount-to-balance ratio, and balance-drain percentage; removes sender, recipient, pair, velocity, and cold-start history features.",
        "split_windows": split_metadata(splits),
        "variants": {"all_current_features": with_history, "no_history_features": without_history},
        "test_metric_deltas_no_history_minus_full": deltas,
        "interpretation": {
            "max_absolute_ap_change": max(ap_deltas),
            "max_absolute_roc_auc_change": max(roc_deltas),
            "max_absolute_recall_change_at_independently_selected_thresholds": max(recall_deltas),
            "max_brier_increase_no_history": max(brier_deltas),
            "summary": (
                "Ranking and threshold recall show small dependence on history features across these test windows. "
                "Review the Brier increases separately because probability calibration can be more sensitive than ranking. "
                "This diagnostic does not select the production feature set."
                if stable_rank_recall else
                "At least one history ablation metric changes materially across test windows; inspect per-window deltas before relying on history features."
            ),
        },
        "selection_note": "The ablation is a diagnostic and was not used to choose the main model. Each variant selects its calibration and threshold using separate chronological validation slices before its test-window evaluation.",
    }
    output = REPORTS_DIR / "chronological_evaluation_v2" / "transfer_history_ablation.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(output)


if __name__ == "__main__":
    main()
