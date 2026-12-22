import os
import sys
import pickle
import json
from pathlib import Path
import mlflow
import mlflow.sklearn
from mlflow import MlflowClient

MLFLOW_TRACKING_URI = os.getenv("MLFLOW_TRACKING_URI", "http://localhost:5000")
ARTIFACTS_DIR = Path(os.getenv("ARTIFACTS_DIR", "/artifacts"))

PURCHASE_MODEL_NAME = "purchase-fraud-model"
TRANSFER_MODEL_NAME = "transfer-fraud-model"
LEGACY_MODEL_NAME   = "fraud-model"
CHAMPION_ALIAS      = "champion"

PURCHASE_PKL = ARTIFACTS_DIR / "purchase_champion_pipeline.pkl"
TRANSFER_PKL = ARTIFACTS_DIR / "transfer_champion_pipeline.pkl"
PROMOTE_CHAMPIONS = os.getenv("MLFLOW_PROMOTE_CHAMPIONS", "false").strip().lower() == "true"
PROMOTION_APPROVED = os.getenv("MLFLOW_PROMOTION_APPROVED", "false").strip().lower() == "true"
METADATA_APPROVED = os.getenv("MLFLOW_METADATA_APPROVED", "false").strip().lower() == "true"

MODEL_METADATA = {
    PURCHASE_MODEL_NAME: (
        ARTIFACTS_DIR / "feature_spec.json",
        ARTIFACTS_DIR / "purchase_model_card.json",
        ARTIFACTS_DIR / "purchase_conformal_config.json",
    ),
    TRANSFER_MODEL_NAME: (
        ARTIFACTS_DIR / "feature_spec.json",
        ARTIFACTS_DIR / "transfer_model_card.json",
        ARTIFACTS_DIR / "transfer_conformal_config.json",
    ),
}

def load_pkl(path):
    if not path.exists():
        print(f"Warning: {path} does not exist!")
        return None
    with open(path, "rb") as f:
        return pickle.load(f)

def register(pipeline, model_name):
    if pipeline is None:
        return
    if not METADATA_APPROVED:
        raise RuntimeError(
            "Model registration is blocked until MLFLOW_METADATA_APPROVED=true "
            "after model-owner review of the artifacts in /artifacts."
        )
    print(f"Registering '{model_name}'...")
    with mlflow.start_run(run_name=f"register_{model_name}") as run:
        model_info = mlflow.sklearn.log_model(
            sk_model=pipeline,
            artifact_path="model",
            registered_model_name=model_name,
            serialization_format="cloudpickle"
        )
        for metadata_path in MODEL_METADATA.get(model_name, ()):
            if metadata_path.is_file():
                mlflow.log_artifact(str(metadata_path), artifact_path="metadata")

    version = model_info.registered_model_version
    if not version:
        raise RuntimeError(f"MLflow did not return the registered version for '{model_name}'.")

    if not PROMOTE_CHAMPIONS:
        print(f"Registered '{model_name}' version {version}; champion alias unchanged.")
        return
    if not PROMOTION_APPROVED:
        raise RuntimeError(
            "Champion promotion is disabled unless MLFLOW_PROMOTION_APPROVED=true "
            "after model-owner validation."
        )

    client = MlflowClient()
    client.set_registered_model_alias(name=model_name, alias=CHAMPION_ALIAS, version=str(version))
    print(f"Set '{model_name}' alias '@{CHAMPION_ALIAS}' -> version {version}")

def main():
    mlflow.set_tracking_uri(MLFLOW_TRACKING_URI)
    print(f"Connected to MLflow: {MLFLOW_TRACKING_URI}")
    
    p_pipe = load_pkl(PURCHASE_PKL)
    t_pipe = load_pkl(TRANSFER_PKL)
    
    register(p_pipe, PURCHASE_MODEL_NAME)
    register(t_pipe, TRANSFER_MODEL_NAME)
    register(p_pipe, LEGACY_MODEL_NAME)
    print("Registration completed successfully!")

if __name__ == "__main__":
    main()
