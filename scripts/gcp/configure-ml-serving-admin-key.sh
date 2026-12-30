#!/usr/bin/env bash
set -euo pipefail

project_id="project-330e1609-f1f5-47a4-af8"
secret_id="vigilia-ml-serving-admin-api-key"
secret_sync_member="serviceAccount:${project_id}.svc.id.goog[vigilia/secret-sync]"

if ! gcloud secrets describe "$secret_id" --project "$project_id" >/dev/null 2>&1; then
  openssl rand -hex 32 | tr -d '\n' | gcloud secrets create "$secret_id" \
    --project "$project_id" \
    --replication-policy automatic \
    --data-file=-
fi

gcloud secrets add-iam-policy-binding "$secret_id" \
  --project "$project_id" \
  --member "$secret_sync_member" \
  --role roles/secretmanager.secretAccessor

printf 'Secret %s is ready; value was not printed.\n' "$secret_id"
