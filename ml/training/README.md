# ML Training Workspace (Member 1)

This directory is the dedicated development and experiment workspace for **Member 1 (Data, Training, Evaluation, Calibration, Statistics, and MLflow)**.

---

## Architecture: Training vs. Serving

> [!NOTE]
> **`ml-training` is a batch training/development environment, NOT a continuous runtime microservice.**  
> - It is **not** included in `docker-compose.yml` because it does not run as a 24/7 service.
> - **Execution model:** `Container starts -> executes training script -> produces model artifact in artifacts/ -> container exits`.
> - In contrast, `ml-serving/` is a separate runtime service that exposes a continuous FastAPI prediction API.

---

## Directory Structure

```text
ml/training/
├── Dockerfile           # Multi-stage, non-root Python 3.12 training image
├── .dockerignore        # Excludes virtual environments, caches, datasets, and artifacts
├── requirements.txt     # Baseline ML & data-science dependencies
├── README.md            # Workspace documentation and usage instructions
├── data/                # Local datasets (gitignored; mount at runtime)
├── src/                 # Member 1 training, preprocessing, and validation source code
└── artifacts/           # Trained model binaries and metrics output (gitignored; mount at runtime)
```

---

## Quickstart Guide

Member 1 does **not** need to install Python, pip, or ML dependencies on their host machine. All execution is handled inside the Docker container.

### 1. Build the Training Image

From the repository root:

```bash
docker build -t vigilia-ml-training ml/training
```

### 2. Run Scripts with Live Volume Mounts

Mounting the local directories allows you to edit Python files in your host IDE (e.g., VS Code) while executing inside the container with immediate effect:

```bash
# Run a specific training or evaluation script
docker run --rm \
  -v $(pwd)/ml/training/src:/workspace/src \
  -v $(pwd)/ml/training/data:/workspace/data \
  -v $(pwd)/ml/training/artifacts:/workspace/artifacts \
  vigilia-ml-training python src/main.py
```

### 3. Open an Interactive Container Shell

To run interactive one-off commands, inspect datasets, or test scripts:

```bash
docker run --rm -it \
  -v $(pwd)/ml/training/src:/workspace/src \
  -v $(pwd)/ml/training/data:/workspace/data \
  -v $(pwd)/ml/training/artifacts:/workspace/artifacts \
  vigilia-ml-training bash
```

---

## Managing Dependencies

The baseline environment includes:
- `numpy` & `pandas`: Data ingestion and feature manipulation
- `scipy`: Statistical testing (Friedman/Wilcoxon, Holm)
- `scikit-learn`: Benchmark models, metrics, and calibration
- `mlflow`: Experiment tracking and model artifact packaging

### Adding or Updating Packages:
1. Edit `ml/training/requirements.txt` to add or update desired libraries.
2. **Rebuild the image** after any change to `requirements.txt`:
   ```bash
   docker build -t vigilia-ml-training ml/training
   ```

---

## MLflow Tracking & Model Registry Integration

The Vigilia platform provides an MLflow Tracking Server backed by PostgreSQL metadata storage and persistent artifact proxying.

### Tracking URIs
* **From inside Docker containers (`vigilia_default` network)**:
  ```bash
  export MLFLOW_TRACKING_URI="http://mlflow:5000"
  ```
* **From the host machine / local terminal**:
  ```bash
  export MLFLOW_TRACKING_URI="http://localhost:5000"
  ```
* **Web UI**: Open `http://localhost:5000` in your browser.

### Verifying Connection (Smoke Test)
A self-contained smoke test (`smoke_test_mlflow.py`) validates experiment creation, metric/parameter logging, artifact proxying, and registering models with the `@champion` alias:

```bash
# Run from inside Docker connected to Compose network:
docker run --rm \
  --network vigilia_default \
  -e MLFLOW_TRACKING_URI=http://mlflow:5000 \
  vigilia-ml-training python smoke_test_mlflow.py

# Or run from your host machine (if virtual environment is active):
export MLFLOW_TRACKING_URI=http://localhost:5000
python ml/training/smoke_test_mlflow.py
```

### Logging & Registering the Champion Model in Python
In your training scripts (`ml/training/src/`), use the following pattern:

```python
import os
import mlflow
from mlflow.tracking import MlflowClient

# 1. Connect to tracking server
mlflow.set_tracking_uri(os.getenv("MLFLOW_TRACKING_URI", "http://mlflow:5000"))
mlflow.set_experiment("vigilia-fraud-detection")

with mlflow.start_run(run_name="model_run_1"):
    # Log hyperparameters and metrics
    mlflow.log_params({"model_type": "xgboost", "max_depth": 6})
    mlflow.log_metrics({"f1_score": 0.942, "auc_roc": 0.985})
    
    # Log model artifacts to Model Registry
    model_name = "vigilia_fraud_detector"
    mlflow.sklearn.log_model(
        sk_model=fitted_pipeline,
        artifact_path="model",
        registered_model_name=model_name
    )

# 2. Promote model version to 'champion' alias
client = MlflowClient()
registered_model = client.get_registered_model(model_name)
latest_version = registered_model.latest_versions[-1].version
client.set_registered_model_alias(name=model_name, alias="champion", version=latest_version)
print(f"Version {latest_version} promoted to @champion")
```

---

## Isolated Domain ML Pipeline (`purchase-v2` & `transfer-v2`)

### Chronological Evaluation v2

Run the natural-rate, task-isolated evaluation with:

```bash
python src/train_isolated_domains.py --domain all
python src/transfer_history_ablation.py
```

The evaluation reserves separate chronological slices for model selection, calibrator fitting, calibrator selection, threshold selection, and conformal calibration. Sparkov's supplied `fraudTest.csv` remains the purchase holdout and is reported as three chronological windows. PaySim reserves its final 15% as three chronological test windows. Neither validation nor test data is resampled.

Reports, reliability plots, and review-budget curves are written under `reports/chronological_evaluation_v2/`. Candidate pipelines use the `*_evaluation_v2_pipeline.pkl` names and do not replace existing champion files. The transfer ablation compares all current history features with a six-feature no-history variant on the same splits.

Optional tuning now uses forward-in-time folds and fits preprocessing within each training fold. Those fold scores are labeled exploratory; use the dedicated chronological test windows for future-period performance estimates.

Purchase and Transfer datasets are built independently. Purchase uses 29 point-in-time features from Sparkov; Transfer uses 22 point-in-time features from PaySim. The full Transfer build reads all 532,909 PaySim rows and hashes sender IDs into a deterministic 3,000-wallet PaySim-only pool. The pool keeps useful multi-day history while producing about 10 prior sender transactions per row in the 24-hour window on average; it never reads Purchase data.

### Running the End-to-End Pipeline

1. **Prepare Transfer Dataset (only if the filtered PaySim CSV is missing)**:
   ```bash
   python src/prepare_transfer_data.py
   ```
2. **Build development datasets and golden rows**:
   ```bash
   python src/build_isolated_datasets.py --domain all
   ```
   Build the complete production datasets before training both domains:
   ```bash
   python src/build_isolated_datasets.py --domain purchase --full-purchase
   python src/build_isolated_datasets.py --domain transfer --full-transfer
   ```
   Full outputs are `purchase_features_full_29.parquet` (1,852,394 rows) and `transfer_features_full_22.parquet` (532,909 rows). The training, conformal, tuning, and visualization scripts prefer the full files when present and fall back to the 150k development datasets otherwise.
3. **Train isolated domain models**:
   ```bash
   python src/train_isolated_domains.py
   ```
   Use `--domain transfer` while iterating on PaySim, then omit the flag for the final two-domain training run. Conformal calibration and visualizations accept the same `--domain purchase|transfer|all` option.
   Optional isolated tuning and validation:
   ```bash
   python src/tune_and_validate_isolated_domains.py
   ```
4. **Run conformal calibration and artifact parity tests**:
   ```bash
   python src/conformal_prediction.py
   python src/generate_visualizations.py
   pytest tests -v
   pytest tests/test_dual_domain_artifacts.py -v
   ```
   Register both champions against the Docker PostgreSQL-backed MLflow service:
   ```bash
   # PowerShell
   $env:MLFLOW_TRACKING_URI = "http://localhost:5000"
   python src/register_isolated_champions.py
   ```
5. **Register chronological v2 candidates without changing champion aliases**:
   ```bash
   # Run from ml/training; registration currently targets local Compose MLflow.
   export MLFLOW_TRACKING_URI=http://localhost:5000
   python src/register_v2_candidates.py --domain all
   ```
   The JSON output includes `promotion_workflow_inputs` for each registered version. Copy that exact `model_name`, `version`, and `family` into the `model-promotion.yml` manual workflow. Candidate registration does not move `@champion`; promotion must use the same MLflow registry where the candidate was registered. Do not use a `latest` version lookup.
   To register into GKE's registry from Cloud Shell, first authenticate to the cluster and run `kubectl port-forward --namespace vigilia service/mlflow 5000:5000` in another terminal. Keep it running while executing the registration command above; `localhost:5000` then targets GKE MLflow. Do not register to local Compose and try promoting that version against GKE.
6. **Run the Java golden dataset parity test from the repository root**:
   ```bash
   mvn -f backend/pom.xml -pl risk-management-service test -Dtest=GoldenDatasetValidationTest
   ```

### Output Artifacts in `artifacts/`

| Artifact | Size | Description |
|---|:---:|---|
| `feature_spec.json` | 6.5 KB | Canonical schema, types, and cold-start sentinels ($2,592,000$s) |
| `golden_rows_purchase.json` | generated | 250 purchase fixture rows with exactly 29 features for Java parity |
| `golden_rows_transfer.json` | generated | 250 transfer fixture rows with exactly 22 features for Java parity |
| `purchase_champion_pipeline.pkl` | generated | Calibrated production pipeline trained on 29 features |
| `transfer_champion_pipeline.pkl` | generated | Calibrated production pipeline trained on 22 features |
| `purchase_benchmark_summary.json` | generated | Isolated purchase validation metrics |
| `transfer_benchmark_summary.json` | generated | Isolated transfer validation metrics |
| `purchase_conformal_config.json` / `transfer_conformal_config.json` | generated | Split and class-conditional Mondrian calibration metrics |
| `purchase_pca/tsne/umap_points.json` / `transfer_pca/tsne/umap_points.json` | generated | 2,500 aligned points per method and domain on full datasets |


