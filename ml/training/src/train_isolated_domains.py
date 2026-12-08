"""
train_isolated_domains.py — Training & Calibration for Strictly Decoupled (Domain-Only) Models.

Supervisor Directive:
Strict Domain Isolation:
- Purchase Domain: exactly 29 domain-only features from Sparkov (Zero transfer features).
- Transfer Domain: exactly 22 domain-only features from PaySim (Zero purchase features).
- Fully independent training, calibration, artifact export, and golden parity rows.
"""

import argparse
import json
import logging
import math
import pickle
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
from config import DATA_INT_DIR, ARTIFACTS_DIR, SEED
from isolated_features import PURCHASE_COLUMNS_29, TRANSFER_COLUMNS_22


def _wilson_ci(k: int, n: int, z: float = 1.96) -> List[float]:
    if n <= 0:
        return [0.0, 0.0]
    p = k / n
    denom = 1.0 + (z * z) / n
    center = (p + (z * z) / (2.0 * n)) / denom
    half = (z * math.sqrt((p * (1.0 - p) + (z * z) / (4.0 * n)) / n)) / denom
    return [round(max(0.0, center - half), 4), round(min(1.0, center + half), 4)]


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
        sample["amount_to_balance_ratio"] = np.where(
            rng.random(len(sample)) < 0.3,
            new_amt / np.maximum(inferred_bal - new_amt, 1.0),
            ratio,
        )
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


def train_and_export_isolated_domain(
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


def main():
    parser = argparse.ArgumentParser(description="Train isolated Purchase and Transfer champions.")
    parser.add_argument("--domain", choices=("purchase", "transfer", "all"), default="all")
    args = parser.parse_args()
    logger.info("Starting Strictly Decoupled (Isolated) Dual-Domain Model Training...")
    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)

    update_feature_spec()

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

    logger.info("==================================================================")
    logger.info("ISOLATED DOMAIN TRAINING COMPLETE!")
    for domain, summary in summaries.items():
        logger.info(
            f"{domain.upper()} ({summary['feature_count']} features): "
            f"Champion={summary['champion_model'].upper()} | "
            f"Calibrated PR-AUC={summary['calibrated_pr_auc']:.4f} | "
            f"ROC-AUC={summary['test_roc_auc']:.4f}"
        )
    logger.info("==================================================================")


if __name__ == "__main__":
    main()

