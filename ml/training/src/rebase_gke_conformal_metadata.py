"""Create destination model versions with conformal metadata versioned for GKE.

The source and target MLflow registry is the GKE registry exposed through a
local kubectl port-forward. Models are copied without deserialization. Both
candidate versions become READY before either champion alias is advanced.
"""

from __future__ import annotations

import json
import os
import tempfile
import time
from pathlib import Path

from mlflow import MlflowClient


MODEL_NAMES = ("purchase-fraud-model", "transfer-fraud-model")
CHAMPION_ALIAS = "champion"
EXPERIMENT_NAME = "vigilia-conformal-version-rebase"
TIMEOUT_SECONDS = 300


def _experiment_id(client: MlflowClient) -> str:
    for experiment in client.search_experiments():
        if experiment.name == EXPERIMENT_NAME:
            return experiment.experiment_id
    return client.create_experiment(EXPERIMENT_NAME)


def _download_run_artifacts(client: MlflowClient, run_id: str, destination: Path) -> None:
    for artifact in client.list_artifacts(run_id):
        client.download_artifacts(run_id, artifact.path, dst_path=str(destination))


def _next_version(client: MlflowClient, name: str) -> int:
    versions = client.search_model_versions(f"name='{name}'")
    return max((int(version.version) for version in versions), default=0) + 1


def _prepare_candidate(client: MlflowClient, name: str) -> tuple[str, str, str]:
    current = client.get_model_version_by_alias(name, CHAMPION_ALIAS)
    if not current.run_id:
        raise RuntimeError(f"Current champion {name} has no MLflow run ID.")

    current_alias = client.get_model_version_by_alias(name, CHAMPION_ALIAS)
    next_version = _next_version(client, name)
    source_config_version = None

    with tempfile.TemporaryDirectory(prefix="vigilia-conformal-rebase-") as temp_dir:
        artifact_root = Path(temp_dir)
        _download_run_artifacts(client, current.run_id, artifact_root)

        model_file = artifact_root / "model" / "MLmodel"
        config_file = artifact_root / "metadata" / "conformal_config.json"
        if not model_file.is_file():
            raise RuntimeError(f"Champion run for {name} has no model/MLmodel artifact.")
        if not config_file.is_file():
            raise RuntimeError(f"Champion run for {name} has no metadata/conformal_config.json.")

        config = json.loads(config_file.read_text(encoding="utf-8"))
        if config.get("model_name") != name:
            raise RuntimeError(
                f"Conformal config model_name {config.get('model_name')!r} does not match {name!r}."
            )
        source_config_version = str(config.get("model_version", ""))
        config["model_version"] = str(next_version)
        config_file.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")

        run = client.create_run(
            experiment_id=_experiment_id(client),
            tags={
                "migration.kind": "conformal-version-rebase",
                "source.registered_model": name,
                "source.model_version": str(current.version),
                "source.run_id": current.run_id,
                "source.conformal_model_version": source_config_version,
            },
        )
        run_id = run.info.run_id
        client.log_artifacts(run_id, str(artifact_root))
        registered = client.create_model_version(
            name=name,
            source=f"runs:/{run_id}/model",
            run_id=run_id,
            tags={"migration.kind": "conformal-version-rebase"},
        )

    deadline = time.monotonic() + TIMEOUT_SECONDS
    while registered.status not in {"READY", "FAILED_REGISTRATION"}:
        if time.monotonic() >= deadline:
            raise TimeoutError(f"Timed out registering {name} GKE v{next_version}.")
        time.sleep(2)
        registered = client.get_model_version(name, registered.version)

    if registered.status != "READY":
        raise RuntimeError(
            f"Registration failed for {name} v{registered.version}: {registered.status_message}"
        )
    if str(registered.version) != str(next_version):
        raise RuntimeError(
            f"Expected {name} v{next_version}, MLflow created v{registered.version}; "
            "champion alias was not advanced."
        )

    return name, str(registered.version), str(current_alias.version)


def main() -> None:
    tracking_uri = os.environ.get("TARGET_MLFLOW_TRACKING_URI")
    if not tracking_uri:
        raise SystemExit("Set TARGET_MLFLOW_TRACKING_URI to the GKE MLflow port-forward URI.")
    client = MlflowClient(tracking_uri=tracking_uri)

    candidates = [_prepare_candidate(client, name) for name in MODEL_NAMES]
    for name, next_version, expected_current in candidates:
        current = client.get_model_version_by_alias(name, CHAMPION_ALIAS)
        if str(current.version) != expected_current:
            raise RuntimeError(
                f"{name}@{CHAMPION_ALIAS} moved from v{expected_current} to v{current.version}; "
                "no aliases were changed."
            )

    for name, next_version, _ in candidates:
        client.set_registered_model_alias(name, CHAMPION_ALIAS, next_version)
        print(f"Rebased {name} conformal metadata and moved @{CHAMPION_ALIAS} to GKE v{next_version}.")


if __name__ == "__main__":
    main()
