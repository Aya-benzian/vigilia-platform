"""Validate and promote one explicitly selected MLflow model version."""

from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import mlflow
import mlflow.sklearn
import numpy as np
import pandas as pd
import requests
from mlflow import MlflowClient


FAMILIES = {
    "purchase": "purchase-fraud-model",
    "transfer": "transfer-fraud-model",
}
CHAMPION_ALIAS = "champion"
CANDIDATE_TAG = "vigilia.lifecycle"
VALIDATION_ARTIFACT = "metadata/promotion_validation.json"
FEATURE_SPEC_PATH = Path(__file__).resolve().parents[2] / "ml/training/artifacts/feature_spec.json"
ML_SERVING_SRC = Path(__file__).resolve().parents[2] / "ml/serving"
if str(ML_SERVING_SRC) not in sys.path:
    sys.path.insert(0, str(ML_SERVING_SRC))
# Existing model-selection policy: validation precision floor, calibration Brier
# selection (with the documented transfer zero-collapse guardrail), and maximum
# validation PR-AUC among classifiers.
MIN_VALIDATION_PRECISION = 0.85


def _load_validation(client: MlflowClient, run_id: str) -> dict[str, Any]:
    local_path = client.download_artifacts(run_id, VALIDATION_ARTIFACT)
    with open(local_path, encoding="utf-8") as stream:
        return json.load(stream)


def validate_candidate(
    client: MlflowClient, model_name: str, version: str, family: str
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Validate candidate metadata, feature schema, serving deserialization, and inference."""
    if family not in FAMILIES or model_name != FAMILIES[family]:
        raise ValueError(f"Model {model_name!r} does not match supported family {family!r}")

    model_version = client.get_model_version(model_name, version)
    if model_version.tags.get(CANDIDATE_TAG) != "candidate":
        raise ValueError(f"{model_name} v{version} is not tagged as a candidate")

    validation = _load_validation(client, model_version.run_id)
    spec = json.loads(FEATURE_SPEC_PATH.read_text(encoding="utf-8"))[family]
    names = [field["name"] for field in spec["features"]]
    if validation.get("family") != family:
        raise ValueError("Validation metadata family does not match the requested family")
    if validation.get("feature_spec_version") != spec["version"]:
        raise ValueError("Candidate feature specification version is not the serving contract")
    if validation.get("feature_count") != len(names) or validation.get("feature_names") != names:
        raise ValueError("Candidate feature schema/count does not match the serving contract")
    if validation.get("result") != "passed":
        raise ValueError("Training validation result is not passed")
    metrics = validation.get("validation_metrics", {})
    required = (
        "threshold_precision",
        "selected_calibration_brier",
        "alternate_calibration_brier",
        "selected_model_val_pr_auc",
        "best_candidate_val_pr_auc",
    )
    missing = [key for key in required if key not in metrics]
    if missing:
        raise ValueError(f"Candidate is missing validation metrics: {missing}")
    if metrics["threshold_precision"] < MIN_VALIDATION_PRECISION:
        raise ValueError(f"Validation precision is below {MIN_VALIDATION_PRECISION:.2f}")
    if metrics["selected_calibration_brier"] > metrics["alternate_calibration_brier"]:
        guarded_transfer_selection = (
            family == "transfer"
            and validation.get("selected_calibrator") == "logit_platt_sigmoid"
            and validation.get("calibration_selection_reason")
            == "isotonic_low_score_collapse_guardrail"
        )
        if not guarded_transfer_selection:
            raise ValueError("Selected calibrator does not have the lower validation Brier score")
    if not np.isclose(metrics["selected_model_val_pr_auc"], metrics["best_candidate_val_pr_auc"]):
        raise ValueError("Selected classifier is not best by validation PR-AUC")

    # Deserialize and score the exact version in the same Python environment as this job,
    # which installs the serving requirements before running this script.
    model = mlflow.sklearn.load_model(f"models:/{model_name}/{version}")
    sample = pd.DataFrame([{field["name"]: field["cold_start"] for field in spec["features"]}])
    probabilities = np.asarray(model.predict_proba(sample))
    if probabilities.shape != (1, 2) or not np.isfinite(probabilities).all():
        raise ValueError("Candidate deserialization/inference smoke check failed")

    return validation, spec


def promote(
    client: MlflowClient,
    model_name: str,
    version: str,
    family: str,
    serving_url: str,
    admin_key: str,
) -> dict[str, Any]:
    validation, spec = validate_candidate(client, model_name, version, family)
    model_version = client.get_model_version(model_name, version)
    try:
        previous = str(client.get_model_version_by_alias(model_name, CHAMPION_ALIAS).version)
    except Exception:
        raise RuntimeError(
            f"No existing @{CHAMPION_ALIAS} alias for {model_name}; bootstrap a champion before automated promotion"
        )

    audit: dict[str, Any] = {
        "model_name": model_name,
        "candidate_version": str(version),
        "training_run_id": validation.get("training_run_id"),
        "family": family,
        "previous_champion": previous,
        "validation": validation,
        "started_at": datetime.now(timezone.utc).isoformat(),
    }
    switched = False
    headers = {"Authorization": f"Bearer {admin_key}"}
    try:
        client.set_registered_model_alias(model_name, CHAMPION_ALIAS, str(version))
        switched = True

        reload_response = requests.post(
            f"{serving_url.rstrip('/')}/admin/reload/{family}",
            headers=headers,
            timeout=120,
        )
        reload_response.raise_for_status()
        loaded_version = str(reload_response.json().get("model", {}).get("model_version"))
        if loaded_version != str(version):
            raise RuntimeError(f"Serving loaded v{loaded_version}; expected v{version}")

        features = {field["name"]: field["cold_start"] for field in spec["features"]}
        prediction = requests.post(
            f"{serving_url.rstrip('/')}/predict/{family}",
            headers=headers,
            json={
                "request_id": "f3b2878c-859c-42a0-b60a-a431fd7c0001",
                "feature_spec_version": spec["version"],
                "features": features,
            },
            timeout=30,
        )
        prediction.raise_for_status()
        body = prediction.json()
        if str(body.get("model_version")) != str(version):
            raise RuntimeError("Live prediction did not use the promoted model version")
        if body.get("model_name") != model_name:
            raise RuntimeError("Live prediction reported an unexpected model name")

        audit["status"] = "promoted_and_smoke_tested"
        audit["live_prediction"] = {
            "status_code": prediction.status_code,
            "loaded_version": loaded_version,
            "feature_count": len(features),
        }
        client.set_model_version_tag(model_name, str(version), CANDIDATE_TAG, "champion")
    except Exception as error:
        audit["status"] = "rollback_failed"
        audit["failure"] = f"{type(error).__name__}: {error}"
        if switched:
            client.set_registered_model_alias(model_name, CHAMPION_ALIAS, previous)
            client.set_model_version_tag(model_name, previous, CANDIDATE_TAG, "champion")
            rollback = requests.post(
                f"{serving_url.rstrip('/')}/admin/reload/{family}",
                headers=headers,
                timeout=120,
            )
            rollback.raise_for_status()
            rollback_version = str(
                rollback.json().get("model", {}).get("model_version")
            )
            audit["rollback_loaded_version"] = rollback_version
            if rollback_version != previous:
                raise RuntimeError(
                    f"Rollback loaded v{rollback_version}; expected previous champion v{previous}"
                )
            audit["status"] = "failed_and_rolled_back"
        else:
            audit["status"] = "promotion_failed_before_alias_change"
        raise
    finally:
        audit_path = Path(tempfile.gettempdir()) / f"promotion-{family}-{version}.json"
        audit_path.write_text(json.dumps(audit, indent=2), encoding="utf-8")
        client.log_artifact(model_version.run_id, str(audit_path), artifact_path="promotion-audit")
        client.set_model_version_tag(
            model_name,
            str(version),
            "vigilia.promotion_status",
            audit["status"],
        )
    return audit


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-name", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--family", choices=FAMILIES, required=True)
    args = parser.parse_args()

    mlflow.set_tracking_uri(os.environ["MLFLOW_TRACKING_URI"])
    audit = promote(
        MlflowClient(),
        args.model_name,
        args.version,
        args.family,
        os.environ["ML_SERVING_URL"],
        os.environ["ML_SERVING_ADMIN_API_KEY"],
    )
    print(json.dumps(audit, indent=2))


if __name__ == "__main__":
    main()
