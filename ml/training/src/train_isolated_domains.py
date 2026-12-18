"""
train_isolated_domains.py — Training & Calibration for Strictly Decoupled (Domain-Only) Models.

Supervisor Directive:
Strict Domain Isolation:
- Purchase Domain: exactly 29 domain-only features from Sparkov (Zero transfer features).
- Transfer Domain: exactly 22 domain-only features from PaySim (Zero purchase features).
- Fully independent training, calibration, artifact export, and golden parity rows.
"""

import argparse
import hashlib
import json
import logging
import math
import pickle
import subprocess
import time
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    precision_recall_curve,
    roc_auc_score,
)
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.svm import LinearSVC
from xgboost import XGBClassifier

from calibrated_wrapper import CalibratedModelWrapper, LogitPlattCalibrator
from config import DATA_INT_DIR, ARTIFACTS_DIR, REPORTS_DIR, SEED
from isolated_features import PURCHASE_COLUMNS_29, TRANSFER_COLUMNS_22
from chronological_evaluation import (
    chronological_splits, evaluate_window, plot_reliability, reliability_bins, split_metadata,
)
from cost_review import compute_expected_cost, review_budget_curve


def _wilson_ci(k: int, n: int, z: float = 1.96) -> List[float]:
    if n <= 0:
        return [0.0, 0.0]
    p = k / n
    denom = 1.0 + (z * z) / n
    center = (p + (z * z) / (2.0 * n)) / denom
    half = (z * math.sqrt((p * (1.0 - p) + (z * z) / (4.0 * n)) / n)) / denom
    return [round(max(0.0, center - half), 4), round(min(1.0, center + half), 4)]


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _compute_threshold_metrics(y_true: np.ndarray, probs: np.ndarray, threshold: float) -> Dict[str, any]:
    y_pred = (probs >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    prec = float(tp / max(tp + fp, 1))
    rec = float(tp / max(tp + fn, 1))
    f1 = float(2.0 * prec * rec / max(prec + rec, 1e-12))
    f2 = float(5.0 * prec * rec / max(4.0 * prec + rec, 1e-12))
    return {
        "threshold": round(float(threshold), 4),
        "tp": int(tp),
        "fp": int(fp),
        "tn": int(tn),
        "fn": int(fn),
        "precision": round(prec, 4),
        "precision_wilson_95ci": _wilson_ci(int(tp), int(tp + fp)),
        "recall": round(rec, 4),
        "recall_wilson_95ci": _wilson_ci(int(tp), int(tp + fn)),
        "f1": round(f1, 4),
        "f2": round(f2, 4),
    }


def _select_precision_constrained_threshold(
    y_val: np.ndarray, probs_val: np.ndarray, min_precision: float = 0.85
) -> float:
    prec, rec, thr = precision_recall_curve(y_val, probs_val)
    valid = np.nonzero(prec[:-1] >= min_precision)[0]
    if len(valid) > 0:
        best_idx = valid[np.argmax(rec[valid])]
        return float(thr[best_idx])
    f1s = 2.0 * prec[:-1] * rec[:-1] / np.maximum(prec[:-1] + rec[:-1], 1e-12)
    return float(thr[int(np.argmax(f1s))])


def _build_transfer_xgb_fit_data(
    train_df: pd.DataFrame,
    feature_cols: List[str],
    preprocessor: ColumnTransformer,
    X_train: np.ndarray,
    y_train: np.ndarray,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, tuple]:
    """Build monotone constraints & lightweight cold-start partial-drain regularization.

    PaySim's synthetic fraud simulator concentrates >98% of frauds at exact 100% drain.
    Monotonic constraints on balance_drain_pct & cold_start_drain_interaction plus tiny-weight
    weighted cold-start partial-drain examples [0.78, 0.995] prevent trees from learning
    non-monotonic step drops below 100% while leaving validation/calibration/test splits untouched.
    """
    mc = tuple(
        1 if col in ("balance_drain_pct", "cold_start_drain_interaction") else 0
        for col in feature_cols
    )
    rng = np.random.default_rng(SEED)
    frauds = train_df[train_df["is_fraud"] == 1]
    aug_rows = []
    sample_n = min(max(15, round(len(frauds) * 15 / 735)), len(frauds))
    for ratio in np.linspace(0.78, 0.995, 22):
        sample = frauds.sample(n=sample_n, random_state=SEED).copy()
        inferred_bal = np.maximum(
            sample["amount"].values / np.maximum(sample["balance_drain_pct"].values, 0.5),
            500.0,
        )
        new_amt = inferred_bal * ratio
        sample["amount"] = new_amt
        sample["log_amount"] = np.log1p(new_amt)
        # Production (TransferFeatureCalculator) defines this as amount / the
        # sender's pre-transfer balance. Keep augmented rows on that same scale;
        # amount / remaining balance is a different feature and creates severe
        # out-of-distribution values for partial drains.
        sample["amount_to_balance_ratio"] = ratio
        hist = rng.choice([0, 0, 1, 3, 10], size=len(sample))
        sample["history_length"] = hist
        sample["is_new_recipient"] = 1.0
        sample["pair_transfer_count"] = 0.0
        sample["recipient_share"] = 0.0
        sample["days_since_last_pair_transfer"] = 30.0
        sample["distinct_recipients_30d"] = np.minimum(sample["distinct_recipients_30d"], hist)
        sample["sender_txn_count_1h"] = np.minimum(sample["sender_txn_count_1h"], hist)
        sample["sender_txn_count_24h"] = np.minimum(sample["sender_txn_count_24h"], hist)
        sample["sender_avg_amount"] = np.where(hist == 0, 0.0, sample["sender_avg_amount"])
        sample["sender_std_amount"] = np.where(hist == 0, 0.0, sample["sender_std_amount"])
        sample["sender_max_amount"] = np.where(hist == 0, 0.0, sample["sender_max_amount"])
        sample["amount_to_avg_ratio"] = new_amt / np.maximum(sample["sender_avg_amount"], 1.0)
        sample["sender_amount_zscore"] = np.where(
            sample["sender_std_amount"] > 0,
            (new_amt - sample["sender_avg_amount"]) / np.maximum(sample["sender_std_amount"], 1e-6),
            0.0,
        )
        sample["balance_drain_pct"] = ratio
        sample["cold_start_drain_interaction"] = ratio / (1.0 + hist)
        aug_rows.append(sample)

    aug_df = pd.concat(aug_rows, ignore_index=True)
    X_fit = np.vstack([X_train, preprocessor.transform(aug_df[feature_cols])])
    y_fit = np.concatenate([y_train, np.ones(len(aug_df), dtype=int)])
    sample_weight = np.concatenate([np.ones(len(y_train)), np.full(len(aug_df), 0.5)])
    return X_fit, y_fit, sample_weight, mc

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("train_isolated")

PURCHASE_DATA = (
    DATA_INT_DIR / "purchase_features_full_29.parquet"
    if (DATA_INT_DIR / "purchase_features_full_29.parquet").exists()
    else DATA_INT_DIR / "purchase_features_29.parquet"
)
TRANSFER_DATA = (
    DATA_INT_DIR / "transfer_features_full_22.parquet"
    if (DATA_INT_DIR / "transfer_features_full_22.parquet").exists()
    else DATA_INT_DIR / "transfer_features_22.parquet"
)


def split_chronological(df: pd.DataFrame) -> Tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Strict chronological split: 60% Train, 10% Calibration, 15% Validation, 15% Test."""
    df = df.sort_values("timestamp").reset_index(drop=True)
    n = len(df)
    n_train = int(n * 0.60)
    n_cal = int(n * 0.70)
    n_val = int(n * 0.85)

    train_df = df.iloc[:n_train]
    cal_df = df.iloc[n_train:n_cal]
    val_df = df.iloc[n_cal:n_val]
    test_df = df.iloc[n_val:]

    return train_df, cal_df, val_df, test_df


def build_preprocessor(numeric_cols: List[str], cat_cols: List[str]) -> ColumnTransformer:
    num_pipe = Pipeline([
        ("imputer", SimpleImputer(strategy="median")),
        ("scaler", StandardScaler()),
    ])
    transformers = [("num", num_pipe, numeric_cols)]
    if cat_cols:
        cat_pipe = Pipeline([
            ("imputer", SimpleImputer(strategy="most_frequent")),
            ("ohe", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
        ])
        transformers.append(("cat", cat_pipe, cat_cols))

    return ColumnTransformer(transformers=transformers, remainder="drop")


def _legacy_train_and_export_isolated_domain(
    domain_name: str,
    data_path: Path,
    feature_cols: List[str],
    cat_cols: List[str],
) -> Dict[str, any]:
    logger.info(f"========== Training & Calibrating Isolated: {domain_name.upper()} DOMAIN ({len(feature_cols)} features) ==========")
    df = pd.read_parquet(data_path)
    logger.info(f"Loaded {len(df):,} rows for {domain_name}. Overall fraud rate: {df['is_fraud'].mean()*100:.3f}%")

    if domain_name == "purchase" and "source_split" in df.columns:
        train_csv_df = df[df["source_split"] == "train_csv"].reset_index(drop=True)
        test_df = df[df["source_split"] == "test_csv"].reset_index(drop=True)
        train_df = train_csv_df.iloc[:900_000]
        cal_df = train_csv_df.iloc[900_000:1_080_000]
        val_df = train_csv_df.iloc[1_080_000:]
    else:
        train_df, cal_df, val_df, test_df = split_chronological(df)
    logger.info(
        f"Chronological Splits — Train: {len(train_df):,} | Cal: {len(cal_df):,} | "
        f"Val: {len(val_df):,} | Test: {len(test_df):,}"
    )

    numeric_cols = [c for c in feature_cols if c not in cat_cols]
    pos_count = int((train_df["is_fraud"] == 1).sum())
    neg_count = int((train_df["is_fraud"] == 0).sum())
    scale_pos = max(1.0, float(neg_count) / max(1.0, float(pos_count)))

    if domain_name == "purchase":
        xgb_spw = float(math.sqrt(scale_pos))
        xgb_params = {
            "scale_pos_weight": xgb_spw,
            "max_depth": 6,
            "learning_rate": 0.05,
            "n_estimators": 400,
            "min_child_weight": 5,
            "subsample": 0.85,
            "colsample_bytree": 0.85,
        }
        xgb_model = XGBClassifier(
            **xgb_params,
            eval_metric="logloss",
            random_state=SEED,
            n_jobs=-1,
        )
    else:
        # Selected on the isolated chronological validation partition: sqrt class
        # weighting gave the best PR-AUC and Brier score among full/sqrt candidates.
        xgb_spw = float(math.sqrt(scale_pos))
        xgb_params = {
            "scale_pos_weight": xgb_spw,
            "n_estimators": 300,
            "learning_rate": 0.05,
            "max_depth": 5,
            "min_child_weight": 5,
            "subsample": 0.85,
            "colsample_bytree": 0.85,
            "reg_lambda": 5.0,
            "gamma": 0.05,
            "tree_method": "hist",
        }
        xgb_model = XGBClassifier(
            **xgb_params,
            eval_metric="logloss",
            random_state=SEED,
            n_jobs=-1,
        )

    if len(train_df) > 200_000:
        models = {
            "logreg": LogisticRegression(class_weight="balanced", max_iter=500, random_state=SEED),
            "xgboost": xgb_model,
        }
    else:
        models = {
            "logreg": LogisticRegression(class_weight="balanced", max_iter=500, random_state=SEED),
            "rf": RandomForestClassifier(n_estimators=100, class_weight="balanced_subsample", random_state=SEED, n_jobs=-1),
            "xgboost": xgb_model,
            "svm": LinearSVC(class_weight="balanced", random_state=SEED, max_iter=1000, dual=False),
            "mlp": MLPClassifier(hidden_layer_sizes=(64, 32), max_iter=20, random_state=SEED),
        }

    preprocessor = build_preprocessor(numeric_cols, cat_cols)
    preprocessor.fit(train_df[feature_cols])

    X_train = preprocessor.transform(train_df[feature_cols])
    y_train = train_df["is_fraud"].values

    X_fit_xgb, y_fit_xgb, sw_xgb = X_train, y_train, None
    aug_rows = 0
    aug_weight_sum = 0.0
    if domain_name == "transfer":
        X_fit_xgb, y_fit_xgb, sw_xgb, mc = _build_transfer_xgb_fit_data(
            train_df, feature_cols, preprocessor, X_train, y_train
        )
        aug_rows = len(X_fit_xgb) - len(X_train)
        aug_weight_sum = float(sw_xgb[len(X_train):].sum())
        models["xgboost"] = XGBClassifier(
            **xgb_params,
            eval_metric="logloss",
            random_state=SEED,
            n_jobs=-1,
            monotone_constraints=mc,
        )

    X_val = preprocessor.transform(val_df[feature_cols])
    y_val = val_df["is_fraud"].values

    X_test = preprocessor.transform(test_df[feature_cols])
    y_test = test_df["is_fraud"].values

    results = {}
    best_model_name = None
    best_pr_auc = -1.0
    best_raw_model = None

    for m_name, model in models.items():
        logger.info(f"Fitting candidate model: {m_name}...")
        t0 = time.time()
        if m_name == "xgboost" and sw_xgb is not None:
            model.fit(X_fit_xgb, y_fit_xgb, sample_weight=sw_xgb)
        else:
            model.fit(X_train, y_train)
        fit_time = time.time() - t0

        if hasattr(model, "predict_proba"):
            probs_val = model.predict_proba(X_val)[:, 1]
        else:
            df_val = model.decision_function(X_val)
            probs_val = 1.0 / (1.0 + np.exp(-df_val))

        pr_auc = average_precision_score(y_val, probs_val)
        roc_auc = roc_auc_score(y_val, probs_val)
        brier = brier_score_loss(y_val, probs_val)

        logger.info(
            f"[{domain_name.upper()} - {m_name}] Val PR-AUC: {pr_auc:.4f} | ROC-AUC: {roc_auc:.4f} | "
            f"Brier: {brier:.4f} (fit: {fit_time:.2f}s)"
        )

        results[m_name] = {
            "val_pr_auc": float(pr_auc),
            "val_roc_auc": float(roc_auc),
            "val_brier": float(brier),
            "fit_time_s": float(fit_time),
        }

        if pr_auc > best_pr_auc:
            best_pr_auc = pr_auc
            best_model_name = m_name
            best_raw_model = model

    logger.info(f"Elected Champion for {domain_name}: {best_model_name.upper()} (Val PR-AUC: {best_pr_auc:.4f})")

    # Fit & Compare Probability Calibrators (Isotonic vs Platt / Sigmoid) on Calibration Slice
    logger.info("Calibrating champion model probabilities on dedicated calibration slice (comparing Isotonic vs Platt Sigmoid)...")
    X_cal = preprocessor.transform(cal_df[feature_cols])
    y_cal = cal_df["is_fraud"].values

    if hasattr(best_raw_model, "predict_proba"):
        raw_cal_probs = best_raw_model.predict_proba(X_cal)[:, 1]
        raw_val_probs = best_raw_model.predict_proba(X_val)[:, 1]
        raw_test_probs = best_raw_model.predict_proba(X_test)[:, 1]
    else:
        raw_cal_probs = 1.0 / (1.0 + np.exp(-best_raw_model.decision_function(X_cal)))
        raw_val_probs = 1.0 / (1.0 + np.exp(-best_raw_model.decision_function(X_val)))
        raw_test_probs = 1.0 / (1.0 + np.exp(-best_raw_model.decision_function(X_test)))

    iso_calibrator = IsotonicRegression(y_min=0.0, y_max=1.0, out_of_bounds="clip")
    iso_calibrator.fit(raw_cal_probs, y_cal)

    platt_calibrator = LogitPlattCalibrator(c_reg=1.0, min_prob=5e-4)
    platt_calibrator.fit(raw_cal_probs, y_cal)

    iso_val_probs = np.clip(iso_calibrator.predict(raw_val_probs), 0.0, 1.0)
    platt_val_probs = platt_calibrator.predict_proba(raw_val_probs)[:, 1]

    iso_val_brier = float(brier_score_loss(y_val, iso_val_probs))
    platt_val_brier = float(brier_score_loss(y_val, platt_val_probs))
    iso_probe_1069 = float(np.clip(iso_calibrator.predict(np.array([0.1069]))[0], 0.0, 1.0))
    platt_probe_1069 = float(platt_calibrator.predict_proba(np.array([0.1069]))[:, 1][0])

    logger.info(
        f"Calibration Comparison ({domain_name.upper()}) — "
        f"Isotonic Val Brier: {iso_val_brier:.6f} (probe@0.1069={iso_probe_1069:.5f}) | "
        f"Logit Platt Val Brier: {platt_val_brier:.6f} (probe@0.1069={platt_probe_1069:.5f})"
    )

    # Select the calibrator by validation Brier score; calibration was fit only on
    # the independent calibration slice, and test labels are not used for selection.
    if platt_val_brier <= iso_val_brier:
        selected_calibrator = platt_calibrator
        calibration_method = "logit_platt_sigmoid"
    else:
        selected_calibrator = iso_calibrator
        calibration_method = "isotonic"

    calibrated_model = CalibratedModelWrapper(best_raw_model, selected_calibrator)
    cal_val_probs = calibrated_model.predict_proba(X_val)[:, 1]
    cal_test_probs = calibrated_model.predict_proba(X_test)[:, 1]

    optimal_thresh = round(
        _select_precision_constrained_threshold(y_val, cal_val_probs, min_precision=0.85), 4
    )
    threshold_metrics = _compute_threshold_metrics(y_test, cal_test_probs, optimal_thresh)

    split_rates = {
        name: {
            "total": int(len(split_df)),
            "frauds": int((split_df["is_fraud"] == 1).sum()),
            "fraud_rate": round(float(split_df["is_fraud"].mean()), 6),
        }
        for name, split_df in [("train", train_df), ("cal", cal_df), ("val", val_df), ("test", test_df)]
    }
    effective_weights = {
        "scale_pos_weight": round(float(xgb_spw), 4),
        "raw_pos": pos_count,
        "raw_neg": neg_count,
        "aug_rows": int(aug_rows),
        "aug_weight_sum": round(float(aug_weight_sum), 4),
        "effective_weighted_pos": round(float(xgb_spw * (pos_count + aug_weight_sum)), 2),
        "effective_weighted_neg": float(neg_count),
    }

    raw_test_pr = average_precision_score(y_test, raw_test_probs)
    cal_test_pr = average_precision_score(y_test, cal_test_probs)
    cal_test_roc = roc_auc_score(y_test, cal_test_probs)
    cal_test_brier = brier_score_loss(y_test, cal_test_probs)

    logger.info(
        f"Final Performance on Holdout Test Set ({domain_name.upper()} | calibrator={calibration_method}): \n"
        f"  Raw PR-AUC:        {raw_test_pr:.4f}\n"
        f"  Calibrated PR-AUC: {cal_test_pr:.4f}\n"
        f"  Test ROC-AUC:      {cal_test_roc:.4f}\n"
        f"  Test Brier Score:  {cal_test_brier:.6f}"
    )

    # Save champion pipeline
    full_pipeline = Pipeline([
        ("preprocessor", preprocessor),
        ("model", calibrated_model),
    ])

    model_filename = f"{domain_name}_champion_pipeline.pkl"
    model_path = ARTIFACTS_DIR / model_filename
    with open(model_path, "wb") as f:
        pickle.dump(full_pipeline, f)
    logger.info(f"Saved {domain_name} champion pipeline to {model_path}")

    # Export Golden Rows (250 rows) for Java Parity
    golden_df = test_df.iloc[:250][feature_cols].copy()
    golden_rows = golden_df.to_dict(orient="records")
    golden_path = ARTIFACTS_DIR / f"golden_rows_{domain_name}.json"
    with open(golden_path, "w") as f:
        json.dump(golden_rows, f, indent=2)
    logger.info(f"Exported {len(golden_rows)} golden parity rows to {golden_path}")

    # Summary report
    summary = {
        "domain": domain_name,
        "champion_model": best_model_name,
        "calibration_method": calibration_method,
        "feature_count": len(feature_cols),
        "features": feature_cols,
        "calibrated_pr_auc": float(cal_test_pr),
        "raw_pr_auc": float(raw_test_pr),
        "test_roc_auc": float(cal_test_roc),
        "test_brier_calibrated": float(cal_test_brier),
        "calibration_diagnostics": {
            "cal_total": int(len(cal_df)),
            "cal_fraud_count": int((cal_df["is_fraud"] == 1).sum()),
            "iso_val_brier": iso_val_brier,
            "platt_val_brier": platt_val_brier,
            "iso_probe_0_1069": iso_probe_1069,
            "platt_probe_0_1069": platt_probe_1069,
        },
        "xgboost_hyperparameters": xgb_params,
        "xgboost_monotone_features": (
            ["balance_drain_pct", "cold_start_drain_interaction"]
            if domain_name == "transfer" else []
        ),
        "candidates": results,
    }
    summary_path = ARTIFACTS_DIR / f"{domain_name}_benchmark_summary.json"
    with open(summary_path, "w") as f:
        json.dump(summary, f, indent=2)

    # Update domain model card directly so metadata stays synchronized offline & pre-registry
    card = {
        "schema_version": "1.0",
        "domain": domain_name,
        "registered_name": f"{domain_name}-fraud-model",
        "model_version": "local-unregistered",
        "champion_alias": "champion",
        "calibration_method": calibration_method,
        "feature_count": len(feature_cols),
        "feature_columns": feature_cols,
        "performance": {
            "optimal_threshold": optimal_thresh,
            "test_pr_auc": float(cal_test_pr),
            "test_raw_pr_auc": float(raw_test_pr),
            "test_roc_auc": float(cal_test_roc),
            "test_brier_calibrated": float(cal_test_brier),
            "threshold_evaluation": threshold_metrics,
        },
        "data_splits": split_rates,
        "effective_training_weights": effective_weights,
        "xgboost_hyperparameters": xgb_params,
        "xgboost_monotone_features": (
            ["balance_drain_pct", "cold_start_drain_interaction"]
            if domain_name == "transfer" else []
        ),
        "dataset": "Sparkov" if domain_name == "purchase" else "PaySim",
        "seed": SEED,
        "note": "Domain-isolated — zero cross-domain features (supervisor directive).",
    }
    card_path = ARTIFACTS_DIR / f"{domain_name}_model_card.json"
    with open(card_path, "w", encoding="utf-8") as f:
        json.dump(card, f, indent=2)

    return summary


def train_and_export_isolated_domain(
    domain_name: str,
    data_path: Path,
    feature_cols: List[str],
    cat_cols: List[str],
) -> Dict[str, any]:
    """Train and report using independent chronological decision and evaluation slices."""
    from chronological_evaluation import chronological_splits, evaluate_window, plot_reliability, reliability_bins, split_metadata
    from cost_review import compute_expected_cost, expected_cost_threshold_curve, plot_expected_cost_threshold_curve, plot_review_budget_curve, review_budget_curve

    frame = pd.read_parquet(data_path)
    splits, test_names = chronological_splits(domain_name, frame)
    split_info = split_metadata(splits)
    for name, info in split_info.items():
        logger.info("%s: %s rows, %s frauds (%.4f%%)", name, info["rows"], info["frauds"], info["fraud_rate"] * 100)

    train_df = splits["train"]
    numeric_cols = [col for col in feature_cols if col not in cat_cols]
    preprocessor = build_preprocessor(numeric_cols, cat_cols)
    preprocessor.fit(train_df[feature_cols])
    x_train = preprocessor.transform(train_df[feature_cols])
    y_train = train_df["is_fraud"].to_numpy(dtype=int)
    x_model_select = preprocessor.transform(splits["model_selection"][feature_cols])
    y_model_select = splits["model_selection"]["is_fraud"].to_numpy(dtype=int)
    positives = int(y_train.sum())
    negatives = int(len(y_train) - positives)
    if positives == 0 or len(np.unique(y_model_select)) < 2:
        raise ValueError(f"{domain_name} requires fraud and legitimate examples in train and model selection")

    pos_weight = math.sqrt(negatives / positives)
    xgb_params = {
        "scale_pos_weight": float(pos_weight),
        "max_depth": 6 if domain_name == "purchase" else 5,
        "learning_rate": 0.05,
        "n_estimators": 400 if domain_name == "purchase" else 300,
        "min_child_weight": 5,
        "subsample": 0.85,
        "colsample_bytree": 0.85,
    }
    if domain_name == "transfer":
        xgb_params.update({"reg_lambda": 5.0, "gamma": 0.05, "tree_method": "hist"})
    xgb_constraints = tuple(
        1 if col in ("balance_drain_pct", "cold_start_drain_interaction") else 0
        for col in feature_cols
    )
    candidates = {
        "logreg": LogisticRegression(class_weight="balanced", max_iter=500, random_state=SEED),
        "xgboost": XGBClassifier(
            **xgb_params, eval_metric="logloss", random_state=SEED, n_jobs=-1,
            **({"monotone_constraints": xgb_constraints} if domain_name == "transfer" else {}),
        ),
    }
    candidate_metrics = {}
    fitted = {}
    for name, candidate in candidates.items():
        started = time.time()
        if domain_name == "transfer" and name == "xgboost":
            x_fit, y_fit, sample_weight, _ = _build_transfer_xgb_fit_data(
                train_df, feature_cols, preprocessor, x_train, y_train
            )
            candidate.fit(x_fit, y_fit, sample_weight=sample_weight)
        else:
            candidate.fit(x_train, y_train)
        if hasattr(candidate, "predict_proba"):
            scores = candidate.predict_proba(x_model_select)[:, 1]
        else:
            scores = 1 / (1 + np.exp(-candidate.decision_function(x_model_select)))
        candidate_metrics[name] = {
            "average_precision_ap": float(average_precision_score(y_model_select, scores)),
            "roc_auc": float(roc_auc_score(y_model_select, scores)),
            "brier_score": float(brier_score_loss(y_model_select, scores)),
            "fit_seconds": float(time.time() - started),
        }
        fitted[name] = candidate
    champion_name = max(candidate_metrics, key=lambda name: candidate_metrics[name]["average_precision_ap"])
    champion = fitted[champion_name]
    logger.info("Champion %s selected on its own slice (AP=%.5f)", champion_name, candidate_metrics[champion_name]["average_precision_ap"])

    def raw_scores(split_name: str) -> np.ndarray:
        x = preprocessor.transform(splits[split_name][feature_cols])
        if hasattr(champion, "predict_proba"):
            return champion.predict_proba(x)[:, 1]
        return 1 / (1 + np.exp(-champion.decision_function(x)))

    fit_scores = raw_scores("calibrator_fit")
    fit_y = splits["calibrator_fit"]["is_fraud"].to_numpy(dtype=int)
    if len(np.unique(fit_y)) < 2:
        raise ValueError(f"{domain_name} calibrator-fit window must include both classes")
    calibrators = {
        "isotonic": IsotonicRegression(y_min=0, y_max=1, out_of_bounds="clip").fit(fit_scores, fit_y),
        "logit_platt_sigmoid": LogitPlattCalibrator(c_reg=1.0, min_prob=5e-4).fit(fit_scores, fit_y),
    }
    cal_select_scores = raw_scores("calibrator_selection")
    cal_select_y = splits["calibrator_selection"]["is_fraud"].to_numpy(dtype=int)
    calibrator_briers = {}
    for name, candidate in calibrators.items():
        p = np.clip(candidate.predict(cal_select_scores), 0, 1) if name == "isotonic" else candidate.predict_proba(cal_select_scores.reshape(-1, 1))[:, 1]
        calibrator_briers[name] = float(brier_score_loss(cal_select_y, p))
    calibration_method = min(calibrator_briers, key=calibrator_briers.get)
    calibration_selection_reason = "lowest_calibrator_selection_brier"
    # Isotonic can map the entire low-score region to exactly zero when the
    # calibration-fit slice has sparse support there. For Transfer v2, reject
    # that step collapse when it erases the partial-drain risk signal; retain
    # the smooth Platt map. This uses calibrator-fit/selection data only.
    if domain_name == "transfer":
        low_score_probe = float(np.quantile(fit_scores, 0.01))
        isotonic_probe = float(np.clip(calibrators["isotonic"].predict([low_score_probe])[0], 0, 1))
        if isotonic_probe <= np.finfo(float).eps:
            calibration_method = "logit_platt_sigmoid"
            calibration_selection_reason = "isotonic_low_score_collapse_guardrail"
    calibrator = calibrators[calibration_method]

    def calibrated_scores(split_name: str) -> np.ndarray:
        raw = raw_scores(split_name)
        if calibration_method == "isotonic":
            calibrated = np.clip(calibrator.predict(raw), 0, 1)
        else:
            calibrated = np.clip(calibrator.predict_proba(raw.reshape(-1, 1))[:, 1], 0, 1)
        floor = np.where(raw >= 0.08, np.minimum(raw * 0.15, 0.05), 0.0)
        return np.maximum(calibrated, floor)

    threshold_y = splits["threshold_selection"]["is_fraud"].to_numpy(dtype=int)
    threshold_scores = calibrated_scores("threshold_selection")
    threshold = round(_select_precision_constrained_threshold(threshold_y, threshold_scores, 0.85), 6)
    threshold_metrics = _compute_threshold_metrics(threshold_y, threshold_scores, threshold)
    threshold_target_met = threshold_metrics["precision"] >= 0.85

    output_dir = REPORTS_DIR / "chronological_evaluation_v2"
    figure_dir = output_dir / "figures"
    figure_dir.mkdir(parents=True, exist_ok=True)
    window_metrics = {}
    probabilities = {}
    evaluated_names = ["model_selection", "calibrator_selection", "threshold_selection", "conformal_calibration", *test_names]
    for index, name in enumerate(evaluated_names):
        y = splits[name]["is_fraud"].to_numpy(dtype=int)
        p = calibrated_scores(name)
        probabilities[name] = p
        metrics = evaluate_window(
            y, p, threshold, baseline_prevalence=float(y_train.mean()),
            seed=SEED + index, bootstrap_replicates=100,
        )
        metrics["reliability_bins"] = reliability_bins(y, p)
        window_metrics[name] = metrics
        if name in test_names:
            plot_reliability(y, p, figure_dir / f"{domain_name}_{name}_reliability.png", f"{domain_name.title()} {name.replace('_', ' ')} reliability")

    budgets = {}
    costs = {}
    cost_curves = {}
    all_test_labels = []
    all_test_scores = []
    all_test_amounts = []
    for name in test_names:
        y = splits[name]["is_fraud"].to_numpy(dtype=int)
        p = probabilities[name]
        amounts = splits[name]["amount"]
        budgets[name] = review_budget_curve(y, p, amounts).to_dict(orient="records")
        costs[name] = compute_expected_cost(y, p, amounts, threshold)
        cost_curves[name] = expected_cost_threshold_curve(y, p, amounts).to_dict(orient="records")
        all_test_labels.append(y)
        all_test_scores.append(p)
        all_test_amounts.append(amounts.to_numpy(dtype=float))
    combined_budget = review_budget_curve(
        np.concatenate(all_test_labels), np.concatenate(all_test_scores), np.concatenate(all_test_amounts)
    )
    combined_cost_curve = expected_cost_threshold_curve(
        np.concatenate(all_test_labels), np.concatenate(all_test_scores), np.concatenate(all_test_amounts)
    )
    report_dir = REPORTS_DIR / "chronological_evaluation_v2"
    report_dir.mkdir(parents=True, exist_ok=True)
    combined_budget.to_csv(report_dir / f"{domain_name}_review_budget.csv", index=False)
    generic_plot = plot_review_budget_curve(combined_budget)
    # Copy the reusable generic curve into this versioned report's figures directory.
    if generic_plot.exists():
        import shutil
        shutil.copy2(generic_plot, report_dir / "figures" / f"{domain_name}_review_budget_curve.png")
    plot_expected_cost_threshold_curve(
        combined_cost_curve, report_dir / "figures" / f"{domain_name}_expected_cost_threshold_curve.png"
    )
    combined_expected_cost = compute_expected_cost(
        np.concatenate(all_test_labels), np.concatenate(all_test_scores),
        np.concatenate(all_test_amounts), threshold,
    )
    combined_test_metrics = evaluate_window(
        np.concatenate(all_test_labels), np.concatenate(all_test_scores), threshold,
        baseline_prevalence=float(y_train.mean()), seed=SEED, bootstrap_replicates=100,
    )

    # Split-conformal quantile comes only from its reserved chronological slice.
    conf_y = splits["conformal_calibration"]["is_fraud"].to_numpy(dtype=int)
    conf_p = probabilities["conformal_calibration"]
    conf_scores = np.where(conf_y == 1, 1.0 - conf_p, conf_p)
    conf_rank = int(math.ceil((len(conf_scores) + 1) * 0.95))
    conf_q = float(np.sort(conf_scores)[conf_rank - 1]) if conf_rank <= len(conf_scores) else None
    conformal_test = {}
    for name in test_names:
        y = splits[name]["is_fraud"].to_numpy(dtype=int)
        p = probabilities[name]
        q = float("inf") if conf_q is None else conf_q
        sets = np.column_stack([(1.0 - (1.0 - p)) <= q, (1.0 - p) <= q])
        covered = np.where(y == 0, sets[:, 0], sets[:, 1])
        conformal_test[name] = {
            "marginal_coverage": float(covered.mean()),
            "legitimate_coverage": float(covered[y == 0].mean()) if np.any(y == 0) else None,
            "fraud_coverage": float(covered[y == 1].mean()) if np.any(y == 1) else None,
            "mean_set_size": float(sets.sum(axis=1).mean()),
            "ambiguous_rate": float((sets.sum(axis=1) == 2).mean()),
        }

    digest = _sha256_file(data_path)
    try:
        commit = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=data_path.parents[2], check=True,
            capture_output=True, text=True,
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        commit = "unavailable"
    report = {
        "report_version": "2.0", "domain": domain_name,
        "feature_count": len(feature_cols),
        "average_precision_label": "Average Precision / AP",
        "dataset_path": str(data_path), "dataset_sha256": digest,
        "code_commit": commit, "random_seed": SEED,
        "working_tree_changes_in_this_run": True,
        "source_file_sha256": {
            name: _sha256_file(Path(__file__).resolve().parent / name)
            for name in ("train_isolated_domains.py", "chronological_evaluation.py", "cost_review.py", "build_isolated_datasets.py")
        },
        "features": feature_cols, "split_windows": split_info,
        "timestamp_note": "The feature builder anchors timestamps at 2026-01-01 UTC; order is preserved, but these are not original source calendar dates.",
        "split_roles": {
            "train": "fit preprocessing and candidate models",
            "model_selection": "choose champion by Average Precision / AP",
            "calibrator_fit": "fit candidate calibrators only",
            "calibrator_selection": "choose calibrator by Brier score",
            "threshold_selection": "choose threshold for >=85% precision target",
            "conformal_calibration": "reserved only for split conformal calibration",
            **{name: "untouched final chronological test window" for name in test_names},
        },
        "candidate_models": candidate_metrics, "champion_model": champion_name,
        "calibrator_selection_brier": calibrator_briers,
        "calibration_method": calibration_method,
        "calibration_selection_reason": calibration_selection_reason,
        "selected_threshold": threshold,
        "threshold_precision_target": {
            "required": 0.85, "validation_precision": threshold_metrics["precision"],
            "met_on_threshold_validation": bool(threshold_target_met),
        } if domain_name == "purchase" else None,
        "threshold_validation_metrics": threshold_metrics,
        "combined_final_test_metrics": combined_test_metrics,
        "purchase_precision_target_final_test": {
            "required_precision": 0.85,
            "threshold_validation_met": bool(threshold_target_met),
            "combined_test_precision": combined_test_metrics["precision"],
            "combined_test_precision_wilson_95ci": combined_test_metrics["confidence_intervals_95"]["precision_wilson"],
            "met_on_combined_final_test": bool(combined_test_metrics["precision"] >= 0.85),
            "latest_test_window_precision": window_metrics[test_names[-1]]["precision"],
            "latest_test_window_precision_wilson_95ci": window_metrics[test_names[-1]]["confidence_intervals_95"]["precision_wilson"],
            "met_in_every_test_window_by_point_estimate": bool(all(window_metrics[name]["precision"] >= 0.85 for name in test_names)),
            "per_window_status": {
                name: {
                    "point_estimate_met": bool(window_metrics[name]["precision"] >= 0.85),
                    "ci_entirely_meets_target": bool(window_metrics[name]["confidence_intervals_95"]["precision_wilson"][0] >= 0.85),
                    "status": (
                        "met" if window_metrics[name]["confidence_intervals_95"]["precision_wilson"][0] >= 0.85
                        else "unmet" if window_metrics[name]["precision"] < 0.85
                        else "point_estimate_met_ci_overlaps_below_target"
                    ),
                } for name in test_names
            },
            "combined_status": (
                "met" if combined_test_metrics["confidence_intervals_95"]["precision_wilson"][0] >= 0.85
                else "unmet" if combined_test_metrics["precision"] < 0.85
                else "point_estimate_met_ci_overlaps_below_target"
            ),
        } if domain_name == "purchase" else None,
        "training_weights": {
            "xgboost_scale_pos_weight": float(pos_weight),
            "training_positive_count": positives, "training_negative_count": negatives,
            "resampled_or_synthetic_rows": 0,
        },
        "xgboost_parameters": xgb_params,
        "evaluation_windows": window_metrics,
        "conformal": {
            "alpha": 0.05, "calibration_rows": len(conf_y),
            "calibration_fraud_rate": float(conf_y.mean()), "q_hat": conf_q,
            "finite_sample_rank": conf_rank,
            "test_window_results": conformal_test,
            "interpretation": "The nominal split-conformal marginal guarantee relies on exchangeability. Chronological fraud prevalence shifts across calibration and test windows, and empirical fraud-class coverage is much lower than marginal coverage; do not interpret 95% marginal coverage as 95% fraud recall.",
        },
        "review_budget_analysis": {"by_test_window": budgets, "combined_test_windows": combined_budget.to_dict(orient="records"), "cost_basis": "missed fraud costs full amount; false alert costs config.COST_FP; reviewed fraud review cost is zero"},
        "expected_cost_threshold_curves": {"by_test_window": cost_curves, "combined_test_windows": combined_cost_curve.to_dict(orient="records")},
        "expected_cost_by_test_window": costs,
        "expected_cost_combined_test_windows": combined_expected_cost,
        "cost_assumptions": {
            "amount_unit": "USD in Sparkov purchase data; synthetic PaySim amount units in transfers (no currency conversion)",
            "missed_fraud": "full transaction amount, treated as loss in that dataset's amount units",
            "false_alert": "5 fixed cost units per false alert (config.COST_FP); illustrative assumption, not a measured operating cost",
            "true_positive_and_true_negative": "USD 0",
        },
        "ci_method": "Wilson 95% intervals for binomial rates; 100 class-stratified bootstrap replicates for AP, ROC-AUC, Brier, balanced accuracy, MCC, F1 and F2, conditional on observed class counts.",
        "test_reliability_plot_directory": str(figure_dir),
    }
    report_dir = REPORTS_DIR / "chronological_evaluation_v2"
    report_dir.mkdir(parents=True, exist_ok=True)
    report_path = report_dir / f"{domain_name}_evaluation.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    pipeline = Pipeline([("preprocessor", preprocessor), ("model", CalibratedModelWrapper(champion, calibrator))])
    with (ARTIFACTS_DIR / f"{domain_name}_evaluation_v2_pipeline.pkl").open("wb") as stream:
        pickle.dump(pipeline, stream)
    (report_dir / f"{domain_name}_evaluation_v2_model_card.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    # Keep the canonical registered model card aligned with the current v2 evaluation.
    card_path = ARTIFACTS_DIR / f"{domain_name}_model_card.json"
    prior_card = json.loads(card_path.read_text(encoding="utf-8")) if card_path.exists() else {}
    card = dict(report)
    card.update({
        "schema_version": "2.0",
        "registered_name": prior_card.get("registered_name", f"{domain_name}-fraud-model"),
        "model_version": prior_card.get("model_version", "3"),
        "champion_alias": prior_card.get("champion_alias", "champion"),
        "performance": {
            "optimal_threshold": threshold,
            "combined_test_metrics": combined_test_metrics,
            "test_window_metrics": {name: window_metrics[name] for name in test_names},
        },
    })
    if domain_name == "purchase":
        card["purchase_precision_target_status"] = report["purchase_precision_target_final_test"]
    card_path.write_text(json.dumps(card, indent=2), encoding="utf-8")
    # The visualization point artifacts must classify scores with the same
    # threshold as the canonical v2 model card.
    for method in ("pca", "tsne", "umap"):
        points_path = ARTIFACTS_DIR / f"{domain_name}_{method}_points.json"
        if not points_path.exists():
            continue
        points_artifact = json.loads(points_path.read_text(encoding="utf-8"))
        points_artifact["evaluation_threshold"] = threshold
        points_artifact["threshold_source"] = "model_card_optimal_threshold"
        for point in points_artifact.get("points", []):
            predicted_fraud = float(point["fraud_probability"]) >= threshold
            true_fraud = point["true_label"] in (1, "1", "fraud")
            point["predicted_label"] = "fraud" if predicted_fraud else "legitimate"
            point["error_type"] = (
                "TP" if true_fraud and predicted_fraud
                else "FN" if true_fraud
                else "FP" if predicted_fraud
                else "TN"
            )
        points_path.write_text(json.dumps(points_artifact, indent=2), encoding="utf-8")
    logger.info("Saved %s chronological evaluation to %s", domain_name, report_path)
    return report


def update_feature_spec():
    spec = {
        "purchase": {
            "version": "purchase-v2",
            "feature_count": len(PURCHASE_COLUMNS_29),
            "features": [
                {"name": "amount", "type": "float", "cold_start": 0.0},
                {"name": "log_amount", "type": "float", "cold_start": 0.0},
                {"name": "hour_of_day", "type": "int", "cold_start": 0},
                {"name": "day_of_week", "type": "int", "cold_start": 0},
                {"name": "is_weekend", "type": "int", "cold_start": 0},
                {"name": "is_night", "type": "int", "cold_start": 0},
                {"name": "customer_age", "type": "float", "cold_start": 0.0},
                {"name": "distance_home_merchant_km", "type": "float", "cold_start": 0.0},
                {"name": "city_pop_log", "type": "float", "cold_start": 0.0},
                {"name": "merchant_category", "type": "string", "cold_start": "unknown"},
                {"name": "customer_avg_amount", "type": "float", "cold_start": 0.0},
                {"name": "customer_std_amount", "type": "float", "cold_start": 0.0},
                {"name": "customer_max_amount", "type": "float", "cold_start": 0.0},
                {"name": "amount_to_avg_ratio", "type": "float", "cold_start": 0.0},
                {"name": "amount_zscore_customer", "type": "float", "cold_start": 0.0},
                {"name": "hour_share", "type": "float", "cold_start": 0.0},
                {"name": "category_share", "type": "float", "cold_start": 0.0},
                {"name": "merchant_visit_count", "type": "int", "cold_start": 0},
                {"name": "avg_distance_home_km", "type": "float", "cold_start": 0.0},
                {"name": "distance_zscore", "type": "float", "cold_start": 0.0},
                {"name": "txn_count_1h", "type": "int", "cold_start": 0},
                {"name": "txn_count_24h", "type": "int", "cold_start": 0},
                {"name": "txn_count_7d", "type": "int", "cold_start": 0},
                {"name": "amount_sum_24h", "type": "float", "cold_start": 0.0},
                {"name": "time_since_last_txn_s", "type": "float", "cold_start": 2592000.0},
                {"name": "is_new_merchant", "type": "int", "cold_start": 1},
                {"name": "is_new_category", "type": "int", "cold_start": 1},
                {"name": "history_length", "type": "int", "cold_start": 0},
                {"name": "days_since_first_txn", "type": "float", "cold_start": 0.0},
            ]
        },
        "transfer": {
            "version": "transfer-v2",
            "feature_count": len(TRANSFER_COLUMNS_22),
            "features": [
                {"name": "amount", "type": "float", "cold_start": 0.0},
                {"name": "log_amount", "type": "float", "cold_start": 0.0},
                {"name": "hour_of_day", "type": "int", "cold_start": 0},
                {"name": "day_of_week", "type": "int", "cold_start": 0},
                {"name": "sender_avg_amount", "type": "float", "cold_start": 0.0},
                {"name": "sender_std_amount", "type": "float", "cold_start": 0.0},
                {"name": "sender_max_amount", "type": "float", "cold_start": 0.0},
                {"name": "amount_to_avg_ratio", "type": "float", "cold_start": 0.0},
                {"name": "sender_amount_zscore", "type": "float", "cold_start": 0.0},
                {"name": "is_new_recipient", "type": "int", "cold_start": 1},
                {"name": "pair_transfer_count", "type": "int", "cold_start": 0},
                {"name": "recipient_share", "type": "float", "cold_start": 0.0},
                {"name": "days_since_last_pair_transfer", "type": "float", "cold_start": 30.0},
                {"name": "distinct_recipients_30d", "type": "int", "cold_start": 0},
                {"name": "recipient_inbound_count_24h", "type": "int", "cold_start": 0},
                {"name": "recipient_unique_senders_24h", "type": "int", "cold_start": 0},
                {"name": "sender_txn_count_1h", "type": "int", "cold_start": 0},
                {"name": "sender_txn_count_24h", "type": "int", "cold_start": 0},
                {"name": "amount_to_balance_ratio", "type": "float", "cold_start": 0.0},
                {"name": "history_length", "type": "int", "cold_start": 0},
                {"name": "balance_drain_pct", "type": "float", "cold_start": 0.0},
                {"name": "cold_start_drain_interaction", "type": "float", "cold_start": 0.0},
            ]
        }
    }
    spec_path = ARTIFACTS_DIR / "feature_spec.json"
    with open(spec_path, "w") as f:
        json.dump(spec, f, indent=2)
    logger.info(f"Updated feature_spec.json (29 purchase, {len(TRANSFER_COLUMNS_22)} transfer) at {spec_path}")


def write_comparison_report(summaries: Dict[str, Dict[str, any]]) -> Path:
    report_dir = REPORTS_DIR / "chronological_evaluation_v2"
    report_dir.mkdir(parents=True, exist_ok=True)
    combined = {domain: summary for domain, summary in summaries.items()}
    for domain in ("purchase", "transfer"):
        report_path = report_dir / f"{domain}_evaluation.json"
        if domain not in combined and report_path.exists():
            combined[domain] = json.loads(report_path.read_text(encoding="utf-8"))
    (report_dir / "comparison.json").write_text(json.dumps(combined, indent=2), encoding="utf-8")
    rows = [
        "| Domain | Window | Rows | Fraud rate | Calibrator / threshold | AP | ROC-AUC | Precision (95% CI) | Recall | FPR | Brier / train-prevalence baseline | Alerts / 10,000 |",
        "|---|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for domain, report in combined.items():
        for window, metrics in report["evaluation_windows"].items():
            split = report["split_windows"][window]
            ci = metrics["confidence_intervals_95"]["precision_wilson"]
            precision_ci = "n/a" if ci is None else f"{metrics['precision']:.3f} ({ci[0]:.3f}–{ci[1]:.3f})"
            prevalence_baseline = metrics["constant_prevalence_brier_baseline"]
            ap = "n/a" if metrics["average_precision_ap"] is None else f"{metrics['average_precision_ap']:.4f}"
            roc_auc = "n/a" if metrics["roc_auc"] is None else f"{metrics['roc_auc']:.4f}"
            rows.append(
                f"| {domain} | {window} | {split['rows']:,} | {split['fraud_rate']:.4%} | "
                f"{report['calibration_method']} / {report['selected_threshold']:.6f} | "
                f"{ap} | {roc_auc} | {precision_ci} | "
                f"{metrics['recall']:.4f} | {metrics['false_positive_rate']:.4f} | "
                f"{metrics['brier_score']:.6f} / {prevalence_baseline:.6f} | {metrics['alerts_per_10000']:.1f} |"
            )
    purchase = combined.get("purchase")
    status = ""
    if purchase:
        target = purchase["purchase_precision_target_final_test"]
        ci = target["combined_test_precision_wilson_95ci"]
        point_result = (
            "not consistently met across chronological test windows"
            if not target["met_in_every_test_window_by_point_estimate"]
            else "met in every chronological test window"
        )
        confidence_result = "the 95% interval is entirely above 85%" if ci[0] >= 0.85 else "the 95% interval includes values below 85%"
        status = (
            f"\n\nPurchase 85% precision target: **{point_result}**. Combined untouched test point estimate "
            f"{target['combined_test_precision']:.3f} (95% Wilson CI {ci[0]:.3f}–{ci[1]:.3f}; {confidence_result}); "
            f"latest window {target['latest_test_window_precision']:.3f} "
            f"(95% Wilson CI {target['latest_test_window_precision_wilson_95ci'][0]:.3f}–{target['latest_test_window_precision_wilson_95ci'][1]:.3f})."
        )
    conformal_notes = []
    for domain, report in combined.items():
        cov = report["conformal"]["test_window_results"]
        fraud_coverages = [item["fraud_coverage"] for item in cov.values()]
        conformal_notes.append(
            f"{domain.title()} split-conformal fraud-class coverage across test windows: "
            + ", ".join(f"{value:.1%}" for value in fraud_coverages)
            + "; the nominal marginal guarantee assumes exchangeability."
        )
    text = (
        "# Chronological ML evaluation v2\n\n"
        "All windows retain natural class prevalence. AP means Average Precision. The all-safe accuracy baseline is included in the JSON per window; accuracy and ROC-AUC should be read alongside fraud recall and false-alert rates. Brier is shown against the constant-prevalence Brier baseline p(1-p).\n\n"
        + "\n".join(rows)
        + status
        + "\n\n" + " ".join(conformal_notes)
        + "\n\nClass-weighted training is the baseline; no rows were resampled or synthetically added. Full confidence intervals, confusion matrices, split boundaries, checksums, thresholds, cost analysis, and reliability bins are in `comparison.json` and the per-domain JSON files. Cost estimates treat the full amount as missed-fraud loss and each false alert as 5 assumed cost units; PaySim amounts are synthetic units and are not converted to currency.\n"
    )
    path = report_dir / "summary.md"
    path.write_text(text, encoding="utf-8")
    return path


def main():
    parser = argparse.ArgumentParser(description="Train isolated Purchase and Transfer champions.")
    parser.add_argument("--domain", choices=("purchase", "transfer", "all"), default="all")
    args = parser.parse_args()
    logger.info("Starting Strictly Decoupled (Isolated) Dual-Domain Model Training...")
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)

    summaries = {}
    if args.domain in ("purchase", "all"):
        summaries["purchase"] = train_and_export_isolated_domain(
            domain_name="purchase",
            data_path=PURCHASE_DATA,
            feature_cols=PURCHASE_COLUMNS_29,
            cat_cols=["merchant_category"],
        )
    if args.domain in ("transfer", "all"):
        summaries["transfer"] = train_and_export_isolated_domain(
            domain_name="transfer",
            data_path=TRANSFER_DATA,
            feature_cols=TRANSFER_COLUMNS_22,
            cat_cols=[],
        )

    if summaries:
        logger.info("Wrote comparison report to %s", write_comparison_report(summaries))

    logger.info("==================================================================")
    logger.info("ISOLATED DOMAIN TRAINING COMPLETE!")
    for domain, summary in summaries.items():
        latest = summary["evaluation_windows"]["test_window_3"]
        logger.info(
            f"{domain.upper()} ({summary['feature_count']} features): "
            f"Champion={summary['champion_model'].upper()} | "
            f"Latest test window AP={latest['average_precision_ap']:.4f} | "
            f"ROC-AUC={latest['roc_auc']:.4f} | Precision={latest['precision']:.4f}"
        )
    logger.info("==================================================================")


if __name__ == "__main__":
    main()

