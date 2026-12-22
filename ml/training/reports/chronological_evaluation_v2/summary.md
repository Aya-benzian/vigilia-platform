# Chronological ML evaluation v2

All windows retain natural class prevalence. AP means Average Precision. The all-safe accuracy baseline is included in the JSON per window; accuracy and ROC-AUC should be read alongside fraud recall and false-alert rates. Brier is shown against the constant-prevalence Brier baseline p(1-p).

| Domain | Window | Rows | Fraud rate | Calibrator / threshold | AP | ROC-AUC | Precision (95% CI) | Recall | FPR | Brier / train-prevalence baseline | Alerts / 10,000 |
|---|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|
| transfer | model_selection | 37,304 | 0.4530% | logit_platt_sigmoid / 0.000320 | 0.9294 | 0.9997 | 0.722 (0.662–0.776) | 1.0000 | 0.0018 | 0.000991 / 0.004510 | 62.7 |
| transfer | calibrator_selection | 21,317 | 0.4738% | logit_platt_sigmoid / 0.000320 | 0.9853 | 0.9999 | 0.871 (0.798–0.920) | 1.0000 | 0.0007 | 0.000363 / 0.004716 | 54.4 |
| transfer | threshold_selection | 42,633 | 0.3284% | logit_platt_sigmoid / 0.000320 | 0.9597 | 0.9999 | 0.859 (0.797–0.904) | 1.0000 | 0.0005 | 0.000463 / 0.003276 | 38.2 |
| transfer | conformal_calibration | 37,303 | 0.3619% | logit_platt_sigmoid / 0.000320 | 0.9551 | 0.9998 | 0.813 (0.747–0.865) | 1.0000 | 0.0008 | 0.000575 / 0.003608 | 44.5 |
| transfer | test_window_1 | 26,645 | 0.4841% | logit_platt_sigmoid / 0.000320 | 0.9656 | 0.9998 | 0.822 (0.754–0.874) | 1.0000 | 0.0011 | 0.000710 / 0.004818 | 58.9 |
| transfer | test_window_2 | 26,646 | 2.4206% | logit_platt_sigmoid / 0.000320 | 0.9944 | 0.9999 | 0.928 (0.906–0.945) | 1.0000 | 0.0019 | 0.000716 / 0.023987 | 260.8 |
| transfer | test_window_3 | 26,646 | 4.6123% | logit_platt_sigmoid / 0.000320 | 0.9928 | 0.9993 | 0.902 (0.885–0.916) | 0.9992 | 0.0053 | 0.001364 / 0.045682 | 511.1 |
| purchase | model_selection | 103,734 | 0.4820% | logit_platt_sigmoid / 0.098947 | 0.9818 | 0.9998 | 0.874 (0.844–0.899) | 0.9740 | 0.0007 | 0.000440 / 0.004798 | 53.7 |
| purchase | calibrator_selection | 51,867 | 0.7442% | logit_platt_sigmoid / 0.098947 | 0.9870 | 0.9999 | 0.902 (0.870–0.928) | 0.9585 | 0.0008 | 0.000685 / 0.007389 | 79.0 |
| purchase | threshold_selection | 90,767 | 0.4429% | logit_platt_sigmoid / 0.098947 | 0.9785 | 0.9996 | 0.851 (0.815–0.881) | 0.9652 | 0.0008 | 0.000391 / 0.004411 | 50.2 |
| purchase | conformal_calibration | 129,668 | 0.6416% | logit_platt_sigmoid / 0.098947 | 0.9853 | 0.9997 | 0.901 (0.880–0.919) | 0.9675 | 0.0007 | 0.000496 / 0.006376 | 68.9 |
| purchase | test_window_1 | 185,239 | 0.4297% | logit_platt_sigmoid / 0.098947 | 0.9668 | 0.9990 | 0.869 (0.845–0.890) | 0.9347 | 0.0006 | 0.000549 / 0.004281 | 46.2 |
| purchase | test_window_2 | 185,240 | 0.4913% | logit_platt_sigmoid / 0.098947 | 0.9712 | 0.9973 | 0.869 (0.846–0.888) | 0.9451 | 0.0007 | 0.000508 / 0.004889 | 53.4 |
| purchase | test_window_3 | 185,240 | 0.2370% | logit_platt_sigmoid / 0.098947 | 0.9622 | 0.9973 | 0.827 (0.791–0.858) | 0.9362 | 0.0005 | 0.000308 / 0.002376 | 26.8 |

Purchase 85% precision target: **not consistently met across chronological test windows**. Combined untouched test point estimate 0.860 (95% Wilson CI 0.845–0.873; the 95% interval includes values below 85%); latest window 0.827 (95% Wilson CI 0.791–0.858).

Transfer split-conformal fraud-class coverage across test windows: 0.0%, 0.0%, 0.0%; the nominal marginal guarantee assumes exchangeability. Purchase split-conformal fraud-class coverage across test windows: 6.4%, 11.0%, 7.3%; the nominal marginal guarantee assumes exchangeability.

Class-weighted training is the baseline; no rows were resampled or synthetically added. Full confidence intervals, confusion matrices, split boundaries, checksums, thresholds, cost analysis, and reliability bins are in `comparison.json` and the per-domain JSON files. Cost estimates treat the full amount as missed-fraud loss and each false alert as 5 assumed cost units; PaySim amounts are synthetic units and are not converted to currency.
