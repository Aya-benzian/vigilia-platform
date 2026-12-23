"""Copy the existing champion model artifacts between MLflow registries.

This copies the complete source run artifacts (including model metadata) into
the destination registry, registers new destination model versions, and points
the destination ``champion`` aliases at them. It never retrains or deserializes
the model.

Required environment variables:
    SOURCE_MLFLOW_TRACKING_URI
    TARGET_MLFLOW_TRACKING_URI
"""

from __future__ import annotations

import os
import tempfile
import time
from pathlib import Path

import mlflow
from mlflow import MlflowClient
from mlflow.exceptions import MlflowException


MODEL_NAMES = ("purchase-fraud-model", "transfer-fraud-model")
CHAMPION_ALIAS = "champion"
EXPERIMENT_NAME = "vigilia-champion-migration"
REGISTRATION_TIMEOUT_SECONDS = 300


def _ensure_registered_model(client: MlflowClient, name: str) -> None:
    try:
        client.get_registered_model(name)
    except MlflowException as exc:
        if "RESOURCE_DOES_NOT_EXIST" not in str(exc):
            raise
        client.create_registered_model(name)


def _experiment_id(client: MlflowClient) -> str:
    for experiment in client.search_experiments():
        if experiment.name == EXPERIMENT_NAME:
            return experiment.experiment_id
    return client.create_experiment(EXPERIMENT_NAME)


def _copy_model(source_uri: str, target_uri: str, name: str) -> None:
    source_client = MlflowClient(tracking_uri=source_uri)
    target_client = MlflowClient(tracking_uri=target_uri)

    source_version = source_client.get_model_version_by_alias(name, CHAMPION_ALIAS)
    try:
        target_client.get_model_version_by_alias(name, CHAMPION_ALIAS)
    except MlflowException as exc:
        if "RESOURCE_DOES_NOT_EXIST" not in str(exc):
            raise
    else:
        raise RuntimeError(
            f"Destination already has {name}@{CHAMPION_ALIAS}; refusing to overwrite it."
        )

    source_run_id = source_version.run_id
    if not source_run_id:
        raise RuntimeError(f"Source champion {name} v{source_version.version} has no run ID.")

    print(f"Copying {name}@{CHAMPION_ALIAS} from source version {source_version.version}...")
    with tempfile.TemporaryDirectory(prefix="vigilia-mlflow-copy-") as temp_dir:
        artifact_dir = Path(temp_dir)
        for artifact in source_client.list_artifacts(source_run_id):
            source_client.download_artifacts(
                run_id=source_run_id,
                path=artifact.path,
                dst_path=str(artifact_dir),
            )
        if not (artifact_dir / "model" / "MLmodel").is_file():
            raise RuntimeError(f"Downloaded source run has no MLflow model at {artifact_dir / 'model'}")

        run = target_client.create_run(
            experiment_id=_experiment_id(target_client),
            tags={
                "source.mlflow_tracking_uri": source_uri,
                "source.run_id": source_run_id,
                "source.registered_model": name,
                "source.model_version": str(source_version.version),
                "migration.kind": "artifact-copy",
            },
        )
        target_run_id = run.info.run_id
        target_client.log_artifacts(target_run_id, str(artifact_dir))

        _ensure_registered_model(target_client, name)
        destination_version = target_client.create_model_version(
            name=name,
            source=f"runs:/{target_run_id}/model",
            run_id=target_run_id,
        )

    deadline = time.monotonic() + REGISTRATION_TIMEOUT_SECONDS
    while destination_version.status not in {"READY", "FAILED_REGISTRATION"}:
        if time.monotonic() >= deadline:
            raise TimeoutError(f"Timed out registering {name} in destination MLflow.")
        time.sleep(2)
        destination_version = target_client.get_model_version(name, destination_version.version)

    if destination_version.status != "READY":
        raise RuntimeError(
            f"Destination registration failed for {name} v{destination_version.version}: "
            f"{destination_version.status_message}"
        )

    target_client.set_registered_model_alias(
        name=name,
        alias=CHAMPION_ALIAS,
        version=str(destination_version.version),
    )
    print(
        f"Copied {name}: source v{source_version.version} -> destination "
        f"v{destination_version.version}; @{CHAMPION_ALIAS} assigned."
    )


def main() -> None:
    source_uri = os.environ.get("SOURCE_MLFLOW_TRACKING_URI")
    target_uri = os.environ.get("TARGET_MLFLOW_TRACKING_URI")
    if not source_uri or not target_uri:
        raise SystemExit(
            "Set SOURCE_MLFLOW_TRACKING_URI and TARGET_MLFLOW_TRACKING_URI before running."
        )
    if source_uri.rstrip("/") == target_uri.rstrip("/"):
        raise SystemExit("Source and destination MLflow URIs must be different.")

    mlflow.set_tracking_uri(source_uri)
    source_client = MlflowClient(tracking_uri=source_uri)
    target_client = MlflowClient(tracking_uri=target_uri)
    for name in MODEL_NAMES:
        source_client.get_model_version_by_alias(name, CHAMPION_ALIAS)
        try:
            target_client.get_model_version_by_alias(name, CHAMPION_ALIAS)
        except MlflowException as exc:
            if "RESOURCE_DOES_NOT_EXIST" not in str(exc):
                raise
        else:
            raise SystemExit(
                f"Destination already has {name}@{CHAMPION_ALIAS}; no models were copied."
            )

    for name in MODEL_NAMES:
        _copy_model(source_uri, target_uri, name)


if __name__ == "__main__":
    main()
