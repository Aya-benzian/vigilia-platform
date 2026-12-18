import json
import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np

TRAINING_SRC = Path(__file__).resolve().parents[1] / "src"
ML_OPS_SCRIPTS = Path(__file__).resolve().parents[3] / "scripts" / "mlops"
sys.path.insert(0, str(TRAINING_SRC))
sys.path.insert(0, str(ML_OPS_SCRIPTS))

import register_v2_candidates as registration
import promote_candidate as promotion


def test_source_commit_uses_configured_sha_without_git(monkeypatch):
    monkeypatch.setenv("SOURCE_COMMIT_SHA", "source-sha")
    assert registration.source_commit() == "source-sha"


def _evaluation_report(precision=0.90):
    return {
        "candidate_models": {
            "xgboost": {"average_precision_ap": 0.80},
            "logreg": {"average_precision_ap": 0.70},
        },
        "calibrator_selection_brier": {"platt": 0.03, "isotonic": 0.04},
        "calibration_method": "platt",
        "champion_model": "xgboost",
        "threshold_validation_metrics": {"precision": precision},
        "threshold_precision_target": {"required": 0.85},
    }


def _transfer_guardrail_report():
    report = _evaluation_report()
    report["calibration_method"] = "logit_platt_sigmoid"
    report["calibrator_selection_brier"] = {
        "isotonic": 0.03,
        "logit_platt_sigmoid": 0.04,
    }
    report["calibration_selection_reason"] = "isotonic_low_score_collapse_guardrail"
    return report


def test_v2_candidate_metadata_passes_promotion_validator(tmp_path, monkeypatch):
    report_dir = tmp_path / "reports"
    report_dir.mkdir()
    (report_dir / "purchase_evaluation.json").write_text(
        json.dumps(_evaluation_report()), encoding="utf-8"
    )
    monkeypatch.setattr(registration, "REPORT_DIR", report_dir)

    feature_spec = {
        "purchase": {
            "version": "purchase-v2",
            "features": [{"name": "amount", "cold_start": 0.0}],
        }
    }
    feature_spec_path = tmp_path / "feature_spec.json"
    feature_spec_path.write_text(json.dumps(feature_spec), encoding="utf-8")
    monkeypatch.setattr(promotion, "FEATURE_SPEC_PATH", feature_spec_path)

    model = SimpleNamespace(predict_proba=lambda _frame: np.array([[0.7, 0.3]]))
    monkeypatch.setattr(promotion.mlflow.sklearn, "load_model", lambda _uri: model)

    metadata = registration.validation_metadata(
        "purchase", "purchase-fraud-model", "purchase-v2", ["amount"], "test-commit"
    )
    artifact_path = tmp_path / "promotion_validation.json"
    artifact_path.write_text(json.dumps(metadata), encoding="utf-8")

    class CandidateClient:
        def get_model_version(self, _name, _version):
            return SimpleNamespace(
                run_id="training-run",
                tags={registration.CANDIDATE_TAG: "candidate"},
            )

        def download_artifacts(self, run_id, artifact):
            assert run_id == "training-run"
            assert artifact == promotion.VALIDATION_ARTIFACT
            return str(artifact_path)

    validated, validated_spec = promotion.validate_candidate(
        CandidateClient(), "purchase-fraud-model", "2", "purchase"
    )
    assert validated["result"] == "passed"
    assert validated["validation_metrics"]["threshold_precision"] == 0.90
    assert validated_spec["version"] == "purchase-v2"


def test_v2_candidate_metadata_marks_failed_gate(tmp_path, monkeypatch):
    report_dir = tmp_path / "reports"
    report_dir.mkdir()
    (report_dir / "transfer_evaluation.json").write_text(
        json.dumps(_evaluation_report(precision=0.84)), encoding="utf-8"
    )
    monkeypatch.setattr(registration, "REPORT_DIR", report_dir)

    metadata = registration.validation_metadata(
        "transfer", "transfer-fraud-model", "transfer-v2", ["amount"], "test-commit"
    )

    assert metadata["validation_passed"] is False
    assert metadata["result"] == "failed"
    assert metadata["promotion_gate_status"]["passed"] is False


def test_transfer_low_score_guardrail_candidate_passes_promotion_validator(
    tmp_path, monkeypatch
):
    report_dir = tmp_path / "reports"
    report_dir.mkdir()
    (report_dir / "transfer_evaluation.json").write_text(
        json.dumps(_transfer_guardrail_report()), encoding="utf-8"
    )
    monkeypatch.setattr(registration, "REPORT_DIR", report_dir)

    feature_spec = {
        "transfer": {
            "version": "transfer-v2",
            "features": [{"name": "amount", "cold_start": 0.0}],
        }
    }
    feature_spec_path = tmp_path / "feature_spec.json"
    feature_spec_path.write_text(json.dumps(feature_spec), encoding="utf-8")
    monkeypatch.setattr(promotion, "FEATURE_SPEC_PATH", feature_spec_path)
    monkeypatch.setattr(
        promotion.mlflow.sklearn,
        "load_model",
        lambda _uri: SimpleNamespace(
            predict_proba=lambda _frame: np.array([[0.7, 0.3]])
        ),
    )

    metadata = registration.validation_metadata(
        "transfer", "transfer-fraud-model", "transfer-v2", ["amount"], "test-commit"
    )
    artifact_path = tmp_path / "transfer_validation.json"
    artifact_path.write_text(json.dumps(metadata), encoding="utf-8")

    class CandidateClient:
        def get_model_version(self, _name, _version):
            return SimpleNamespace(
                run_id="training-run",
                tags={registration.CANDIDATE_TAG: "candidate"},
            )

        def download_artifacts(self, _run_id, _artifact):
            return str(artifact_path)

    validated, _ = promotion.validate_candidate(
        CandidateClient(), "transfer-fraud-model", "2", "transfer"
    )
    assert validated["result"] == "passed"
    assert validated["selected_calibration_brier"] > validated[
        "alternate_calibration_brier"
    ]
    assert validated["calibration_selection_reason"] == "isotonic_low_score_collapse_guardrail"
