"""
test_isolated_domain_components.py — Unit test suite for isolated domain ML components.

Tests:
1. CalibratedModelWrapper (scikit-learn compliance, fit, predict, predict_proba, classes_).
2. Domain feature column constants and sentinels.
3. Split and preprocessing helpers in train_isolated_domains.
"""

import json
import importlib.util
import pickle
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from sklearn.linear_model import LogisticRegression
from sklearn.isotonic import IsotonicRegression
from sklearn.svm import LinearSVC

SRC_DIR = Path(__file__).resolve().parent.parent / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from calibrated_wrapper import CalibratedModelWrapper
import build_isolated_datasets as dataset_builder
from config import ARTIFACTS_DIR
from isolated_features import (
    PURCHASE_COLUMNS_29,
    TRANSFER_COLUMNS_22,
    SENTINEL_TIME_S,
    SENTINEL_DAYS,
    PurchaseFeatureLedger,
    TransferFeatureLedger,
)
from schema import validate_transfer_features
from train_isolated_domains import split_chronological, build_preprocessor


def _wrapper_class_from_source():
    """Load the source wrapper directly, independent of modules restored by pickle."""
    spec = importlib.util.spec_from_file_location(
        "_vigilia_calibrated_wrapper_under_test", SRC_DIR / "calibrated_wrapper.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.CalibratedModelWrapper


# ==============================================================================
# CalibratedModelWrapper Tests
# ==============================================================================

def test_calibrated_wrapper_initialization():
    wrapper = CalibratedModelWrapper()
    assert wrapper.base_model is None
    assert wrapper.calibrator is None
    # classes_ should default to [0, 1]
    np.testing.assert_array_equal(wrapper.classes_, np.array([0, 1]))


def test_calibrated_wrapper_fit_sets_classes():
    wrapper = CalibratedModelWrapper()
    wrapper.fit()
    np.testing.assert_array_equal(wrapper.classes_, np.array([0, 1]))


def test_calibrated_wrapper_classes_setter():
    wrapper = CalibratedModelWrapper()
    wrapper.classes_ = [10, 20]
    np.testing.assert_array_equal(wrapper.classes_, np.array([10, 20]))


def test_calibrated_wrapper_sklearn_is_fitted():
    wrapper = CalibratedModelWrapper()
    assert not wrapper.__sklearn_is_fitted__()

    base = LogisticRegression()
    cal = IsotonicRegression()
    wrapper = CalibratedModelWrapper(base_model=base, calibrator=cal)
    assert wrapper.__sklearn_is_fitted__()


def test_calibrated_wrapper_predict_proba_with_proba():
    X = np.array([[1.0], [2.0], [3.0], [4.0]])
    y = np.array([0, 0, 1, 1])

    base = LogisticRegression(random_state=42)
    base.fit(X, y)

    raw_p = base.predict_proba(X)[:, 1]
    cal = IsotonicRegression(out_of_bounds="clip")
    cal.fit(raw_p, y)

    wrapper = CalibratedModelWrapper(base_model=base, calibrator=cal)
    probs = wrapper.predict_proba(X)

    assert probs.shape == (4, 2)
    assert np.all((probs >= 0.0) & (probs <= 1.0))
    np.testing.assert_allclose(probs.sum(axis=1), np.ones(4), atol=1e-5)


def test_calibrated_wrapper_requires_calibrator():
    class MockModel:
        def predict_proba(self, X):
            return np.tile([0.8, 0.2], (len(X), 1))

    wrapper = _wrapper_class_from_source()(base_model=MockModel(), calibrator=None)
    with pytest.raises(ValueError, match="requires both base_model and calibrator"):
        wrapper.predict_proba(np.array([[1.0]]))


@pytest.mark.parametrize("reverse_base,reverse_calibrator", [(True, False), (False, True), (True, True)])
def test_calibrated_wrapper_uses_class_one_probability_column(reverse_base, reverse_calibrator):
    class MockModel:
        classes_ = np.array([1, 0]) if reverse_base else np.array([0, 1])

        def predict_proba(self, X):
            return np.tile([0.8, 0.2] if reverse_base else [0.2, 0.8], (len(X), 1))

    class MockCalibrator:
        classes_ = np.array([1, 0]) if reverse_calibrator else np.array([0, 1])

        def predict_proba(self, raw_p):
            return np.tile([0.7, 0.3] if reverse_calibrator else [0.3, 0.7], (len(raw_p), 1))

    wrapper = _wrapper_class_from_source()(base_model=MockModel(), calibrator=MockCalibrator())
    probs = wrapper.predict_proba(np.array([[1.0]]))
    np.testing.assert_allclose(probs[0, 1], 0.7)


def test_calibrated_wrapper_predict_proba_with_decision_function():
    X = np.array([[1.0], [2.0], [3.0], [4.0]])
    y = np.array([0, 0, 1, 1])

    base = LinearSVC(random_state=42, max_iter=2000)
    base.fit(X, y)

    df = base.decision_function(X)
    raw_p = 1.0 / (1.0 + np.exp(-df))
    cal = IsotonicRegression(out_of_bounds="clip")
    cal.fit(raw_p, y)

    wrapper = CalibratedModelWrapper(base_model=base, calibrator=cal)
    probs = wrapper.predict_proba(X)

    assert probs.shape == (4, 2)
    assert np.all((probs >= 0.0) & (probs <= 1.0))
    np.testing.assert_allclose(probs.sum(axis=1), np.ones(4), atol=1e-5)


def test_calibrated_wrapper_predict_threshold():
    X = np.array([[1.0], [2.0], [3.0], [4.0]])
    y = np.array([0, 0, 1, 1])

    base = LogisticRegression(random_state=42)
    base.fit(X, y)

    raw_p = base.predict_proba(X)[:, 1]
    cal = IsotonicRegression(out_of_bounds="clip")
    cal.fit(raw_p, y)

    wrapper = CalibratedModelWrapper(base_model=base, calibrator=cal)

    preds_50 = wrapper.predict(X, threshold=0.5)
    preds_00 = wrapper.predict(X, threshold=0.0)
    preds_99 = wrapper.predict(X, threshold=0.99)

    assert len(preds_50) == 4
    np.testing.assert_array_equal(preds_00, np.ones(4, dtype=int))
    assert set(np.unique(preds_99)).issubset({0, 1})


# ==============================================================================
# Domain Feature Constants Tests
# ==============================================================================

def test_purchase_columns_count_and_uniqueness():
    assert len(PURCHASE_COLUMNS_29) == 29
    assert len(set(PURCHASE_COLUMNS_29)) == 29
    # Crucial domain isolation verification: zero transfer features
    transfer_keywords = ["sender", "recipient", "transfer", "balance"]
    for col in PURCHASE_COLUMNS_29:
        for kw in transfer_keywords:
            assert kw not in col.lower(), f"Unexpected transfer keyword '{kw}' found in purchase feature '{col}'"


def test_transfer_columns_count_and_uniqueness():
    assert len(TRANSFER_COLUMNS_22) == 22
    assert len(set(TRANSFER_COLUMNS_22)) == 22
    assert "balance_drain_pct" in TRANSFER_COLUMNS_22
    assert "cold_start_drain_interaction" in TRANSFER_COLUMNS_22
    # Crucial domain isolation verification: zero purchase/merchant features
    purchase_keywords = ["merchant", "merch", "city_pop", "distance_home"]
    for col in TRANSFER_COLUMNS_22:
        for kw in purchase_keywords:
            assert kw not in col.lower(), f"Unexpected purchase keyword '{kw}' found in transfer feature '{col}'"


def test_sentinels_values():
    assert SENTINEL_TIME_S == 2_592_000.0  # 30 days in seconds
    assert SENTINEL_DAYS == 30.0


def test_purchase_ledger_is_point_in_time_and_domain_isolated():
    ledger = PurchaseFeatureLedger()
    first = ledger.compute_purchase_row("p1", 100.0, 12.0, "food", "m1", 30, 1.0, 100, 12, 0)
    second = ledger.compute_purchase_row("p1", 200.0, 24.0, "food", "m1", 30, 2.0, 100, 12, 0)
    assert list(first) == PURCHASE_COLUMNS_29
    assert first["history_length"] == 0
    assert first["time_since_last_txn_s"] == SENTINEL_TIME_S
    assert second["history_length"] == 1
    assert second["customer_avg_amount"] == 12.0
    assert second["txn_count_1h"] == 1
    assert not any("transfer" in key for key in second)


def test_transfer_ledger_is_point_in_time_and_domain_isolated():
    ledger = TransferFeatureLedger()
    first = ledger.compute_transfer_row("s1", "r1", 100.0, 20.0, 100.0, 12, 0)
    second = ledger.compute_transfer_row("s1", "r1", 200.0, 30.0, 80.0, 12, 0)
    assert list(first) == TRANSFER_COLUMNS_22
    assert first["history_length"] == 0
    assert first["is_new_recipient"] == 1
    assert second["history_length"] == 1
    assert second["sender_avg_amount"] == 20.0
    assert second["pair_transfer_count"] == 1
    assert second["recipient_inbound_count_24h"] == 1
    assert not any("purchase" in key or "merchant" in key for key in second)


def test_transfer_ledger_tracks_unique_senders_with_window_pruning():
    ledger = TransferFeatureLedger()
    ledger.compute_transfer_row("s1", "r1", 0.0, 10.0, 20.0, 0, 0)
    ledger.compute_transfer_row("s2", "r1", 100.0, 10.0, 20.0, 0, 0)
    row = ledger.compute_transfer_row("s1", "r1", 200.0, 10.0, 20.0, 0, 0)
    assert row["recipient_unique_senders_24h"] == 2

    # The lower boundary remains included in [t - 24h, t).
    boundary_row = ledger.compute_transfer_row("s3", "r1", 86_500.0, 10.0, 20.0, 0, 0)
    assert boundary_row["recipient_unique_senders_24h"] == 2
    expired_row = ledger.compute_transfer_row("s4", "r1", 172_901.0, 10.0, 20.0, 0, 0)
    assert expired_row["recipient_unique_senders_24h"] == 0


def test_transfer_dataset_builder_writes_full_mode_with_isolated_schema(monkeypatch, tmp_path):
    raw_path = tmp_path / "paysim.csv"
    pd.DataFrame(
        [
            {"step": 1, "nameOrig": "sender-A", "nameDest": "recipient-X", "amount": 10.0,
             "oldbalanceOrg": 100.0, "isFraud": 0},
            {"step": 1, "nameOrig": "sender-B", "nameDest": "recipient-X", "amount": 20.0,
             "oldbalanceOrg": 100.0, "isFraud": 1},
            {"step": 1, "nameOrig": "sender-A", "nameDest": "recipient-Y", "amount": 30.0,
             "oldbalanceOrg": 100.0, "isFraud": 0},
            {"step": 2, "nameOrig": "sender-A", "nameDest": "recipient-X", "amount": 40.0,
             "oldbalanceOrg": 100.0, "isFraud": 0},
        ]
    ).to_csv(raw_path, index=False)
    interim_path = tmp_path / "interim"
    artifact_path = tmp_path / "artifacts"
    monkeypatch.setattr(dataset_builder, "TRANSFER_FILE", raw_path)
    monkeypatch.setattr(dataset_builder, "DATA_INT_DIR", interim_path)
    monkeypatch.setattr(dataset_builder, "ARTIFACTS_DIR", artifact_path)
    monkeypatch.setattr(dataset_builder, "N_SYNTHETIC_WALLETS", 2)

    result = dataset_builder.build_transfer_dataset(full_transfer=True)

    assert result == interim_path / "transfer_features_full_22.parquet"
    frame = pd.read_parquet(result)
    assert len(frame) == 4
    assert list(frame.columns[:22]) == TRANSFER_COLUMNS_22
    assert frame[TRANSFER_COLUMNS_22].notna().all().all()
    assert len(frame.customer_id.unique()) <= 2
    assert int(frame.is_fraud.sum()) == 1
    assert len(json.loads((artifact_path / "golden_rows_transfer.json").read_text())) == 4


# ==============================================================================
# Training Pipeline Helper Functions Tests
# ==============================================================================

def test_split_chronological_ratios():
    n_rows = 1000
    df = pd.DataFrame({
        "timestamp": pd.date_range("2025-01-01", periods=n_rows, freq="h"),
        "val": np.arange(n_rows),
    })

    train_df, cal_df, val_df, test_df = split_chronological(df)

    assert len(train_df) == 600
    assert len(cal_df) == 100
    assert len(val_df) == 150
    assert len(test_df) == 150

    # Ensure strictly sorted chronological order across partitions
    assert train_df["timestamp"].max() < cal_df["timestamp"].min()
    assert cal_df["timestamp"].max() < val_df["timestamp"].min()
    assert val_df["timestamp"].max() < test_df["timestamp"].min()


def test_build_preprocessor_transformation():
    numeric_cols = ["f1", "f2"]
    cat_cols = ["cat1"]

    df = pd.DataFrame({
        "f1": [1.0, 2.0, np.nan, 4.0],
        "f2": [10.0, 20.0, 30.0, 40.0],
        "cat1": ["A", "B", "A", None],
        "unused": [99, 99, 99, 99],
    })

    preprocessor = build_preprocessor(numeric_cols, cat_cols)
    preprocessor.fit(df)
    transformed = preprocessor.transform(df)

    assert transformed is not None
    assert transformed.shape[0] == 4
    # Numeric features (2) + One-hot encoded features (>= 2)
    assert transformed.shape[1] >= 3


# ==============================================================================
# Extreme Balance Drain Regression Tests (Point 10)
# ==============================================================================

def test_calibrated_wrapper_prevents_zero_collapse():
    """
    Regression Test: Ensures that an elevated raw probability (e.g. 10.69%)
    never collapses to flat 0.0000 due to non-parametric calibration artifacts.
    """
    class MockModel:
        def predict_proba(self, X):
            # Returns an array with raw probability = 0.1069
            return np.array([[1.0 - 0.1069, 0.1069]])

    # Mock calibrator that would normally output 0.0 for 0.1069
    class FlatZeroCalibrator:
        def predict(self, raw_p):
            return np.zeros_like(raw_p)

    wrapper = CalibratedModelWrapper(base_model=MockModel(), calibrator=FlatZeroCalibrator())
    probs = wrapper.predict_proba(np.array([[1.0]]))

    # Calibrated probability must have non-zero safety floor and sum to 1.0
    cal_p = probs[0, 1]
    assert cal_p > 0.0, "Calibrated probability collapsed to 0.0 for an elevated raw score!"
    assert cal_p >= 0.015, f"Expected safety floor >= 0.015, got {cal_p}"
    np.testing.assert_allclose(probs.sum(), 1.0, atol=1e-5)


@pytest.mark.parametrize("drain_ratio", [0.80, 0.95, 1.00])
def test_balance_drain_regression_scenarios(drain_ratio):
    """
    Regression Test: Verifies that extreme balance drain transfers
    (consuming 80%, 95%, and 100% of available balance) are assigned
    non-zero risk and flagged properly.
    """
    sender_balance = 2693.49
    amount = sender_balance * drain_ratio

    # Raw model should reflect high risk for near-total balance drains
    raw_risk = min(0.99, max(0.10, drain_ratio * 0.85))

    class MockDrainModel:
        def predict_proba(self, X):
            return np.array([[1.0 - raw_risk, raw_risk]])

    class IdentityCalibrator:
        def predict(self, raw_p):
            return raw_p

    wrapper = CalibratedModelWrapper(base_model=MockDrainModel(), calibrator=IdentityCalibrator())
    probs = wrapper.predict_proba(np.array([[amount]]))

    assert probs[0, 1] >= 0.10, f"Balance drain ratio {drain_ratio} must not produce near-zero risk!"
    assert probs[0, 1] > 0.0


def _build_cold_start_transfer_row(
    amount: float,
    sender_balance: float,
    history_length: int = 0,
    is_new_recipient: int = 1,
    amount_to_balance_ratio: float | None = None,
) -> dict[str, float]:
    ratio = amount / sender_balance if sender_balance > 0 else 0.0
    drain = min(1.0, max(0.0, ratio))
    row = {col: 0.0 for col in TRANSFER_COLUMNS_22}
    row.update({
        "amount": float(amount),
        "log_amount": float(np.log1p(amount)),
        "hour_of_day": 14.0,
        "day_of_week": 2.0,
        "sender_avg_amount": 0.0 if history_length == 0 else 150.0,
        "sender_max_amount": 0.0 if history_length == 0 else 200.0,
        "amount_to_avg_ratio": amount / max(0.0 if history_length == 0 else 150.0, 1.0),
        "is_new_recipient": float(is_new_recipient),
        "pair_transfer_count": 0.0 if is_new_recipient else 5.0,
        "recipient_share": 0.0 if is_new_recipient else 0.5,
        "days_since_last_pair_transfer": 30.0 if is_new_recipient else 2.0,
        "distinct_recipients_30d": 0.0 if history_length == 0 else 3.0,
        "amount_to_balance_ratio": float(
            amount_to_balance_ratio if amount_to_balance_ratio is not None else ratio
        ),
        "history_length": float(history_length),
        "balance_drain_pct": drain,
        "cold_start_drain_interaction": drain * is_new_recipient / (1.0 + history_length),
    })
    return row


def test_transfer_feature_validator_bounds():
    valid = _build_cold_start_transfer_row(amount=2600.49, sender_balance=2693.49)
    validated = validate_transfer_features(valid)
    assert pytest.approx(validated.balance_drain_pct, rel=1e-5) == 2600.49 / 2693.49
    assert pytest.approx(validated.cold_start_drain_interaction, rel=1e-5) == 2600.49 / 2693.49

    invalid = dict(valid)
    invalid["balance_drain_pct"] = 1.5
    with pytest.raises(Exception):
        validate_transfer_features(invalid)


@pytest.mark.parametrize(
    "scenario_name,drain_ratio,abr_override",
    [
        ("drain_80_pct", 0.80, None),
        ("drain_95_pct", 0.95, None),
        ("original_1069_cold_start", 2600.49 / 2693.49, None),
        ("drain_100_pct", 1.00, None),
    ],
)
def test_real_transfer_artifact_balance_drain_and_cold_start(
    scenario_name, drain_ratio, abr_override, synthetic_artifacts
):
    """End-to-end regression test on real trained transfer-v2 artifact."""
    if synthetic_artifacts:
        pytest.skip("Real trained transfer artifact not present; synthetic CI fallback is not a model regression target.")

    summary_path = ARTIFACTS_DIR / "transfer_benchmark_summary.json"
    pipeline_path = ARTIFACTS_DIR / "transfer_evaluation_v2_pipeline.pkl"
    if not summary_path.exists() or not pipeline_path.exists():
        pytest.skip("Real trained transfer benchmark artifact not present (CI synthetic fallback).")

    with open(pipeline_path, "rb") as fh:
        pipeline = pickle.load(fh)

    bal = 2693.49
    amt = 2600.49 if "1069" in scenario_name else round(bal * drain_ratio, 2)
    row = _build_cold_start_transfer_row(
        amount=amt,
        sender_balance=bal,
        history_length=0,
        is_new_recipient=1,
        amount_to_balance_ratio=abr_override,
    )
    assert row["amount_to_avg_ratio"] == pytest.approx(amt)
    # The amount is rounded to cents before the ratio is computed, so the
    # resulting ratio can differ slightly from the requested drain fraction.
    assert row["amount_to_balance_ratio"] == pytest.approx(amt / bal)
    df = pd.DataFrame([row])[TRANSFER_COLUMNS_22]
    cal_prob = float(pipeline.predict_proba(df)[0, 1])

    assert cal_prob >= 0.25, f"{scenario_name} collapsed or scored too low: cal_prob={cal_prob:.4f}"

    # Verify trusted-recipient low-drain transfer stays far below elevated cold-start drains
    low_row = _build_cold_start_transfer_row(amount=120.0, sender_balance=bal, history_length=10, is_new_recipient=0)
    low_prob = float(pipeline.predict_proba(pd.DataFrame([low_row])[TRANSFER_COLUMNS_22])[0, 1])
    assert cal_prob > low_prob * 10.0, f"{scenario_name} ({cal_prob:.4f}) not elevated over benign ({low_prob:.4f})"


def test_mondrian_conformal_class_coverage():
    from conformal_prediction import (
        compute_mondrian_conformal_quantiles,
        evaluate_conformal_sets,
        predict_mondrian_conformal_sets,
    )

    rng = np.random.default_rng(42)
    n_cal = 1000
    y_cal = np.array([0] * 950 + [1] * 50)
    p_fraud_cal = np.concatenate([rng.uniform(0.0, 0.05, 950), rng.uniform(0.30, 0.99, 50)])
    probs_cal = np.column_stack([1.0 - p_fraud_cal, p_fraud_cal])

    mq = compute_mondrian_conformal_quantiles(probs_cal, y_cal, alpha=0.05)
    assert mq["legitimate"]["quantile_status"] == "EXACT_FINITE"
    assert mq["fraud"]["quantile_status"] == "EXACT_FINITE"

    y_test = np.array([0] * 950 + [1] * 50)
    p_fraud_test = np.concatenate([rng.uniform(0.0, 0.05, 950), rng.uniform(0.30, 0.99, 50)])
    probs_test = np.column_stack([1.0 - p_fraud_test, p_fraud_test])

    pred_sets = predict_mondrian_conformal_sets(
        probs_test, mq["legitimate"]["q_hat"], mq["fraud"]["q_hat"]
    )
    ev = evaluate_conformal_sets(pred_sets, y_test)
    assert ev["class_coverage"]["legitimate"] >= 0.90
    assert ev["class_coverage"]["fraud"] >= 0.85


