"""
calibrated_wrapper.py — Independent wrapper for calibrated classifiers.

Defined in its own module to allow clean pickling and unpickling across
different runtime contexts, pytest suites, and ML serving containers
without depending on __main__.
"""

import numpy as np
from sklearn.base import BaseEstimator, ClassifierMixin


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
        if hasattr(self.base_model, "predict_proba"):
            raw_p = self.base_model.predict_proba(X)[:, 1]
        else:
            df = self.base_model.decision_function(X)
            raw_p = 1.0 / (1.0 + np.exp(-df))

        if hasattr(self.calibrator, "predict_proba"):
            cal_p = self.calibrator.predict_proba(raw_p.reshape(-1, 1))[:, 1]
        elif hasattr(self.calibrator, "predict"):
            cal_p = np.clip(self.calibrator.predict(raw_p), 0.0, 1.0)
        else:
            cal_p = raw_p

        # Safety floor: Prevent non-parametric zero-collapse on suspicious raw scores
        # If the underlying model detects elevated risk (raw_p >= 0.08), the calibrated score
        # must never collapse to flat 0.0000 due to sparse calibration holdouts.
        floor = np.where(raw_p >= 0.08, np.minimum(raw_p * 0.15, 0.05), 0.0)
        cal_p = np.maximum(cal_p, floor)
        cal_p = np.clip(cal_p, 0.0, 1.0)

        return np.column_stack([1.0 - cal_p, cal_p])

    def predict(self, X, threshold=0.5):
        return (self.predict_proba(X)[:, 1] >= threshold).astype(int)
