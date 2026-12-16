# MLOps next steps after training candidate handoff

This note records the MLOps work to resume after the ML training owner confirms how training registers a candidate and passes its exact MLflow version to MLOps.

## Current state

- Candidate promotion consumer: `scripts/mlops/promote_candidate.py`.
- Manual promotion workflow: `.github/workflows/model-promotion.yml`.
- Candidate metadata contract: `docs/mlops-candidate-contract.md`.
- The workflow currently starts with `workflow_dispatch` and requires the exact `model_name`, `version`, and `family` inputs. It does not select the latest model version.
- After dispatch, the workflow runs serving tests, validates candidate metadata and feature compatibility, deserializes the exact MLflow version, updates the `champion` alias, reloads serving, and sends a live prediction. On rollout failure it restores the previous alias and reloads it.
- Local MLflow champion aliases were manually updated to v4 from the Drive evaluation-v2 PKLs and local serving reloaded successfully. This was a serialization/feature/prediction smoke check, not a formal candidate validation. The previous v3 registry versions remain available locally.
- The local `purchase_champion_pipeline.pkl` and `transfer_champion_pipeline.pkl` files contain those v2 models and are modified tracked files. They have not been committed or pushed.
- The v2 chronological evaluation report says the purchase 85% precision target is not met consistently across held-out test windows; the latest window precision is 0.825. Confirm the promotion policy with the training owner before enabling unattended production promotion.

## After the training owner confirms the handoff

1. **Agree on the producer contract.** Confirm the registered model names, serving family names, exact version and source run ID, candidate lifecycle tag, validation artifact path, and feature schema metadata. The current proposed contract is in `docs/mlops-candidate-contract.md`.
2. **Confirm validation policy.** Keep promotion checks on the existing validation roles. Do not use or recompute metrics on the held-out test windows. Confirm whether the current 0.85 precision floor and calibration/model-selection checks apply to the new chronological evaluation v2 outputs.
3. **Verify one candidate manually first.** Use its exact MLflow model name/version/family in the existing manual workflow. Confirm metadata checks, serving-environment deserialization, feature count/schema, reload response, live prediction version, and audit record.
4. **Connect the training handoff to workflow dispatch.** Once the manual run passes, have the training job call the promotion workflow with the exact model name, version, and family. A `repository_dispatch` event or GitHub Actions workflow dispatch can carry these fields. Keep the manual trigger as a recovery path. Never infer the version from “latest.”
5. **Configure release protections and secrets.** In the `model-promotion` GitHub Environment configure `MLFLOW_TRACKING_URI`, optional `MLFLOW_TRACKING_USERNAME` and `MLFLOW_TRACKING_PASSWORD`, `ML_SERVING_URL`, and `ML_SERVING_ADMIN_API_KEY`. Add required reviewers if policy requires production approval.
6. **Exercise rollback.** Cause a controlled smoke-check failure in a non-production/local target and confirm the old alias is restored and serving reloads that prior version.
7. **Enable unattended production promotion only after the above passes.** If human release approval is required, retain it as a protected environment gate while automating the checks and rollout after approval.

## Definition of done

- A training run registers a candidate without changing `champion` and emits all metadata required by the agreed contract.
- The training run passes the exact candidate identifiers to the MLOps workflow.
- The workflow rejects invalid schema or validation results before changing aliases.
- A passing candidate becomes `champion`, serving confirms the new model version on a live prediction, and the run has an auditable promotion record.
- A failed rollout restores and reloads the previous champion.
- No step reruns model training or consumes the held-out test windows for promotion decisions.

## GKE work later

Keep the candidate checks and registry promotion independent of GKE. When GKE is configured, set `ML_SERVING_URL` to the protected in-cluster/reachable serving endpoint and ensure the serving workload can reach the MLflow registry/artifact store using protected credentials. Add a workload rollout only if the existing authenticated reload mechanism is not suitable for the deployed topology. A serving image rebuild alone is not model promotion.
