# Chronological ML evaluation v2

All windows retain natural class prevalence. AP means Average Precision. The all-safe accuracy baseline is included in the JSON per window; accuracy and ROC-AUC should be read alongside fraud recall and false-alert rates. Brier is shown against the constant-prevalence Brier baseline p(1-p).

| Domain | Window | Rows | Fraud rate | Calibrator / threshold | AP | ROC-AUC | Precision (95% CI) | Recall | FPR | Brier / train-prevalence baseline | Alerts / 10,000 |
|---|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|
| purchase | model_selection | 103,734 | 0.4820% | logit_platt_sigmoid / 0.102126 | 0.9818 | 0.9998 | 0.878 (0.848–0.903) | 0.9640 | 0.0006 | 0.000445 / 0.004798 | 52.9 |
| purchase | calibrator_selection | 51,867 | 0.7442% | logit_platt_sigmoid / 0.102126 | 0.9868 | 0.9999 | 0.901 (0.868–0.926) | 0.9663 | 0.0008 | 0.000658 / 0.007389 | 79.8 |
| purchase | threshold_selection | 90,767 | 0.4429% | logit_platt_sigmoid / 0.102126 | 0.9788 | 0.9996 | 0.853 (0.818–0.883) | 0.9677 | 0.0007 | 0.000381 / 0.004411 | 50.2 |
| purchase | conformal_calibration | 129,668 | 0.6416% | logit_platt_sigmoid / 0.102126 | 0.9843 | 0.9991 | 0.900 (0.879–0.918) | 0.9724 | 0.0007 | 0.000525 / 0.006376 | 69.3 |
| purchase | test_window_1 | 185,239 | 0.4297% | logit_platt_sigmoid / 0.102126 | 0.9627 | 0.9989 | 0.867 (0.842–0.888) | 0.9296 | 0.0006 | 0.000574 / 0.004281 | 46.1 |
| purchase | test_window_2 | 185,240 | 0.4913% | logit_platt_sigmoid / 0.102126 | 0.9705 | 0.9973 | 0.863 (0.841–0.883) | 0.9451 | 0.0007 | 0.000522 / 0.004889 | 53.8 |
| purchase | test_window_3 | 185,240 | 0.2370% | logit_platt_sigmoid / 0.102126 | 0.9607 | 0.9974 | 0.825 (0.789–0.856) | 0.9362 | 0.0005 | 0.000317 / 0.002376 | 26.9 |
| transfer | model_selection | 37,304 | 0.4530% | isotonic / 0.013973 | 0.9057 | 0.9997 | 0.765 (0.705–0.816) | 1.0000 | 0.0014 | 0.000947 / 0.004510 | 59.2 |
| transfer | calibrator_selection | 21,317 | 0.4738% | isotonic / 0.013973 | 0.9731 | 0.9999 | 0.910 (0.842–0.950) | 1.0000 | 0.0005 | 0.000390 / 0.004716 | 52.1 |
| transfer | threshold_selection | 42,633 | 0.3284% | isotonic / 0.013973 | 0.9569 | 0.9999 | 0.870 (0.809–0.913) | 1.0000 | 0.0005 | 0.000413 / 0.003276 | 37.8 |
| transfer | conformal_calibration | 37,303 | 0.3619% | isotonic / 0.013973 | 0.9437 | 0.9998 | 0.839 (0.774–0.887) | 1.0000 | 0.0007 | 0.000579 / 0.003608 | 43.2 |
| transfer | test_window_1 | 26,645 | 0.4841% | isotonic / 0.013973 | 0.9584 | 0.9998 | 0.838 (0.771–0.888) | 1.0000 | 0.0009 | 0.000659 / 0.004818 | 57.8 |
| transfer | test_window_2 | 26,646 | 2.4206% | isotonic / 0.013973 | 0.9914 | 0.9999 | 0.971 (0.956–0.982) | 1.0000 | 0.0007 | 0.000865 / 0.023987 | 249.2 |
| transfer | test_window_3 | 26,646 | 4.6123% | isotonic / 0.013973 | 0.9886 | 0.9993 | 0.973 (0.963–0.981) | 0.9992 | 0.0013 | 0.001646 / 0.045682 | 473.6 |

Purchase 85% precision target: **not consistently met across chronological test windows**. Combined untouched test point estimate 0.856 (95% Wilson CI 0.842–0.870; the 95% interval includes values below 85%); latest window 0.825 (95% Wilson CI 0.789–0.856).

Purchase split-conformal fraud-class coverage across test windows: 7.9%, 12.5%, 8.2%; the nominal marginal guarantee assumes exchangeability. Transfer split-conformal fraud-class coverage across test windows: 59.7%, 63.6%, 62.0%; the nominal marginal guarantee assumes exchangeability.

Class-weighted training is the baseline; no rows were resampled or synthetically added. Full confidence intervals, confusion matrices, split boundaries, checksums, thresholds, cost analysis, and reliability bins are in `comparison.json` and the per-domain JSON files. Cost estimates treat the full amount as missed-fraud loss and each false alert as 5 assumed cost units; PaySim amounts are synthetic units and are not converted to currency.
