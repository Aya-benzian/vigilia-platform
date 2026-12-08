import json
import sys
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

SRC_DIR = Path(__file__).resolve().parent.parent / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

import register_isolated_champions as registration


def test_legacy_alias_registration_does_not_overwrite_domain_model_card(tmp_path, monkeypatch):
    card_path = tmp_path / "purchase_model_card.json"
    original = {"domain": "purchase", "registered_name": "purchase-fraud-model", "model_version": "7"}
    card_path.write_text(json.dumps(original), encoding="utf-8")
    monkeypatch.setattr(registration, "ARTIFACTS_DIR", tmp_path)
    monkeypatch.setattr(registration, "FEATURE_SPEC", tmp_path / "missing_feature_spec.json")

    client = MagicMock()
    monkeypatch.setattr(registration, "MlflowClient", lambda: client)
    monkeypatch.setattr(registration.mlflow, "log_metric", MagicMock())
    monkeypatch.setattr(registration.mlflow, "log_param", MagicMock())
    monkeypatch.setattr(registration.mlflow, "log_artifact", MagicMock())
    monkeypatch.setattr(registration.mlflow, "log_artifacts", MagicMock())
    monkeypatch.setattr(registration.mlflow.sklearn, "save_model", MagicMock())

    @contextmanager
    def fake_run(**_kwargs):
        yield SimpleNamespace(info=SimpleNamespace(run_id="run-123"))

    monkeypatch.setattr(registration.mlflow, "start_run", fake_run)
    monkeypatch.setattr(registration.mlflow, "register_model", lambda **_kwargs: SimpleNamespace(version="8"))

    version = registration._register_pipeline(
        pipeline=object(),
        model_name=registration.LEGACY_MODEL_NAME,
        metrics={},
        feature_cols=registration.PURCHASE_COLUMNS_29,
        domain="purchase",
        write_card=False,
    )

    assert version == "8"
    assert json.loads(card_path.read_text(encoding="utf-8")) == original
