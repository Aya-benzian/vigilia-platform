# M5 DevSecOps & MLOps — GKE Delivery Todo

**Owner:** Member 5 — DevSecOps & MLOps  
**Goal:** Deploy Vigilia to Google Kubernetes Engine (GKE), then verify deployment, security, observability, scaling, resilience, and model lifecycle behavior.  
**Working method:** Complete one phase at a time. Update this checklist and record evidence before starting the next phase.

## Current baseline

- [x] Docker Compose platform and local MLflow foundation exist.
- [x] GitHub Actions tests, image builds, GHCR publishing, and manual model promotion workflow exist.
- [x] Kubernetes manifests, Helm chart, environment values, ingress, and TLS scaffolding exist.
- [ ] Automated Helm deployment to GKE exists.
- [ ] Runtime observability, autoscaling, load/chaos verification, and drift monitoring are complete.

## Phase 0 — Lock the cloud setup

- [x] Record the GCP project ID and select a target region: `project-330e1609-f1f5-47a4-af8`, `europe-west1` (Belgium).
- [x] Choose GKE Autopilot or Standard: Autopilot for lower cluster maintenance.
- [x] Create a `$50/month` budget alert with actual-spend thresholds at 50%, 80%, and 100%.
- [x] Confirm the budget scope is appropriate: the billing account currently has only the Vigilia project linked, so the account-wide budget currently covers Vigilia. It will also cover any future projects linked to this billing account.
- [x] Agree when to delete or scale down the demo cluster: delete it after the demo is complete, after backing up any required data/artifacts.
- [x] Confirm the GKE API is enabled. The GKE Overview page opens for the selected project. Artifact Registry API is only needed if images move from the current GHCR registry.
- [x] Agree on cluster, namespace, and image naming conventions: cluster `vigilia-m5-dev`, namespace `vigilia`, images in GHCR.

**Observed project:** Display name `Vigilia M5 GKE Dev`; project ID `project-330e1609-f1f5-47a4-af8`.

**Complete when:** The project, region, cluster mode, budget alert, APIs, and naming conventions are recorded.

## Phase 1 — Make deployment inputs reliable

- [x] Set Trivy filesystem and IaC scan steps to fail on CRITICAL/HIGH findings with fixes available.
- [x] Make GHCR publishing depend on successful image scan results.
- [x] Configure Helm deployments to require the CI-published immutable `sha-<7-char-commit>` image tag instead of `latest`.
- [x] Confirm all 11 app image packages required by the Helm chart are present under the Aya-benzian account.
- [x] Confirm all 11 packages have `sha-<7-char-commit>` versions and are public; GKE can pull them without a GHCR pull secret.

**GHCR sample checked:** `vigilia-api-gateway` is public and has the `sha-1604a90` tag. Confirm visibility and SHA tags for the other packages before deciding that no pull secret is needed.
- [x] Require the CI and Security Scan status checks in active GitHub rulesets for `main` and `develop`.

**Complete when:** A known set of images passes CI security scans and is traceable to a commit.

## Phase 2 — Prepare secure GKE access

- [x] Create cluster `vigilia-m5-dev` in `europe-west1`; the first attempt was Standard and has since been replaced.
- [x] Confirm actual mode of the first cluster: **Standard** with Autopilot compute class compatibility enabled, not a pure Autopilot cluster.
- [x] Decision: replace the empty regional Standard cluster with a pure Autopilot cluster before deploying workloads.
- [x] Delete the empty Standard cluster and recreate `vigilia-m5-dev` with `gcloud container clusters create-auto`.
- [x] Verify the replacement reports `autopilot.enabled: true` (`gcloud describe` returned `True`).
- [x] Enable the DNS-based control-plane endpoint and disable IPv4 endpoint access after creation; the initial `create-auto` command left IPv4 enabled.
- [x] Create the `vigilia` namespace after the cluster mode is confirmed (`kubectl get namespace vigilia` returned `Active`).
- [x] Create a dedicated GitHub Actions Workload Identity Federation pool and OIDC provider, restricted to GitHub repo ID `1404645262` on `refs/heads/main`.
- [x] Create service account `gha-gke-deployer` without a key.
- [x] Allow the repository's federated identity to impersonate `gha-gke-deployer` using `roles/iam.workloadIdentityUser`.
- [x] Grant `gha-gke-deployer` read-only GKE cluster access using `roles/container.clusterViewer`.
- [x] Grant the deployer Helm's required permissions only in namespace `vigilia` with the `gha-helm-deployer` Role and RoleBinding.
- [x] Configure GitHub Actions access using Workload Identity Federation with limited permissions.
- [x] Enable GKE Secret Manager synchronization on `vigilia-m5-dev`.
- [x] Enable the Secret Manager API for the GKE project.
- [x] Create the `secret-sync` Kubernetes service account in namespace `vigilia`.
- [x] Create the four dev Secret Manager entries with generated version `1` values: database password, JWT secret, MLflow DB password, and internal-service token.
- [x] Decide to supply database, JWT, internal-service, and MLflow credentials through Secret Manager synchronization.
- [x] Grant `secret-sync` access to only the four corresponding Secret Manager entries.
- [x] Add Helm templates for the SecretProviderClass and SecretSync; disable Helm's inline Kubernetes Secret when Secret Manager sync is enabled.
- [x] Add a manual GitHub Actions WIF/RBAC check that does not deploy workloads.
- [x] Run the WIF/RBAC check successfully from `develop` and confirm it is denied access outside namespace `vigilia`.
- [x] Add least-privilege Kubernetes service accounts and required role bindings (workload accounts have no API permissions and do not mount tokens; no app RoleBindings are needed).
- [x] Add pod security contexts and network policies where compatible with the workloads.

**Complete when:** GitHub Actions has scoped cluster access and application secrets have a documented delivery path.

**Current cluster:** Cloud Shell reports the replacement `vigilia-m5-dev` was created successfully and is `RUNNING` in `europe-west1`, with 0 nodes and no app workloads. `autopilot.enabled` returned `True`. DNS-based control-plane access is enabled and IPv4 endpoint access is disabled. `kubectl` credentials were refreshed with the DNS endpoint, and namespace `vigilia` is `Active`.

**Replacement status:** The old empty Standard cluster was deleted, and the replacement Autopilot cluster creation completed successfully. Autopilot mode and DNS-only endpoint configuration are verified.

**GitHub federation:** Pool `github-actions` has providers `vigilia-main` and `vigilia-develop`, each restricted to repo ID `1404645262` on its matching branch. The dedicated `gha-gke-deployer` service account can be impersonated by the mapped repository identity and has the read-only `roles/container.clusterViewer` project role. The `gha-helm-deployer` Kubernetes Role and RoleBinding were created in namespace `vigilia`. The manual `.github/workflows/gke-wif-check.yml` succeeded from `develop` in run `51117208701`: deployment reads and creates are allowed in `vigilia`, while create is denied in `default`.

**Workload isolation:** The Helm chart creates a separate tokenless ServiceAccount for each workload. These applications do not call the Kubernetes API, so they receive no Roles or RoleBindings. NetworkPolicies deny cross-namespace ingress, allow same-namespace service traffic, and allow GKE's external Application Load Balancer/GFE and health-check source ranges only to the frontend and API gateway ports. Egress remains open until application and MLflow flows are mapped.

**Secret delivery:** GKE Secret Manager synchronization is enabled on the Autopilot cluster. Four development secrets were created in Secret Manager and `secret-sync` has per-secret `roles/secretmanager.secretAccessor` bindings. The SecretProviderClass and SecretSync resources were applied, and `kubectl get secret vigilia-secrets -n vigilia` showed an `Opaque` Secret with four data entries. Helm's development values target namespace `vigilia`, and the chart templates sync those entries; the native Helm Secret is omitted when sync is enabled. Do not store secret values in Helm values or Git.

## Phase 3 — Deploy the platform foundation

- [x] Decide where PostgreSQL data, MLflow metadata, and model artifacts will persist: the dev cluster uses GKE persistent disks (`standard-rwo`), with PostgreSQL holding the platform and separate MLflow databases and MLflow artifacts on their own PVC. Treat this as dev/demo persistence; a production environment should use managed PostgreSQL and Cloud Storage.
- [ ] Add and deploy the MLflow tracking server and its persistent artifact storage. The Helm chart now defines both; cluster rollout and readiness still need verification.
- [ ] Verify PostgreSQL persists data across a pod restart.
- [x] Define a manual off-cluster database and artifact backup/restore approach.
- [ ] Configure the GKE-managed external Ingress for dev. Until a public DNS name is available, use `vigilia.local` with a local hosts-file mapping and a self-signed TLS Secret for development checks only. No separate ingress controller is needed.
- [ ] Choose or acquire a public domain for the demo, reserve a stable external IP for the GKE Ingress, and create a public DNS record pointing to that IP.
- [ ] Configure a trusted TLS certificate for the public hostname and verify the app opens from a device outside the cluster without a hosts-file entry.
- [ ] Deploy the platform with Helm using the selected environment values.
- [ ] Verify Kubernetes readiness and liveness probes for all enabled workloads.
- [ ] Verify ML serving can reach MLflow and load the champion model.

**Complete when:** The platform has a public DNS link with trusted HTTPS, workloads are healthy, and ML serving loads its champion model. `vigilia.local` is only for local development checks.

**Dev storage and backup procedure:** PostgreSQL runs as the single-replica StatefulSet `postgres` and owns a 20 GiB `standard-rwo` claim. MLflow metadata uses a separate `mlflow` database in that PostgreSQL instance; model files use a separate 10 GiB `standard-rwo` PVC. Before deleting the demo cluster, save each database and copy the artifact directory off-cluster:

```bash
kubectl exec -n vigilia postgres-0 -- pg_dump -Fc -U vigilia -d vigilia > vigilia-db.dump
kubectl exec -n vigilia postgres-0 -- pg_dump -Fc -U mlflow -d mlflow > mlflow-db.dump
kubectl get pods -n vigilia -l app=mlflow
kubectl cp -n vigilia <mlflow-pod-name>:/mlflow/artifacts ./vigilia-mlflow-artifacts
```

Keep all three outputs outside the cluster. To restore into a fresh cluster, initialize the chart first, stop application writes, restore the databases with `kubectl exec -i -n vigilia postgres-0 -- pg_restore --clean --if-exists --no-owner -U vigilia -d vigilia < vigilia-db.dump` and `kubectl exec -i -n vigilia postgres-0 -- pg_restore --clean --if-exists --no-owner -U mlflow -d mlflow < mlflow-db.dump`, then copy the artifact directory into the MLflow pod. This is a manual demo-cluster procedure, not a production backup service.

## Phase 4 — Automate deployment and rollback

- [ ] Add a GitHub Actions workflow that deploys the Helm chart to GKE.
- [ ] Agree whether deployment runs automatically after merge or through a manual release gate.
- [ ] Add rollout health checks and rollback behavior for failed deployments.
- [ ] Include the image tag and Helm revision in the workflow summary.
- [ ] Exercise a controlled failed rollout and verify recovery to the previous release.

**Complete when:** A workflow deploys a specific image revision and successfully rolls back a controlled failure.

## Phase 5 — Finish runtime observability

- [ ] Configure Kubernetes metrics collection, including `kube-state-metrics` where needed.
- [ ] Create Grafana dashboards for application traffic, cluster health, and ML serving.
- [ ] Configure Alertmanager with an approved notification destination.
- [ ] Exercise service-down, latency, error-rate, and pod-restart alerts.
- [ ] Verify ML serving metrics are scraped in the deployed environment.

**Complete when:** Operators can see application, cluster, and ML health and receive a verified alert.

## Phase 6 — Verify autoscaling and recovery

- [ ] Add HPA resources for suitable stateless services.
- [ ] Create k6 traffic scenarios and record the expected service-level behavior.
- [ ] Verify HPA scale-up and scale-down behavior under load.
- [ ] Terminate a pod under traffic and record recovery behavior.
- [ ] Take ML serving offline and verify the backend fallback behavior and alert.
- [ ] Capture test output and dashboard evidence for the M5 demo.

**Complete when:** Scaling and recovery behavior are repeatable and documented with evidence.

## Phase 7 — Complete the MLOps lifecycle

- [ ] Reconcile documented champion versions with the actual MLflow registry.
- [ ] Confirm the candidate validation policy with the model owner.
- [ ] Configure the `model-promotion` environment variables, secrets, and any required reviewers.
- [ ] Connect training candidate registration to the exact-version promotion workflow.
- [ ] Test candidate promotion, live serving confirmation, and failed-promotion rollback in a non-production target.
- [ ] Add a data or concept drift check and decide its alert/review response.

**Complete when:** A validated candidate can be promoted and verified, failed rollout restores the prior champion, and drift has an operational response.

## Phase 8 — Close out and maintain the M5 runbook

- [ ] Update the M5 roadmap to match implemented and verified work.
- [ ] Record deployment, rollback, incident, and backup/restore procedures.
- [ ] Record remaining risks, owners, and follow-up work.
- [ ] Remove unused demo resources and confirm the GCP project is within the agreed budget.

**Complete when:** The M5 status and operational runbook match the deployed system and its verified behavior.

## Working log

| Date | Phase / task | Result or evidence | Follow-up |
| --- | --- | --- | --- |
| 2026-12-22 | Phase 2 / Autopilot cluster and namespace | `autopilot.enabled=True`; DNS endpoint enabled, IPv4 endpoint disabled; `kubectl get namespace vigilia` returned `Active`. | Plan GitHub Actions Workload Identity Federation and least-privilege permissions. |
| 2026-12-22 | Phase 2 / WIF and namespace RBAC | Created `github-actions` pool and `vigilia-main` provider restricted to repo ID `1404645262` on `main`; bound `gha-gke-deployer` with `roles/iam.workloadIdentityUser` and `roles/container.clusterViewer`; created namespace `vigilia` Role and RoleBinding `gha-helm-deployer`. | Configure secret delivery; wire and verify WIF in GitHub Actions later. |
| 2026-12-22 | Phase 2 / Secret Manager sync | Enabled GKE Secret Manager synchronization on `vigilia-m5-dev`, enabled `secretmanager.googleapis.com`, created KSA `secret-sync` in namespace `vigilia`, and created four dev secrets with version `1`. | Add per-secret IAM bindings and SecretProviderClass/SecretSync resources before deployment. |
| 2026-12-22 | Phase 2 / Secret Manager sync config | Granted `secret-sync` per-secret access to all four development secrets. Applied the SecretProviderClass and SecretSync; `vigilia-secrets` exists with four data entries. Added Helm templates and corrected dev namespace to `vigilia`. | Wire and verify GitHub Actions federation for the integration branch before deploying platform workloads. |
| 2026-12-22 | Phase 2 / WIF branches | Created `vigilia-develop`, restricted to repo ID `1404645262` and `refs/heads/develop`; kept existing `vigilia-main` restricted to `main`. Added a workflow that checks WIF and namespace RBAC without deploying. | Run the workflow from `develop` after it is present on that branch. |
| 2026-12-22 | Phase 2 / WIF permissions verified | Workflow run `51117208701` authenticated through WIF; `get` and `create` deployments in `vigilia` returned `yes`; `create` in `default` returned `no` with GKE's explanatory permission message. | Phase 2 manifests are complete. |
| 2026-12-22 | Phase 3 / persistence and MLflow chart | Chose GKE `standard-rwo` PVCs for dev PostgreSQL (20 GiB) and MLflow artifacts (10 GiB). Added a PostgreSQL StatefulSet, one-time MLflow DB bootstrap, internal MLflow service/deployment, and `MLFLOW_TRACKING_URI` wiring for model serving. | Deploy and verify; capture off-cluster backups before deleting the demo cluster. Production should move the database and artifacts to managed services. |
| 2026-12-22 | Phase 3 / GKE-managed ingress | Switched the chart from the retired community `ingress-nginx` controller to the GKE-managed external Ingress. Added GKE NEG annotations and narrow load-balancer source CIDRs to the frontend/API network policy. | Deploy after CI passes; verify load-balancer health and TLS using `vigilia.local`. |
| 2026-12-22 | Phase 3 / public URL requirement | Made the public URL requirement explicit: the local `vigilia.local` hostname is only for dev checks; public access needs a stable external IP, public DNS name, and trusted TLS certificate. | Choose/acquire the domain before completing the public-access portion of Phase 3. |
|  |  |  |  |

