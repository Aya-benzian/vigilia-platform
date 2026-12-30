# MLOps next steps after training candidate handoff

This note records the MLOps work remaining after candidate registration and the exact-version promotion handoff were wired in source.

## Current state

- Candidate promotion consumer: `scripts/mlops/promote_candidate.py`.
- Manual promotion workflow: `.github/workflows/model-promotion.yml`.
- Candidate producer: `ml/training/src/register_v2_candidates.py`. It registers versions with `vigilia.lifecycle=candidate`, writes `metadata/promotion_validation.json`, leaves `@champion` unchanged, and prints the exact model name, version, and family to copy into the promotion workflow.
- Candidate metadata contract: `docs/mlops-candidate-contract.md`.
- The workflow currently starts with `workflow_dispatch` and requires the exact `model_name`, `version`, and `family` inputs. It does not select the latest model version.
- The candidate registration script targets `http://localhost:5000`; Cloud Shell can forward that local port to GKE's internal `mlflow` Service to register candidates in the same registry consumed by promotion. The promotion workflow now uses a dedicated keyless GKE identity and temporary local port-forwards to the GKE `mlflow` and `ml-serving` Services.
- The chronological evaluation-v2 pickle pipelines exist in the local workspace but are ignored by Git. They must be made available to the environment that can port-forward to GKE MLflow before registering candidates; do not expect a clean GitHub checkout or Cloud Shell clone to contain those `.pkl` files.
- After dispatch, the workflow runs serving tests, validates candidate metadata and feature compatibility, deserializes the exact MLflow version, updates the `champion` alias, reloads serving, and sends a live prediction. On rollout failure it restores the previous alias and reloads it.
- Local MLflow champion aliases were manually updated to v4 from the Drive evaluation-v2 PKLs and local serving reloaded successfully. This was a serialization/feature/prediction smoke check, not a formal candidate validation. The previous v3 registry versions remain available locally.
- The local `purchase_champion_pipeline.pkl` and `transfer_champion_pipeline.pkl` files contain those v2 models and are modified tracked files. They have not been committed or pushed.
- The existing validation-only promotion policy was confirmed on 2026-12-30: require at least 0.85 validation threshold precision, use the selected calibrator by validation Brier with the documented transfer low-score-collapse guardrail, and require the best validation PR-AUC. Held-out test windows remain excluded from promotion decisions. The report’s per-window purchase test result does not change this gate.

## After the training owner confirms the handoff

1. **Configure GKE access and the serving key.** Run `bash scripts/gcp/configure-ml-promotion-wif.sh` and `bash scripts/gcp/configure-ml-serving-admin-key.sh` as a GCP IAM administrator. Apply `infrastructure/kubernetes/gha-ml-promotion-portforward.yaml` as a Kubernetes administrator. Add the key from Secret Manager to the `model-promotion` GitHub Environment without printing it. Deploy the chart so ML Serving receives `ADMIN_API_KEY`. Keep the workflow on `main` with environment protection enabled. The live dev chart also pins the cleaned internal service token at Secret Manager version 3.
2. **Keep the confirmed validation policy.** Promotion checks use validation data only: the 0.85 precision floor, calibration Brier selection with the transfer guardrail, and best validation PR-AUC. Do not use or recompute metrics on held-out test windows.
3. **Verify one candidate manually first.** The pipeline pickles are Git-ignored. Upload `/tmp/vigilia-v2-candidate-pipelines.tar.gz` to Cloud Shell, extract it into `ml/training/artifacts/` in a repository checkout, install the training Python requirements, then run `bash scripts/gcp/register-gke-v2-candidate.sh transfer`. The helper confirms the current GKE context, opens a temporary port-forward, and invokes the producer for only the selected family. Copy its exact `promotion_workflow_inputs` fields into the manual GitHub workflow. Confirm metadata checks, serving-environment deserialization, feature count/schema, reload response, live prediction version, and audit record. Candidate registration leaves `@champion` unchanged.
4. **Exercise rollback.** Cause a controlled smoke-check failure in a non-production target and confirm the old alias is restored and serving reloads that prior version.
5. **Automate dispatch only after the manual handoff passes.** If desired, have training dispatch the exact model name, version, and family. Keep the protected environment gate and never infer the version from “latest.”
6. **Enable unattended production promotion only after the above passes.** If human release approval is required, retain it as a protected environment gate while automating the checks and rollout after approval.

## Definition of done

- A training run registers a candidate without changing `champion` and emits all metadata required by the agreed contract.
- The training run passes the exact candidate identifiers to the MLOps workflow.
- The workflow rejects invalid schema or validation results before changing aliases.
- A passing candidate becomes `champion`, serving confirms the new model version on a live prediction, and the run has an auditable promotion record.
- A failed rollout restores and reloads the previous champion.
- No step reruns model training or consumes the held-out test windows for promotion decisions.

## GKE workflow boundary

The promotion workflow uses `kubectl port-forward` to connect to GKE's internal MLflow and ML Serving Services; it does not publish either service. Candidate registration can use the same registry from Cloud Shell by forwarding local port 5000 to the GKE `mlflow` Service. Keep the exact-version inputs and environment review gate. A serving image rebuild alone is not model promotion.
