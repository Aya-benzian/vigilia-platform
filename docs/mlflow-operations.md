# MLflow Model Metadata, Promotion, and Rollback

## Metadata on new model versions

`infrastructure/docker/mlflow/register_champions.py` logs the family feature spec,
model card, and conformal configuration under the run's `metadata/` artifact path.
Registration is blocked until `MLFLOW_METADATA_APPROVED=true`; the default is
false because the checked-in Transfer card has no provenance tying it to the
current registry version. It registers a new version without moving the
`champion` alias by default.

Promotion requires both `MLFLOW_PROMOTE_CHAMPIONS=true` and
`MLFLOW_PROMOTION_APPROVED=true`. Set the approval flag only after the model owner
has reviewed the feature signature, validation report, model card, conformal
configuration, and Serving smoke test. Do not use this script to promote an
unqualified Transfer candidate. Leave both approval flags false during routine
stack startup.

The current **local Compose** Transfer champion is MLflow version 6. Its registered run already has
`metadata/conformal_config.json`, `metadata/feature_spec.json`, and
`metadata/promotion_validation.json`; the feature spec was attached after an
exact match against the model's 22-feature `transfer-v2` signature. The checked-in
`transfer_model_card.json` identifies training artifact version 3 and has no
matching source commit, so it must not be copied onto version 6 until M2 confirms
that it describes the active model. The alias and registered model version remain
unchanged.

The GKE development registry is separate. Cloud Shell inspection on 2026-12-28
reported `purchase-fraud-model@champion` at version 1 and
`transfer-fraud-model@champion` at version 2. Do not copy the local version 6
record onto the GKE registry or assume the two MLflow backends share versions.

## Backup before promotion

Use one UTC timestamp for both snapshots so the backend database and artifact
volume can be restored as a pair:

```bash
backup_dir="${VIGILIA_BACKUP_DIR:?Set VIGILIA_BACKUP_DIR to a directory outside the repository}/mlflow-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup_dir"
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d mlflow' > "$backup_dir/mlflow-db.sql"
docker run --rm \
  -v vigilia_mlflow_artifacts:/source:ro \
  -v "$backup_dir:/backup" \
  alpine:3.20 tar -czf /backup/mlflow-artifacts.tar.gz -C /source .
```

Keep the snapshots outside the repository and record the current alias target
alongside them. Do not delete or recreate the named volumes during ordinary
rollback.

## Alias rollback

If a promoted model fails validation, move the alias back to the previously
recorded MLflow version. For the current local registry, the previous champion
recorded in the version 6 promotion audit is version 4:

```bash
docker compose exec -T mlflow python -c 'from mlflow import MlflowClient; MlflowClient().set_registered_model_alias(name="transfer-fraud-model", alias="champion", version="4")'
```

Verify the alias and run the Serving readiness and prediction smoke checks after
rollback. Restore the database and artifact snapshot together only if the MLflow
backend or stored artifacts were damaged; an alias rollback alone does not need a
database restore.
