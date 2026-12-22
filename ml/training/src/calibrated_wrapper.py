"""
calibrated_wrapper.py — Independent wrapper for calibrated classifiers.

Defined in its own module to allow clean pickling and unpickling across
different runtime contexts, pytest suites, and ML serving containers
without depending on __main__.
"""

import numpy as np
from sklearn.base import BaseEstimator, ClassifierMixin
from sklearn.linear_model import LogisticRegression


def _positive_class_index(estimator, pos_label=1) -> int:
    """Return the probability column associated with ``pos_label``."""
    classes = getattr(estimator, "classes_", None)
    if classes is None:
        return 1

    classes = np.asarray(classes)
    matches = np.flatnonzero(classes == pos_label)
    if not len(matches):
        raise ValueError(f"Estimator classes_ does not contain positive class {pos_label!r}.")
    return int(matches[0])


class LogitPlattCalibrator:
    """Logit-space Platt scaling calibrator preventing probability ceiling compression."""

    def __init__(self, c_reg: float = 1.0, min_prob: float = 5e-4):
        self.c_reg = c_reg
        self.min_prob = min_prob
        self.lr = LogisticRegression(C=c_reg, max_iter=1000)

    def _logit(self, raw_p):
        lo = getattr(self, "min_prob", 5e-4)
        p = np.clip(np.asarray(raw_p, dtype=float).ravel(), lo, 1.0 - 1e-6)
        return np.log(p / (1.0 - p)).reshape(-1, 1)

    def fit(self, raw_p, y):
        self.lr.fit(self._logit(raw_p), y)
        return self

    def predict_proba(self, raw_p):
        return self.lr.predict_proba(self._logit(raw_p))


class CalibratedModelWrapper(BaseEstimator, ClassifierMixin):
    """Combines a base classifier and an isotonic probability calibrator."""

    def __init__(self, base_model=None, calibrator=None):
        self.base_model = base_model
        self.calibrator = calibrator

    def fit(self, X=None, y=None):
        """Fit stub to satisfy sklearn Pipeline contract."""
        self.classes_ = np.array([0, 1])
        return self

    @property
    def classes_(self):
        return getattr(self, "_classes", np.array([0, 1]))

    @classes_.setter
    def classes_(self, value):
        self._classes = np.asarray(value)

    def __sklearn_is_fitted__(self):
        """Signal to sklearn check_is_fitted that wrapper is ready for inference."""
        return self.base_model is not None and self.calibrator is not None

    def predict_proba(self, X):
        if self.base_model is None or self.calibrator is None:
            raise ValueError("CalibratedModelWrapper requires both base_model and calibrator to be set.")
        if not hasattr(self.calibrator, "predict_proba") and not hasattr(self.calibrator, "predict"):
            raise TypeError("CalibratedModelWrapper calibrator must provide predict_proba or predict.")

        if hasattr(self.base_model, "predict_proba"):
            base_proba = self.base_model.predict_proba(X)
            raw_p = base_proba[:, _positive_class_index(self.base_model)]
        else:
            df = self.base_model.decision_function(X)
            raw_p = 1.0 / (1.0 + np.exp(-df))

        if hasattr(self.calibrator, "predict_proba"):
            cal_proba = self.calibrator.predict_proba(raw_p.reshape(-1, 1))
            cal_p = cal_proba[:, _positive_class_index(self.calibrator)]
        elif hasattr(self.calibrator, "predict"):
            cal_p = np.clip(self.calibrator.predict(raw_p), 0.0, 1.0)

        # Safety floor: Prevent non-parametric zero-collapse on suspicious raw scores
        # If the underlying model detects elevated risk (raw_p >= 0.08), the calibrated score
        # must never collapse to flat 0.0000 due to sparse calibration holdouts.
        floor = np.where(raw_p >= 0.08, np.minimum(raw_p * 0.15, 0.05), 0.0)
        cal_p = np.maximum(cal_p, floor)
        cal_p = np.clip(cal_p, 0.0, 1.0)

        return np.column_stack([1.0 - cal_p, cal_p])

    def predict(self, X, threshold=0.5):
        return (self.predict_proba(X)[:, 1] >= threshold).astype(int)
