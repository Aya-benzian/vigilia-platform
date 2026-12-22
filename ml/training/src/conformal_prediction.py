"""
conformal_prediction.py — Split Conformal Prediction for Uncertainty Quantification.

Supervisor & ML Serving (M2) Contract:
    - Provides finite-sample marginal coverage guarantee of at least 1 - alpha (e.g. 95% for alpha=0.05)
      under exchangeability.
    - Yields prediction sets: ['LEGITIMATE'], ['FRAUD'], ['LEGITIMATE', 'FRAUD'] (ambiguous -> human review), or [].
    - Frozen champion pipelines: zero retraining of base XGBoost models or calibrators.
    - Strict domain isolation: Purchase (Sparkov, 29 features) and Transfer (PaySim, 22 features)
      are calibrated and evaluated independently with their own holdouts, quantiles, and artifacts.
    - Calibration split D_cal_conf is strictly independent of training data and of Isotonic Regression (Part B).
    - Finite-sample quantile computation uses exact order statistic without linear interpolation.
    - Artifact conformal_config.json is logged to MLflow under metadata/conformal_config.json
      for each champion model version.
"""

import argparse
import json
import logging
import math
import pickle
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

SRC_DIR = Path(__file__).resolve().parent
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

import mlflow
from config import ARTIFACTS_DIR, DATA_INT_DIR, MLFLOW_TRACKING_URI
from isolated_features import PURCHASE_COLUMNS_29, TRANSFER_COLUMNS_22
from mlflow import MlflowClient
from train_isolated_domains import split_chronological

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s | %(message)s",
)
logger = logging.getLogger("conformal_prediction")

PURCHASE_MODEL_NAME = "purchase-fraud-model"
TRANSFER_MODEL_NAME = "transfer-fraud-model"
DEFAULT_ALPHA = 0.05
CHAMPION_ALIAS = "champion"


def compute_nonconformity_scores(probs: np.ndarray, y_true: np.ndarray) -> np.ndarray:
    """
    Compute split conformal prediction non-conformity scores for classification:
        s_i = 1 - P_hat(Y = y_i | X_i)
    
    Args:
        probs: Array of shape (n_samples, n_classes) with class probabilities.
        y_true: 1D array of shape (n_samples,) with integer ground truth class labels (0 or 1).
    
    Returns:
        1D numpy array of non-conformity scores in [0, 1].
    """
    if probs.ndim != 2 or probs.shape[1] < 2:
        raise ValueError(f"Expected 2D probability array with at least 2 classes, got shape {probs.shape}")
    if len(probs) != len(y_true):
        raise ValueError(f"Mismatch between probabilities ({len(probs)}) and labels ({len(y_true)})")

    y_indices = np.asarray(y_true, dtype=int)
    n = len(y_indices)
    true_class_probs = probs[np.arange(n), y_indices]
    scores = 1.0 - true_class_probs
    return np.clip(scores, 0.0, 1.0)


def compute_conformal_quantile(
    scores: np.ndarray,
    alpha: float = DEFAULT_ALPHA,
) -> tuple[float | None, int, str]:
    """
    Compute the finite-sample conformal quantile using the exact order statistic:
        k = ceil((n + 1) * (1 - alpha))
        If k <= n: q_hat = scores_sorted[k - 1] (0-indexed rank k)
        If k > n: q_hat = None, status = "CONSERVATIVE_INFINITE"
    
    Args:
        scores: 1D array of non-conformity scores on D_cal_conf.
        alpha: Error rate (default 0.05 for 95% marginal coverage).
    
    Returns:
        Tuple of (q_hat, rank_k, quantile_status).
    """
    n = len(scores)
    if n == 0:
        raise ValueError("Cannot compute conformal quantile on empty scores array")
    if not (0.0 < alpha < 1.0):
        raise ValueError(f"alpha must be in (0, 1), got {alpha}")

    k = math.ceil((n + 1) * (1.0 - alpha))
    if k <= n:
        sorted_scores = np.sort(scores)
        q_hat = float(sorted_scores[k - 1])
        return q_hat, k, "EXACT_FINITE"
    else:
        return None, k, "CONSERVATIVE_INFINITE"


def compute_mondrian_conformal_quantiles(
    probs: np.ndarray,
    y_true: np.ndarray,
    alpha: float = DEFAULT_ALPHA,
) -> dict[str, dict[str, Any]]:
    """Compute class-conditional (Mondrian) conformal quantiles per class."""
    y_arr = np.asarray(y_true, dtype=int)
    scores = compute_nonconformity_scores(probs, y_arr)
    out: dict[str, dict[str, Any]] = {}
    for cls_idx, cls_name in ((0, "legitimate"), (1, "fraud")):
        cls_scores = scores[y_arr == cls_idx]
        q_c, rank_c, status_c = compute_conformal_quantile(cls_scores, alpha=alpha)
        out[cls_name] = {
            "q_hat": q_c,
            "rank_k": rank_c,
            "count": int(len(cls_scores)),
            "quantile_status": status_c,
        }
    return out


def predict_mondrian_conformal_sets(
    probs: np.ndarray,
    q_legitimate: float | None,
    q_fraud: float | None,
) -> list[list[str]]:
    """Construct class-conditional (Mondrian) conformal prediction sets."""
    q0 = float("inf") if q_legitimate is None else q_legitimate
    q1 = float("inf") if q_fraud is None else q_fraud
    sets: list[list[str]] = []
    for p_legit, p_fraud in probs:
        pred_set: list[str] = []
        if (1.0 - float(p_legit)) <= q0:
            pred_set.append("LEGITIMATE")
        if (1.0 - float(p_fraud)) <= q1:
            pred_set.append("FRAUD")
        sets.append(pred_set)
    return sets


def predict_conformal_sets(
    probs: np.ndarray,
    q_hat: float | None,
) -> list[list[str]]:
    """
    Construct conformal prediction sets for test instances:
        Class c is included if: 1 - P_hat(Y = c | X) <= q_hat
    
    Args:
        probs: Array of shape (n_samples, 2) with [P(legit), P(fraud)].
        q_hat: Exact conformal quantile threshold (or None if conservative infinite).
    
    Returns:
        List of lists containing class labels ('LEGITIMATE', 'FRAUD').
    """
    if q_hat is None:
        # Conservative infinite fallback: full label set
        return [["LEGITIMATE", "FRAUD"] for _ in range(len(probs))]

    in_legit = (1.0 - probs[:, 0]) <= q_hat
    in_fraud = (1.0 - probs[:, 1]) <= q_hat

    prediction_sets: list[list[str]] = []
    for leg, fr in zip(in_legit, in_fraud):
        s: list[str] = []
        if leg:
            s.append("LEGITIMATE")
        if fr:
            s.append("FRAUD")
        prediction_sets.append(s)

    return prediction_sets


def evaluate_conformal_sets(
    pred_sets: list[list[str]],
    y_true: np.ndarray,
) -> dict[str, Any]:
    """
    Evaluate empirical test performance of prediction sets.
    
    Metrics:
        - empirical_test_coverage: Marginal coverage across all samples.
        - class_coverage: Coverage broken down by true class (Legitimate vs Fraud).
        - mean_set_size: Average cardinality of prediction sets.
        - singleton_rate: Fraction of sets with size == 1.
        - ambiguous_rate: Fraction of sets with size == 2 (needs human review).
        - empty_rate: Fraction of sets with size == 0.
    """
    n = len(y_true)
    if n == 0:
        raise ValueError("Cannot evaluate conformal sets on empty labels array")

    label_map = {0: "LEGITIMATE", 1: "FRAUD"}
    covered = np.array([label_map[y] in s for y, s in zip(y_true, pred_sets)], dtype=bool)

    marginal_coverage = float(np.mean(covered))

    mask_legit = (y_true == 0)
    mask_fraud = (y_true == 1)

    cov_legit = float(np.mean(covered[mask_legit])) if np.any(mask_legit) else 1.0
    cov_fraud = float(np.mean(covered[mask_fraud])) if np.any(mask_fraud) else 1.0

    sizes = np.array([len(s) for s in pred_sets], dtype=int)
    mean_size = float(np.mean(sizes))

    empty_rate = float(np.mean(sizes == 0))
    singleton_rate = float(np.mean(sizes == 1))
    ambiguous_rate = float(np.mean(sizes == 2))

    singleton_legit = np.array([s == ["LEGITIMATE"] for s in pred_sets], dtype=bool)
    singleton_fraud = np.array([s == ["FRAUD"] for s in pred_sets], dtype=bool)

    return {
        "empirical_test_coverage": round(marginal_coverage, 6),
        "class_coverage": {
            "legitimate": round(cov_legit, 6),
            "fraud": round(cov_fraud, 6),
        },
        "mean_set_size": round(mean_size, 4),
        "singleton_rate": round(singleton_rate, 6),
        "ambiguous_rate": round(ambiguous_rate, 6),
        "empty_rate": round(empty_rate, 6),
        "singleton_breakdown": {
            "legitimate_rate": round(float(np.mean(singleton_legit)), 6),
            "fraud_rate": round(float(np.mean(singleton_fraud)), 6),
        },
    }


def _load_champion_pipeline(domain: str):
    # Prefer the isolated chronological-evaluation candidate while retaining
    # compatibility with previously registered/packaged champion artifacts.
    versioned_path = ARTIFACTS_DIR / f"{domain}_evaluation_v2_pipeline.pkl"
    pkl_path = versioned_path if versioned_path.exists() else ARTIFACTS_DIR / f"{domain}_champion_pipeline.pkl"
    if not pkl_path.exists():
        raise FileNotFoundError(f"Champion pipeline file not found: {pkl_path}")
    with open(pkl_path, "rb") as fh:
        return pickle.load(fh)


def _load_data_splits(domain: str) -> tuple[pd.DataFrame, pd.DataFrame, list[str], str]:
    from chronological_evaluation import chronological_splits

    if domain == "purchase":
        full_purchase_path = DATA_INT_DIR / "purchase_features_full_29.parquet"
        if full_purchase_path.exists():
            df_full = pd.read_parquet(full_purchase_path)
            splits, test_names = chronological_splits(domain, df_full)
            d_cal_conf = splits["conformal_calibration"]
            d_test = pd.concat([splits[name] for name in test_names], ignore_index=True)
            return d_cal_conf, d_test, PURCHASE_COLUMNS_29, "sparkov_purchase_conformal_calibration_v2"
        data_path = DATA_INT_DIR / "purchase_features_29.parquet"
        feature_cols = PURCHASE_COLUMNS_29
        cal_id = "sparkov_purchase_chronological_part_c"
    elif domain == "transfer":
        full_transfer_path = DATA_INT_DIR / "transfer_features_full_22.parquet"
        if full_transfer_path.exists():
            df_full = pd.read_parquet(full_transfer_path)
            splits, test_names = chronological_splits(domain, df_full)
            d_cal_conf = splits["conformal_calibration"]
            d_test = pd.concat([splits[name] for name in test_names], ignore_index=True)
            return (
                d_cal_conf,
                d_test,
                TRANSFER_COLUMNS_22,
                "paysim_transfer_conformal_calibration_v2",
            )
        data_path = DATA_INT_DIR / "transfer_features_22.parquet"
        feature_cols = TRANSFER_COLUMNS_22
        cal_id = "paysim_transfer_chronological_part_c"
    else:
        raise ValueError(f"Unknown domain: {domain}")

    if not data_path.exists():
        raise FileNotFoundError(f"Processed dataset not found: {data_path}")

    df = pd.read_parquet(data_path)
    splits, test_names = chronological_splits(domain, df)
    d_cal_conf = splits["conformal_calibration"]
    d_test = pd.concat([splits[name] for name in test_names], ignore_index=True)
    return d_cal_conf, d_test, feature_cols, f"{cal_id}_v2"


def run_conformal_calibration(
    domain: str,
    alpha: float = DEFAULT_ALPHA,
    publish_mlflow: bool = False,
) -> dict[str, Any]:
    """
    Run the full offline Split Conformal Prediction calibration and test evaluation
    for a single domain, generate conformal_config.json, and publish to MLflow.
    """
    logger.info(f"=== Starting Conformal Calibration for domain: '{domain.upper()}' (alpha={alpha}) ===")
    
    # 1. Load pipeline and data
    pipeline = _load_champion_pipeline(domain)
    versioned_model = (ARTIFACTS_DIR / f"{domain}_evaluation_v2_pipeline.pkl").exists()
    card_path = ARTIFACTS_DIR / f"{domain}_model_card.json"
    d_cal_conf, d_test, feature_cols, cal_dataset_id = _load_data_splits(domain)
    
    model_name = PURCHASE_MODEL_NAME if domain == "purchase" else TRANSFER_MODEL_NAME
    n_cal = len(d_cal_conf)
    n_test = len(d_test)

    logger.info(
        f"Data splits — D_cal_conf: {n_cal:,} rows | D_test: {n_test:,} rows | "
        f"Features: {len(feature_cols)} (Domain Isolated)"
    )

    # 2. Compute non-conformity scores on D_cal_conf
    X_cal = d_cal_conf[feature_cols]
    y_cal = d_cal_conf["is_fraud"].values
    probs_cal = pipeline.predict_proba(X_cal)

    scores_cal = compute_nonconformity_scores(probs_cal, y_cal)

    # 3. Compute finite-sample quantile
    q_hat, rank_k, quantile_status = compute_conformal_quantile(scores_cal, alpha=alpha)
    if card_path.exists():
        with open(card_path, "r", encoding="utf-8") as fh:
            source_card = json.load(fh)
        source_conformal = source_card.get("conformal", {})
        source_q_hat = source_conformal.get("q_hat") if isinstance(source_conformal, dict) else None
        if source_q_hat is not None:
            if q_hat is None or not np.isclose(q_hat, float(source_q_hat), rtol=1e-10, atol=1e-15):
                raise ValueError(
                    f"Active {domain} pipeline q_hat ({q_hat}) does not match canonical model card "
                    f"q_hat ({source_q_hat}); refusing to overwrite conformal metadata."
                )
            # Preserve the canonical source-of-truth value exactly when the
            # independently recomputed order statistic differs only by FP noise.
            q_hat = float(source_q_hat)
    logger.info(f"Conformal Quantile q_hat: {q_hat} | rank_k: {rank_k}/{n_cal} | status: {quantile_status}")

    # 4. Evaluate on independent D_test
    X_test = d_test[feature_cols]
    y_test = d_test["is_fraud"].values
    probs_test = pipeline.predict_proba(X_test)

    pred_sets_test = predict_conformal_sets(probs_test, q_hat)
    eval_metrics = evaluate_conformal_sets(pred_sets_test, y_test)

    mondrian_q = compute_mondrian_conformal_quantiles(probs_cal, y_cal, alpha=alpha)
    mondrian_sets_test = predict_mondrian_conformal_sets(
        probs_test,
        mondrian_q["legitimate"]["q_hat"],
        mondrian_q["fraud"]["q_hat"],
    )
    mondrian_metrics = evaluate_conformal_sets(mondrian_sets_test, y_test)

    logger.info(
        f"Test Evaluation Results: "
        f"Marginal Coverage = {eval_metrics['empirical_test_coverage']*100:.2f}% (guarantee >= {(1-alpha)*100:.1f}%) | "
        f"Mean Set Size = {eval_metrics['mean_set_size']} | "
        f"Ambiguous Rate = {eval_metrics['ambiguous_rate']*100:.2f}% | "
        f"Singleton Rate = {eval_metrics['singleton_rate']*100:.2f}%"
    )

    # 5. Fetch MLflow champion model version & run_id
    card_data = {}
    if card_path.exists():
        with open(card_path, "r", encoding="utf-8") as fh:
            card_data = json.load(fh)
    expected_model_version = str(card_data.get("model_version", "local-unregistered"))
    model_version_str = expected_model_version
    champion_run_id: str | None = None
    try:
        mlflow.set_tracking_uri(MLFLOW_TRACKING_URI)
        client = MlflowClient()
        v = client.get_model_version_by_alias(model_name, CHAMPION_ALIAS)
        registry_version = str(v.version)
        if expected_model_version not in ("local-unregistered", "pending_registration", registry_version):
            logger.warning(
                "Local model-card version does not match the MLflow @champion; "
                "the registry run will not be modified."
            )
        elif expected_model_version == registry_version:
            model_version_str = registry_version
            champion_run_id = v.run_id
        logger.info("Resolved the MLflow champion alias.")
    except Exception:  # noqa: BLE001
        logger.warning("Could not resolve the MLflow champion; using the local model-card version.")

    created_at = datetime.now(UTC).isoformat()

    # 6. Build config artifact according to M2 contract
    config = {
        "model_name": model_name,
        "model_version": model_version_str,
        "feature_spec_version": "v2",
        "method": "split_conformal",
        "alpha": alpha,
        "q_hat": q_hat,
        "quantile_status": quantile_status,
        "calibration_samples_count": n_cal,
        "rank_k": rank_k,
        "calibration_dataset_id": cal_dataset_id,
        "test_samples_count": n_test,
        "empirical_test_coverage": eval_metrics["empirical_test_coverage"],
        "created_at": created_at,
        "metrics": eval_metrics,
        "mondrian": {
            "method": "class_conditional_mondrian",
            "alpha": alpha,
            "q_hat_legitimate": mondrian_q["legitimate"]["q_hat"],
            "q_hat_fraud": mondrian_q["fraud"]["q_hat"],
            "quantiles": mondrian_q,
            "metrics": mondrian_metrics,
        },
        "notes": (
            "Split Conformal Prediction offline calibration. "
            "Guarantees marginal coverage >= 1 - alpha under exchangeability. "
            "Independent calibration Part C and holdout test set. No model retraining."
        ),
    }

    # Save to local artifacts
    artifact_paths = [ARTIFACTS_DIR / f"{domain}_conformal_config.json"]
    if versioned_model:
        artifact_paths.append(
            ARTIFACTS_DIR.parent / "reports" / "chronological_evaluation_v2" / f"{domain}_conformal_config.json"
        )
    for domain_artifact_path in artifact_paths:
        domain_artifact_path.parent.mkdir(parents=True, exist_ok=True)
        with open(domain_artifact_path, "w", encoding="utf-8") as fh:
            json.dump(config, fh, indent=2)
        logger.info(f"Saved local artifact to: {domain_artifact_path}")

    # Sync conformal coverage into {domain}_model_card.json when present
    if card_path.exists():
        with open(card_path, "r", encoding="utf-8") as fh:
            card_data = json.load(fh)
        card_data["conformal"] = {
            **(card_data.get("conformal", {}) if isinstance(card_data.get("conformal"), dict) else {}),
            "method": "split_conformal",
            "alpha": alpha,
            "q_hat": q_hat,
            "empirical_coverage": eval_metrics["empirical_test_coverage"],
            "class_coverage": eval_metrics["class_coverage"],
            "mean_set_size": eval_metrics["mean_set_size"],
            "mondrian": {
                "method": "class_conditional_mondrian",
                "q_hat_legitimate": mondrian_q["legitimate"]["q_hat"],
                "q_hat_fraud": mondrian_q["fraud"]["q_hat"],
                "empirical_coverage": mondrian_metrics["empirical_test_coverage"],
                "class_coverage": mondrian_metrics["class_coverage"],
                "mean_set_size": mondrian_metrics["mean_set_size"],
                "ambiguous_rate": mondrian_metrics["ambiguous_rate"],
                "empty_rate": mondrian_metrics["empty_rate"],
            },
        }
        card_data["model_version"] = model_version_str
        with open(card_path, "w", encoding="utf-8") as fh:
            json.dump(card_data, fh, indent=2)

    if versioned_model:
        versioned_card_path = (
            ARTIFACTS_DIR.parent / "reports" / "chronological_evaluation_v2"
            / f"{domain}_evaluation_v2_model_card.json"
        )
        if versioned_card_path.exists():
            with open(versioned_card_path, "r", encoding="utf-8") as fh:
                versioned_card = json.load(fh)
            versioned_card["conformal"] = {
                **(versioned_card.get("conformal", {}) if isinstance(versioned_card.get("conformal"), dict) else {}),
                "method": "split_conformal",
                "alpha": alpha,
                "q_hat": q_hat,
                "empirical_coverage": eval_metrics["empirical_test_coverage"],
                "class_coverage": eval_metrics["class_coverage"],
                "mean_set_size": eval_metrics["mean_set_size"],
                "mondrian": {
                    "method": "class_conditional_mondrian",
                    "alpha": alpha,
                    "q_hat_legitimate": mondrian_q["legitimate"]["q_hat"],
                    "q_hat_fraud": mondrian_q["fraud"]["q_hat"],
                    "empirical_coverage": mondrian_metrics["empirical_test_coverage"],
                    "class_coverage": mondrian_metrics["class_coverage"],
                    "mean_set_size": mondrian_metrics["mean_set_size"],
                },
            }
            versioned_card["model_version"] = model_version_str
            with open(versioned_card_path, "w", encoding="utf-8") as fh:
                json.dump(versioned_card, fh, indent=2)

    # 7. Publish to MLflow
    if publish_mlflow and champion_run_id:
        try:
            logger.info("Publishing conformal_config.json to the MLflow champion run.")
            # Create a file named exactly conformal_config.json for MLflow artifact logging
            temp_config_path = ARTIFACTS_DIR / "conformal_config.json"
            with open(temp_config_path, "w", encoding="utf-8") as fh:
                json.dump(config, fh, indent=2)

            client = MlflowClient()
            client.log_artifact(
                run_id=champion_run_id,
                local_path=str(temp_config_path),
                artifact_path="metadata",
            )
            # In MLflow, rename temp artifact in run metadata directory if needed, or log direct file
            # Also log specific conformal metrics to champion run
            client.log_metric(champion_run_id, "conformal_empirical_coverage", eval_metrics["empirical_test_coverage"])
            client.log_metric(champion_run_id, "conformal_mean_set_size", eval_metrics["mean_set_size"])
            client.log_metric(champion_run_id, "conformal_ambiguous_rate", eval_metrics["ambiguous_rate"])
            client.log_metric(champion_run_id, "conformal_singleton_rate", eval_metrics["singleton_rate"])
            if q_hat is not None:
                client.log_metric(champion_run_id, "conformal_q_hat", float(q_hat))

            if temp_config_path.exists():
                temp_config_path.unlink()

            logger.info("Successfully published conformal_config.json to MLflow.")
        except Exception:  # noqa: BLE001
            logger.error("Failed to publish conformal_config.json to MLflow.")

    return config


def main():
    parser = argparse.ArgumentParser(description="Calibrate conformal predictors by isolated domain.")
    parser.add_argument("--domain", choices=("purchase", "transfer", "all"), default="all")
    parser.add_argument("--publish-mlflow", action="store_true", help="Publish metrics to the connected MLflow champion run")
    args = parser.parse_args()
    logger.info("Initializing Split Conformal Prediction calibration...")
    domains = ("purchase", "transfer") if args.domain == "all" else (args.domain,)
    configs = {
        domain: run_conformal_calibration(domain=domain, alpha=DEFAULT_ALPHA, publish_mlflow=args.publish_mlflow)
        for domain in domains
    }

    logger.info("=" * 70)
    logger.info("SPLIT CONFORMAL CALIBRATION COMPLETED SUCCESSFULLY!")
    for domain, config in configs.items():
        logger.info(f"{domain.title()} ({config['model_name']}):")
        logger.info(
            f"  q_hat = {config['q_hat']}, "
            f"Empirical Coverage = {config['empirical_test_coverage']*100:.2f}%"
        )
    logger.info("=" * 70)


if __name__ == "__main__":
    main()
