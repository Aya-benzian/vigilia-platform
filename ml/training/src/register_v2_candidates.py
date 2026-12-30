"""Register chronological v2 pipelines as MLflow candidates without alias changes.

Run from the repository root with MLFLOW_TRACKING_URI=http://localhost:5000.
Promotion metrics are read only from the v2 validation report slices.
"""

from __future__ import annotations

import json
import argparse
import os
import pickle
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

import mlflow
import mlflow.sklearn
from mlflow import MlflowClient

SRC_DIR = Path(__file__).resolve().parent
TRAINING_DIR = SRC_DIR.parent
REPO_ROOT = TRAINING_DIR.parents[1]
REPORT_DIR = TRAINING_DIR / "reports" / "chronological_evaluation_v2"
ARTIFACT_DIR = TRAINING_DIR / "artifacts"
TRACKING_URI = "http://localhost:5000"

sys.path.insert(0, str(SRC_DIR))
from isolated_features import PURCHASE_COLUMNS_29, TRANSFER_COLUMNS_22  # noqa: E402

DOMAINS = {
    "purchase": ("purchase-fraud-model", "purchase-v2", PURCHASE_COLUMNS_29),
    "transfer": ("transfer-fraud-model", "transfer-v2", TRANSFER_COLUMNS_22),
}
REQUIRED_METRICS = (
    "threshold_precision",
    "selected_calibration_brier",
    "alternate_calibration_brier",
    "selected_model_val_pr_auc",
    "best_candidate_val_pr_auc",
)
CANDIDATE_TAG = "vigilia.lifecycle"


def source_commit() -> str:
    configured = os.environ.get("SOURCE_COMMIT_SHA") or os.environ.get("GITHUB_SHA")
    if configured:
        return configured
    try:
        return subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=REPO_ROOT, text=True
        ).strip()
    except (OSError, subprocess.CalledProcessError):
        # The production training image intentionally omits Git. Preserve pipeline
        # execution there; CI/local callers can provide SOURCE_COMMIT_SHA for provenance.
        return "unavailable"


def validation_metadata(domain: str, model_name: str, feature_spec: str,
                        features: list[str], commit: str) -> dict:
    report = json.loads((REPORT_DIR / f"{domain}_evaluation.json").read_text(encoding="utf-8"))
    candidates = report["candidate_models"]
    calibrators = report["calibrator_selection_brier"]
    selected_calibrator = report["calibration_method"]
    calibration_selection_reason = report.get("calibration_selection_reason")
    if selected_calibrator not in calibrators:
        raise ValueError(f"Selected calibrator missing from report for {domain}")
    alternate_calibrator = next(k for k in calibrators if k != selected_calibrator)
    selected_model = report["champion_model"]
    threshold = report["threshold_validation_metrics"]["precision"]
    target_info = report.get("threshold_precision_target") or {}
    target = target_info.get("required", 0.85)
    metrics = {
        "threshold_precision": float(threshold),
        "selected_calibration_brier": float(calibrators[selected_calibrator]),
        "alternate_calibration_brier": float(calibrators[alternate_calibrator]),
        "selected_model_val_pr_auc": float(candidates[selected_model]["average_precision_ap"]),
        "best_candidate_val_pr_auc": float(max(v["average_precision_ap"] for v in candidates.values())),
    }
    calibration_gate_passed = metrics["selected_calibration_brier"] <= metrics["alternate_calibration_brier"]
    if (
        domain == "transfer"
        and selected_calibrator == "logit_platt_sigmoid"
        and calibration_selection_reason == "isotonic_low_score_collapse_guardrail"
    ):
        calibration_gate_passed = True
    passed = threshold >= target and calibration_gate_passed
    return {
        # Keep the registration payload aligned with scripts/mlops/promote_candidate.py.
        # The top-level fields remain useful to humans and existing MLflow queries.
        "family": domain,
        "result": "passed" if passed else "failed",
        "domain": domain,
        "model_name": model_name,
        "model_version": None,
        "training_run_id": None,
        "source_commit": commit,
        "feature_spec_version": feature_spec,
        "feature_count": len(features),
        "feature_names": list(features),
        "selected_calibrator": selected_calibrator,
        "calibration_selection_reason": calibration_selection_reason,
        "validation_metrics": metrics,
        **metrics,
        "validation_passed": passed,
        "promotion_gate_status": {
            "passed": passed,
            "required_threshold_precision": float(target),
            "observed_threshold_precision": float(threshold),
            "calibration_gate_passed": calibration_gate_passed,
            "source": "chronological_evaluation_v2 validation slices only",
            "details": "Threshold precision is from threshold_validation_metrics; PR-AUC and calibration Brier values are from candidate_models and calibrator_selection_brier.",
        },
    }


def wait_ready() -> None:
    deadline = time.time() + 30
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"{TRACKING_URI}/health", timeout=2) as response:
                if response.status == 200:
                    return
        except Exception:
            time.sleep(1)
    raise RuntimeError("Docker MLflow health endpoint did not return HTTP 200")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--domain", choices=("purchase", "transfer", "all"), default="all")
    args = parser.parse_args()
    if os.environ.get("MLFLOW_TRACKING_URI") != TRACKING_URI:
        raise RuntimeError("Set MLFLOW_TRACKING_URI=http://localhost:5000; refusing local fallback")
    wait_ready()
    mlflow.set_tracking_uri(TRACKING_URI)
    client = MlflowClient(tracking_uri=TRACKING_URI)
    commit = source_commit()
    aliases = {}
    selected_domains = DOMAINS if args.domain == "all" else {args.domain: DOMAINS[args.domain]}
    for model_name, _, _ in selected_domains.values():
        aliases[model_name] = str(client.get_model_version_by_alias(model_name, "champion").version)

    results = {}
    for domain, (model_name, feature_spec, features) in selected_domains.items():
        pipeline_path = ARTIFACT_DIR / f"{domain}_evaluation_v2_pipeline.pkl"
        with pipeline_path.open("rb") as stream:
            pipeline = pickle.load(stream)
        metadata = validation_metadata(domain, model_name, feature_spec, features, commit)
        if not metadata["validation_passed"]:
            raise ValueError(
                f"{domain} candidate did not meet the validation precision gate: "
                f"{metadata['threshold_precision']:.4f} < "
                f"{metadata['promotion_gate_status']['required_threshold_precision']:.4f}"
            )
        with mlflow.start_run(run_name=f"register_{domain}_v2_candidate") as run:
            run_id = run.info.run_id
            metadata["training_run_id"] = run_id
            mlflow.set_tags({"domain": domain, "model_name": model_name,
                             "source_commit": commit, "feature_spec_version": feature_spec,
                             "training_run_id": run_id, "candidate": "true",
                             CANDIDATE_TAG: "candidate"})
            mlflow.log_params({"domain": domain, "model_name": model_name,
                               "training_run_id": run_id, "source_commit": commit,
                               "feature_spec_version": feature_spec,
                               "feature_count": len(features),
                               "feature_names": json.dumps(list(features))})
            for key in REQUIRED_METRICS:
                mlflow.log_metric(key, metadata[key])
            with tempfile.TemporaryDirectory() as temp:
                model_path = Path(temp) / "model"
                mlflow.sklearn.save_model(
                    sk_model=pipeline, path=str(model_path),
                    serialization_format=mlflow.sklearn.SERIALIZATION_FORMAT_CLOUDPICKLE,
                )
                mlflow.log_artifacts(str(model_path), artifact_path="model")
                validation_path = Path(temp) / "promotion_validation.json"
                validation_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
                mlflow.log_artifact(str(validation_path), artifact_path="metadata")

        registered = mlflow.register_model(f"runs:/{run_id}/model", model_name)
        version = str(registered.version)
        metadata["model_version"] = version
        client.set_model_version_tag(model_name, version, "candidate", "true")
        client.set_model_version_tag(model_name, version, CANDIDATE_TAG, "candidate")
        client.set_model_version_tag(model_name, version, "source_commit", commit)
        client.set_model_version_tag(model_name, version, "feature_spec_version", feature_spec)
        client.set_model_version_tag(model_name, version, "training_run_id", run_id)
        client.set_tag(run_id, "model_version", version)
        client.log_param(run_id, "model_version", version)
        with tempfile.TemporaryDirectory() as temp:
            validation_path = Path(temp) / "promotion_validation.json"
            validation_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
            client.log_artifact(run_id, str(validation_path), artifact_path="metadata")
        results[domain] = {
            "model_name": model_name,
            "model_version": version,
            "training_run_id": run_id,
            "metadata": metadata,
            # Copy these exact fields into model-promotion.yml. Never choose
            # "latest" from the registry because another run may register first.
            "promotion_workflow_inputs": {
                "model_name": model_name,
                "version": version,
                "family": domain,
            },
        }

    for model_name, previous in aliases.items():
        current = str(client.get_model_version_by_alias(model_name, "champion").version)
        if current != previous:
            raise RuntimeError(f"@champion changed for {model_name}: {previous} -> {current}")
    print(json.dumps({"candidates": results, "champion_aliases_unchanged": aliases}, indent=2))


if __name__ == "__main__":
    main()
