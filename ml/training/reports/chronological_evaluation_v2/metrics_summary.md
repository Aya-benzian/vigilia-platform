# Fraud model evaluation summary

This summary uses the refreshed chronological evaluation for the purchase model and transfer model v6. Each model was evaluated on three later test windows. Results describe offline performance on the public historical datasets used for the project.

## Training data

The report records the training data sizes, but does not report in-sample training confusion matrices or training accuracy. The later test results below are a more useful estimate of performance on unseen data.

| Model | Training rows | Fraud cases | Fraud rate |
|---|---:|---:|---:|
| Purchase | 842,838 | 4,873 | 0.58% |
| Transfer v6 | 282,441 | 1,431 | 0.51% |

## Combined results on the three test windows

| Metric | Purchase | Transfer v6 |
|---|---:|---:|
| Test transactions | 555,719 | 79,937 |
| Alert threshold | 0.098947 | 0.000320 |
| True positives (TP) | 2,015 | 2,002 |
| False positives (FP) | 328 | 212 |
| True negatives (TN) | 553,246 | 77,722 |
| False negatives (FN) | 130 | 1 |
| Accuracy | 99.92% | 99.73% |
| Precision | 86.00% | 90.42% |
| Recall | 93.94% | 99.95% |
| Specificity | 99.94% | 99.73% |
| False positive rate | 0.059% | 0.272% |
| False negative rate | 6.06% | 0.050% |
| Balanced accuracy | 96.94% | 99.84% |
| F1 score | 89.80% | 94.95% |
| F2 score | 92.24% | 97.89% |
| ROC-AUC | 99.79% | 99.96% |
| Average Precision (AP) | 96.76% | 99.28% |
| Matthews correlation (MCC) | 0.898 | 0.949 |
| Brier score (lower is better) | 0.000455 | 0.000930 |

The all-safe baseline accuracy (predict every transaction as legitimate) is 99.61% for purchase and 97.49% for transfer. This shows why accuracy alone can be misleading when fraud is rare; precision and recall matter too.

## Results by test period

| Model | Test window | TP | FP | TN | FN | Precision | Recall |
|---|---|---:|---:|---:|---:|---:|---:|
| Purchase | 1 | 744 | 112 | 184,331 | 52 | 86.92% | 93.47% |
| Purchase | 2 | 860 | 130 | 184,200 | 50 | 86.87% | 94.51% |
| Purchase | 3 (latest) | 411 | 86 | 184,715 | 28 | 82.70% | 93.62% |
| Transfer v6 | 1 | 129 | 28 | 26,488 | 0 | 82.17% | 100.00% |
| Transfer v6 | 2 | 645 | 50 | 25,951 | 0 | 92.81% | 100.00% |
| Transfer v6 | 3 (latest) | 1,228 | 134 | 25,283 | 1 | 90.16% | 99.92% |

## Interpretation

- **Purchase:** It caught 93.94% of fraud across the test data. Combined precision was 86.00%, but fell to 82.70% in the latest window, below the project's 85% target. It did not meet that target consistently over time.
- **Transfer v6:** It caught 99.95% of fraud across the test data, with 90.42% combined precision. Precision was lower in the first test window (82.17%), so false-alert performance varied by period.
- **Overall:** Both classifiers performed strongly on these datasets; transfer v6 had stronger combined threshold metrics. These offline results do not establish performance on live financial data.

## Separate uncertainty-output caveat

Split-conformal fraud-class coverage was 6.4%–11.0% for purchase and 0% for transfer across the test windows. This is weak fraud coverage and is separate from the classifier metrics above. Do not present the uncertainty output as reliably covering fraud cases based on this evaluation.

## Threshold validation

Thresholds were selected using validation data before the final test windows. Purchase reached 85.09% precision and 96.52% recall on its threshold-validation split. Transfer reached 85.89% precision and 100% recall there. Purchase's latest test-window precision shows that meeting the target on validation did not guarantee meeting it on later data.

## Metric meanings

- **TP:** fraudulent transactions correctly flagged.
- **FP:** legitimate transactions incorrectly flagged.
- **TN:** legitimate transactions correctly passed.
- **FN:** fraudulent transactions missed by the model.
- **Precision:** Of the transactions flagged, the share that were fraud.
- **Recall:** Of all fraud cases, the share the model flagged.
- **Specificity:** Of all legitimate transactions, the share correctly passed.
- **ROC-AUC / AP:** How well the model ranks fraud above legitimate activity across thresholds. AP is especially useful when fraud is rare.
- **F1 / F2:** Combined precision-and-recall scores; F2 gives more weight to recall.
- **MCC:** A balanced score based on all four confusion-matrix counts; closer to 1 is better.
- **Brier score:** Probability error; lower is better.

## Source reports

- [`summary.md`](summary.md)
- [`purchase_evaluation.json`](purchase_evaluation.json)
- [`transfer_evaluation.json`](transfer_evaluation.json)

This summary uses the refreshed chronological reports above, not the older generic `ml/training/artifacts/test_metrics.json`, which contains different results from another evaluation run.
