# MLflow Candidate Handoff Contract

The ML training owner produces and registers candidates. The MLOps promotion job consumes one exact model version. Candidate registration must not move the `champion` alias.

## Required model version metadata

- Registered model name and explicit version; supported families are `purchase-fraud-model` / `purchase` and `transfer-fraud-model` / `transfer`.
- Version tag `vigilia.lifecycle=candidate`.
- The version's source run must contain `metadata/promotion_validation.json`.
- The validation document must include `result: "passed"`, `training_run_id`, `family`, `feature_spec_version`, `feature_count`, `feature_names`, and `validation_metrics` with `threshold_precision`, `selected_calibration_brier`, `alternate_calibration_brier`, `selected_model_val_pr_auc`, and `best_candidate_val_pr_auc`.

`feature_spec_version`, feature count, and ordered feature names must match `ml/training/artifacts/feature_spec.json`. The MLOps consumer enforces the existing 0.85 validation-precision floor, requires the selected calibrator to have the lower validation Brier score, and requires the selected classifier to have the best validation PR-AUC. The training owner computes these metrics on the existing validation split. The promotion consumer does not load or recompute the held-out test split. An initial champion alias must exist before automated promotion so rollback has a known target.

## Promotion handoff

The GitHub Actions workflow is manually dispatchable with `model_name`, `version`, and `family`. Training automation can call the same workflow with those exact values after candidate registration. It must never infer a candidate from the latest registry version.

Promotion loads the exact candidate using the serving dependency environment, assigns `champion`, calls the authenticated serving reload endpoint, and runs a prediction smoke check. A reload or prediction failure restores the prior alias and reloads it. The workflow stores an audit artifact on the MLflow run and as a GitHub Actions artifact.

The `model-promotion` workflow reaches GKE's internal MLflow and ML Serving Services through short-lived `kubectl port-forward` processes. It uses a dedicated keyless service account, `gha-ml-promotion`, authenticated by the existing main-only GitHub Workload Identity provider. Apply `infrastructure/kubernetes/gha-ml-promotion-portforward.yaml` to grant namespace-scoped Service reads and pod port-forward access. Kubernetes cannot constrain the port-forward permission to selected pod names, so only the protected workflow on `main` should use this identity. Run `bash scripts/gcp/configure-ml-promotion-wif.sh` as a GCP IAM administrator to create the service account, grant GKE cluster-viewer access, and bind the repository identity.

Run `bash scripts/gcp/configure-ml-serving-admin-key.sh` as a GCP administrator to create a dedicated random ML Serving admin key in Secret Manager and grant the `secret-sync` Kubernetes service account access. The Helm chart syncs it into ML Serving as `ADMIN_API_KEY`.

Required GitHub Environment configuration (`model-promotion`): secret `ML_SERVING_ADMIN_API_KEY`, loaded from `vigilia-ml-serving-admin-api-key` without printing it:

```bash
gcloud secrets versions access 1 \
  --secret vigilia-ml-serving-admin-api-key \
  --project project-330e1609-f1f5-47a4-af8 \
  | gh secret set ML_SERVING_ADMIN_API_KEY --env model-promotion
```

The workflow sets the tracking and serving URLs to its local forwarded ports; do not configure public MLflow or ML Serving endpoints. Add required reviewers to the environment if release approval is part of policy.
