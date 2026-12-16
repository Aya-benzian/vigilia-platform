import json
import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

SCRIPT_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPT_DIR))
import promote_candidate as promotion


class Client:
    def __init__(self, tmp_path, validation):
        self.path = tmp_path / "validation.json"
        self.path.write_text(json.dumps(validation), encoding="utf-8")

    def get_model_version(self, name, version):
        return SimpleNamespace(run_id="training-run", tags={promotion.CANDIDATE_TAG: "candidate"})

    def download_artifacts(self, run_id, artifact):
        assert run_id == "training-run"
        assert artifact == promotion.VALIDATION_ARTIFACT
        return str(self.path)


@pytest.fixture
def candidate(tmp_path, monkeypatch):
    spec = {
        "purchase": {
            "version": "purchase-v2",
            "feature_count": 1,
            "features": [{"name": "amount", "cold_start": 0.0}],
        }
    }
    spec_path = tmp_path / "feature_spec.json"
    spec_path.write_text(json.dumps(spec), encoding="utf-8")
    monkeypatch.setattr(promotion, "FEATURE_SPEC_PATH", spec_path)
    validation = {
        "result": "passed",
        "family": "purchase",
        "training_run_id": "training-run",
        "feature_spec_version": "purchase-v2",
        "feature_count": 1,
        "feature_names": ["amount"],
        "validation_metrics": {
            "threshold_precision": 0.9,
            "selected_calibration_brier": 0.01,
            "alternate_calibration_brier": 0.02,
            "selected_model_val_pr_auc": 0.8,
            "best_candidate_val_pr_auc": 0.8,
        },
    }
    return tmp_path, validation


def test_candidate_requires_registered_family_name(candidate, monkeypatch):
    tmp_path, validation = candidate
    with pytest.raises(ValueError, match="does not match"):
        promotion.validate_candidate(Client(tmp_path, validation), "wrong-model", "2", "purchase")


def test_candidate_requires_candidate_tag(candidate):
    tmp_path, validation = candidate
    client = Client(tmp_path, validation)
    client.get_model_version = lambda *_: SimpleNamespace(run_id="training-run", tags={})
    with pytest.raises(ValueError, match="not tagged as a candidate"):
        promotion.validate_candidate(client, promotion.FAMILIES["purchase"], "2", "purchase")


def test_candidate_validation_schema_and_artifact_deserialization(candidate, monkeypatch):
    tmp_path, validation = candidate
    model = SimpleNamespace(predict_proba=lambda frame: np.array([[0.7, 0.3]]))
    monkeypatch.setattr(promotion.mlflow.sklearn, "load_model", lambda uri: model)
    report, spec = promotion.validate_candidate(
        Client(tmp_path, validation), promotion.FAMILIES["purchase"], "2", "purchase"
    )
    assert report["result"] == "passed"
    assert spec["feature_count"] == 1


def test_candidate_rejects_feature_mismatch(candidate):
    tmp_path, validation = candidate
    validation["feature_count"] = 2
    with pytest.raises(ValueError, match="schema/count"):
        promotion.validate_candidate(
            Client(tmp_path, validation), promotion.FAMILIES["purchase"], "2", "purchase"
        )


def test_candidate_rejects_precision_below_existing_floor(candidate, monkeypatch):
    tmp_path, validation = candidate
    validation["validation_metrics"]["threshold_precision"] = 0.84
    monkeypatch.setattr(promotion.mlflow.sklearn, "load_model", lambda _uri: None)
    with pytest.raises(ValueError, match="below 0.85"):
        promotion.validate_candidate(
            Client(tmp_path, validation), promotion.FAMILIES["purchase"], "2", "purchase"
        )


def test_smoke_failure_restores_previous_alias(candidate, monkeypatch, tmp_path):
    class PromotingClient:
        def __init__(self):
            self.alias_updates = []
            self.tags = []
            self.audit = None

        def get_model_version(self, *_args):
            return SimpleNamespace(run_id="training-run")

        def get_model_version_by_alias(self, *_args):
            return SimpleNamespace(version="4")

        def set_registered_model_alias(self, name, alias, version):
            self.alias_updates.append((name, alias, str(version)))

        def set_model_version_tag(self, *args):
            self.tags.append(args)

        def log_artifact(self, run_id, path, artifact_path):
            self.audit = json.loads(Path(path).read_text(encoding="utf-8"))

    class Response:
        def __init__(self, status, body):
            self.status_code = status
            self.body = body

        def raise_for_status(self):
            if self.status_code >= 400:
                raise RuntimeError("smoke failed")

        def json(self):
            return self.body

    monkeypatch.setattr(promotion, "validate_candidate", lambda *_: ({"result": "passed"}, {
        "version": "purchase-v2", "features": [{"name": "amount", "cold_start": 0.0}]
    }))
    responses = iter([Response(200, {"model": {"model_version": "5"}}), Response(500, {}),
                      Response(200, {"model": {"model_version": "4"}})])
    monkeypatch.setattr(promotion.requests, "post", lambda *_args, **_kwargs: next(responses))
    client = PromotingClient()
    with pytest.raises(RuntimeError, match="smoke failed"):
        promotion.promote(client, promotion.FAMILIES["purchase"], "5", "purchase", "http://serving", "key")
    assert client.alias_updates == [
        (promotion.FAMILIES["purchase"], "champion", "5"),
        (promotion.FAMILIES["purchase"], "champion", "4"),
    ]
    assert client.audit["status"] == "failed_and_rolled_back"
