#!/usr/bin/env bash
set -euo pipefail

project_id="project-330e1609-f1f5-47a4-af8"
project_number="155230734520"
repository_id="1404645262"
service_account_id="gha-ml-promotion"
service_account_email="${service_account_id}@${project_id}.iam.gserviceaccount.com"
pool="github-actions"

if ! gcloud iam service-accounts describe "$service_account_email" \
  --project "$project_id" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$service_account_id" \
    --project "$project_id" \
    --display-name "GitHub Actions ML promotion"
fi

gcloud projects add-iam-policy-binding "$project_id" \
  --member "serviceAccount:${service_account_email}" \
  --role roles/container.clusterViewer \
  --condition=None

gcloud iam service-accounts add-iam-policy-binding "$service_account_email" \
  --project "$project_id" \
  --member "principalSet://iam.googleapis.com/projects/${project_number}/locations/global/workloadIdentityPools/${pool}/attribute.repository/${repository_id}" \
  --role roles/iam.workloadIdentityUser

printf 'Configured keyless GKE auth for %s using the existing main-only GitHub provider.\n' \
  "$service_account_email"
