# M5 DevSecOps & MLOps — GKE Delivery Todo

**Owner:** Member 5 — DevSecOps & MLOps  
**Goal:** Deploy Vigilia to Google Kubernetes Engine (GKE), then verify deployment, security, observability, scaling, resilience, and model lifecycle behavior.  
**Working method:** Complete one phase at a time. Update this checklist and record evidence before starting the next phase.

## Current baseline

- [x] Docker Compose platform and local MLflow foundation exist.
- [x] GitHub Actions tests, image builds, GHCR publishing, and manual model promotion workflow exist.
- [x] Kubernetes manifests, Helm chart, environment values, ingress, and TLS scaffolding exist.
- [x] Add a manual Helm deployment workflow for GKE; merge and run evidence are tracked in Phase 4.
- [x] Runtime observability and alerting are complete. HPA scale-up and high-volume load tests are deferred under the demo cost cap; drift monitoring is deferred until production feature telemetry is available.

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
- [x] Add and deploy the MLflow tracking server and its persistent artifact storage. MLflow is `1/1 Running`; its Service has an endpoint and the artifact PVC is mounted. Persistence of artifacts/database across restarts remains a separate follow-up.
- [x] Verify PostgreSQL persists data across a pod restart. After deleting only `postgres-0`, it returned Ready; MLflow's `purchase-fraud-model@champion` and `transfer-fraud-model@champion` aliases still resolved to v2 after restart. The checked customer/transaction tables were empty (`0|0`), so registry entries provide the non-empty persistence evidence.
- [x] Define a manual off-cluster database and artifact backup/restore approach.
- [x] Configure the GKE-managed external Ingress and reserve a stable global external IP. The live Ingress is `vigilia-ingress` at `8.233.204.138`.
- [x] Provide a temporary public hostname without buying a domain: `vigilia.8.233.204.138.nip.io` resolves to the reserved IP. No custom domain is currently owned.
- [x] Provision a GKE-managed TLS certificate for the temporary hostname; `vigilia-demo-cert` reported `Active`.
- [x] Install the platform with Helm using the selected dev values. The release is `vigilia`, with image tag `sha-9077525`.
- [x] Verify Kubernetes readiness and liveness probes for all enabled workloads. Latest Cloud Shell snapshot showed every pod `1/1 Running`; the new ML-serving pod had 0 restarts, and its readiness/liveness checks returned `200`.
- [x] Verify ML serving can reach MLflow and load the champion model. Both GKE aliases resolve to v1; serving logs show both artifact downloads and readiness `200`. Follow up on recent OOM restarts and conformal metadata mismatch before calling the ML stack stable.
- [x] Verify the HTTPS application URL from outside the cluster: `https://vigilia.8.233.204.138.nip.io` returned HTTP `200` and TLS verification `0` on 2026-12-23.

**Complete when:** The platform has a public DNS link with trusted HTTPS, workloads are healthy, and ML serving loads its champion model. `vigilia.local` is only for local development checks.

**Phase 3 status:** Complete as of 2026-12-23. All enabled pods were `1/1 Running` with 0 restarts; GKE champion aliases resolved to v2 after the Postgres pod restart; ML-serving had loaded both models; and the public HTTPS endpoint returned `200` with TLS verification `0`.

**Dev storage and backup procedure:** PostgreSQL runs as the single-replica StatefulSet `postgres` and owns a 20 GiB `standard-rwo` claim. MLflow metadata uses a separate `mlflow` database in that PostgreSQL instance; model files use a separate 10 GiB `standard-rwo` PVC. Before deleting the demo cluster, save each database and copy the artifact directory off-cluster:

```bash
kubectl exec -n vigilia postgres-0 -- pg_dump -Fc -U vigilia -d vigilia > vigilia-db.dump
kubectl exec -n vigilia postgres-0 -- pg_dump -Fc -U mlflow -d mlflow > mlflow-db.dump
kubectl get pods -n vigilia -l app=mlflow
kubectl cp -n vigilia <mlflow-pod-name>:/mlflow/artifacts ./vigilia-mlflow-artifacts
```

Keep all three outputs outside the cluster. To restore into a fresh cluster, initialize the chart first, stop application writes, restore the databases with `kubectl exec -i -n vigilia postgres-0 -- pg_restore --clean --if-exists --no-owner -U vigilia -d vigilia < vigilia-db.dump` and `kubectl exec -i -n vigilia postgres-0 -- pg_restore --clean --if-exists --no-owner -U mlflow -d mlflow < mlflow-db.dump`, then copy the artifact directory into the MLflow pod. This is a manual demo-cluster procedure, not a production backup service.

### Live deployment handoff — updated 2026-12-23

- Cluster: `vigilia-m5-dev`, project `project-330e1609-f1f5-47a4-af8`, region `europe-west1`, namespace `vigilia`.
- The user deployed the `develop` image `sha-9077525` with Helm release `vigilia`. Ingress IP is `8.233.204.138`; hostname is `vigilia.8.233.204.138.nip.io`; managed certificate `vigilia-demo-cert` was observed `Active`. External HTTPS returned HTTP `200` with TLS verification `0`.
- PostgreSQL is currently `1/1 Running`. The PVC mount needs `PGDATA=/var/lib/postgresql/data/pgdata` because the volume root contains `lost+found`. The StatefulSet template reports this PGDATA. The user deleted the old `postgres-0` pod and the replacement started successfully. Customer and transaction counts were `0|0` before and after; the purchase and transfer MLflow champion aliases remained at v2, confirming non-empty registry metadata persisted. PR #213 was opened to persist this PGDATA chart change; its merge status is not confirmed here.
- The user increased startup probe `failureThreshold` to `60` and raised CPU requests/limits for transaction and risk to `500m/1`. These addressed slow starts but did not fix the Hibernate validation failure below.
- **Confirmed transaction and risk startup failure, now fixed live:** both services connected to PostgreSQL and completed Flyway, then Hibernate rejected `transaction.transactions.currency` because the live column was `bpchar` (`CHAR(3)`). Transaction expected `VARCHAR(3)`; risk's read-only mapping initially expected `VARCHAR(255)`. The user altered the live column to `VARCHAR(3)` using `RTRIM(currency::text)`. This was verified as `character varying`, length `3`.
- **Latest confirmed state:** risk `risk-management-service-867976b789-d99s8` and transaction `transaction-service-69f7bcbf7-lf15d` are both `1/1`. The old transaction pod was terminating during rollout. Live currency-column conversions resolved the Hibernate schema validation errors.
- **MLflow/ML-serving current state (2026-12-23):** MLflow is `1/1 Running`, and the `mlflow` Service has endpoint `10.54.0.29:5000`. After conformal metadata was rebased, both GKE aliases resolve to v2. ML-serving memory is now request `512Mi`/limit `1Gi`; its rollout succeeded with the new pod `1/1` and 0 restarts. Startup logs show both model artifact downloads and readiness/liveness `200`, without the previously reported conformal mismatch warning.
- **Registration completed (2026-12-23):** Copied local `purchase-fraud-model@champion` v4 and `transfer-fraud-model@champion` v6 to GKE as v1, then created GKE v2 of each with conformal metadata updated to match the destination version. Both GKE champion aliases resolve to v2. The local registry was not changed.
- **Postgres restart check (2026-12-23):** Deleted only pod `postgres-0`; the StatefulSet recreated it Ready. Customer and transaction counts were `0|0` before and after. Both MLflow model aliases resolved to v2 both before and after restart, confirming non-empty Postgres-backed registry data persisted on the PVC.
- **Public HTTPS verified:** `curl` to `https://vigilia.8.233.204.138.nip.io` returned HTTP `200` and TLS verification `0`.
- **Follow-up fixes:** `ml/training/src/rebase_gke_conformal_metadata.py` copies current GKE champion artifacts to new versions with `metadata/conformal_config.json.model_version` rebased to each destination version, then advances both aliases only after both registrations are ready. This was run successfully; both aliases now point to GKE v2. Live and Helm dev ML-serving memory is request `512Mi`/limit `1Gi`.
- **Local transfer setup complete:** The Linux workstation now has Google Cloud CLI and GKE credentials, and a port-forward to `svc/mlflow` was used to copy the champion runs from local Compose MLflow. The one-off copy script refuses to overwrite existing GKE champion aliases.
- **Cluster resumed (2026-12-23):** After the prior scale-to-zero pause, the user scaled all Deployments and StatefulSets back to `1`. The post-deployment pod listing showed all 11 pods `1/1 Running` with zero restarts.
- **Merged fixes deployed (2026-12-23):** Main commit `cfb4457` was deployed as image tag `sha-cfb4457` with Helm release revision `7`. Flyway history in the `transaction` schema reports V12 `transaction currency varchar` and V13 `wallet and payment currency varchar` with `success = true`. All 11 pods were `1/1 Running` with zero restarts, and the public URL returned HTTP `200` with TLS verification `0`.
- Cloud Shell previously reported `Insufficient memory` scheduling events. CPU and probe settings were increased live.
- Branch policy: continue work on the existing `workspace/infrastructure` branch and existing PR when applicable; do not create another branch. User runs GCP/Cloud Shell commands and performs PR merges.

**Next actions (do not reveal or paste any secret values):**

1. [x] Deploy the transaction V12/V13 and risk mapping source fixes so live schema repairs are reproducible. Main commit `cfb4457` is live as `sha-cfb4457` (Helm revision 7); Flyway V12 and V13 both succeeded, all 11 pods are Ready, and external HTTPS returned `200` with TLS verification `0`.

## Phase 4 — Manual GKE release with automated rollout and rollback

- [x] Add `.github/workflows/deploy-gke.yml`, triggered manually from `main` with a validated immutable `sha-<7-char>` image tag.
- [x] Use a manual release gate; deployments do not run automatically after merge.
- [x] Wait for Helm and Kubernetes readiness with a 15-minute timeout; use Helm `--atomic` to roll back a failed upgrade.
- [x] Include the requested image tag, deployment result, release status, Helm revision, and recent Helm history in the workflow summary.
- [x] Exercise a controlled failed rollout and verify recovery to the previous release.

**Phase 4 status: Complete as of 2026-12-23.** The first manual run (`sha-03b8ecb`, workflow run `51401956344`) authenticated successfully but failed because `gha-gke-deployer` lacked namespace-scoped access to some chart resources. Follow-up runs exposed missing `get` on NetworkPolicies, ServiceAccounts, PVCs, and StatefulSets; missing `patch` on StatefulSets; and missing `list` on ReplicaSets during Helm's `--wait` readiness check. The namespace Role/RoleBinding was extended with these specific permissions while keeping NetworkPolicy access read-only. The workflow summary's shell quoting was corrected. The valid release `sha-29ab382` deployed successfully in workflow run `51416926237`, reaching Helm revision `26`. A controlled failure with confirmed-absent image tag `sha-0000000` timed out as expected; Helm history records failed revision `27` followed by deployed revision `28` with description `Rollback to 26`. Cloud Shell confirmed all 11 pods were `1/1 Running` with zero restarts and the application deployments remained on `sha-29ab382`.

**Complete when:** A workflow deploys a specific image revision and successfully rolls back a controlled failure.

## Pre-Phase 5 — Move local demo data to GKE

Do this before starting Phase 5. The goal is to bring the user accounts and transactions created in local PostgreSQL into the GKE database without losing either environment's data.

- [x] Inventory the local Compose `vigilia` database and the GKE `vigilia` database; record schema versions and row counts for users, customers, transactions, and related tables.
- [x] Export a consistent dump of the local database and create a fresh off-cluster backup of the GKE database. Keep both dumps private and outside Git.
- [x] Compare schema versions and identify seeded records or ID collisions before choosing merge or replacement. Preserve foreign-key relationships and existing MLflow data.
- [x] Import the local user and transaction data into GKE using the chosen safe approach; do not replace the GKE database without confirming the backup and expected outcome.
- [x] Verify an imported user can sign in through the deployed app. User confirmed this is complete on 2026-12-30.
- [x] Verify imported transaction-related rows are present and the deployed services are healthy. The 2026-12-24 migration counts are recorded below; on 2026-12-28 Cloud Shell showed all 11 pods `1/1 Running`, and both MLflow champion aliases resolved.
- [x] Keep the local database unchanged and retain both backups until migration verification is complete.

**Complete when:** Local-created accounts and transaction records are present and usable in GKE, both backups are retained, and the application remains healthy.

## Phase 5 — Finish runtime observability

- [x] Add GKE Managed Service for Prometheus `PodMonitoring` definitions for seven Spring services and ML Serving; use GKE's built-in Kubernetes metrics before adding a separate kube-state-metrics workload.
- [x] Create Grafana dashboard definitions for application traffic, cluster health, and ML serving.
- [x] Apply the GKE monitoring resources and verify `up{namespace="vigilia"}` is `1` for all eight targets, including ML Serving.
- [x] Import the three PromQL Grafana dashboards into Cloud Monitoring. User confirmed all three imports succeeded on 2026-12-28.
- [x] Open each imported dashboard and verify its panels render. The application and ML Serving dashboards show scrape/request data; Kubernetes health shows `0` pods not ready and CPU/memory series. Empty error, model-load-failure, and restart panels have no events in the selected time range.
- [x] Add a Cloud Shell helper to create or reuse the Cloud Monitoring email notification channel for `benziyanaya@gmail.com` and install PromQL alert policies for service-down, latency, error-rate, and pod-restart conditions.
- [x] Run the helper, confirm the email channel is enabled, and confirm the four policies are enabled in Cloud Monitoring.
- [x] Exercise service-down and pod-restart alerts; Cloud Monitoring fired both and email arrived for both on 2026-12-28.
- [x] Confirm latency and 5xx policy queries against live series. Spring latency values were at or below 0.005s (including the 0.001 clamp floor); ML Serving p95 was 0.01s; the 5xx query returned no recent series. No threshold breach was induced because the live metrics are healthy.
- [x] Verify ML Serving metrics are scraped in the deployed environment; its `up` series is `1`.

**Complete when:** Operators can see application, cluster, and ML health and receive a verified alert.

## Phase 6 — Prepare autoscaling and verify cost-safe recovery

Keep the current one-node and one-replica demo configuration. The live HPA scale-up/scale-down test is canceled under the current cost cap because GKE Autopilot node auto-provisioning could add a billable node. Reopen it only if the user changes the cap.

- [x] Prepare HPA templates for the stateless API gateway and frontend. HPA is disabled by default and explicitly disabled in dev values.
- [x] Configure the dev Deployment rollout strategy with `maxSurge: 0` and `maxUnavailable: 1` so a one-replica replacement does not request a temporary second node.
- [x] Add a bounded, single-VU k6 smoke scenario (five frontend GETs); it is not an autoscaling test and has not been run against GKE.
- [x] Run the equivalent bounded public-endpoint smoke check from Cloud Shell: five sequential HTTPS GETs to `/` returned HTTP 200; observed request times were 0.50–1.36 seconds (2026-12-29).
- [x] Cancel live HPA scale-up/scale-down verification under the current one-node cost cap.
- [x] Document one-replica pod-recovery and ML-fallback procedures with restore steps and bounded request counts in `docs/m5-gke-operations-runbook.md`.
- [x] Terminate one frontend pod during bounded traffic and record recovery: 17/20 HTTPS requests returned 200; requests 3–7 returned 502 during replacement; the new frontend pod became `1/1 Running` and the Deployment rollout completed.
- [x] Take ML Serving offline and verify the backend fallback: one €50 demo transfer to Julie returned `PENDING_REVIEW` with reason `FALLBACK_ML_FAILURE`; ML Serving was restored to `1/1 Running`. Phase 5 already verified alert delivery, so the outage was not held open for another alert drill.
- [x] Capture recovery evidence: frontend restart output (17/20 HTTP 200; 3 transient 502 during replacement, then Ready) and ML fallback screenshot plus restored ML Serving pod output are recorded.

**Complete when:** HPA configuration and cost-safe recovery checks are documented. Live scale-up behavior remains explicitly unverified under the current cap.

## Phase 7 — Complete the MLOps lifecycle

- [x] Reconcile the GKE champion versions with the live registry: purchase `@champion` v2 and transfer `@champion` v3 (promotion run `52769224090`, 2026-12-30). The local registry's Transfer v6 is a separate environment.
- [x] Make training candidate registration emit exact `model_name`, `version`, and `family` promotion inputs while leaving `@champion` unchanged.
- [x] Retain the documented candidate policy: ≥0.85 threshold precision on validation data, selected calibrator by validation Brier (including the transfer low-score-collapse guardrail), and best validation PR-AUC. User confirmed the existing gate on 2026-12-30; held-out test windows remain excluded. Current v2 report values are purchase 0.8509 and transfer 0.8589.
- [x] Provision the dedicated GKE ML Serving admin key, apply the promotion WIF/RBAC setup, configure the GitHub Environment secret, and deploy the chart's `ADMIN_API_KEY` mapping. Successful workflow run `52769224090` authenticated, connected to GKE, reloaded ML Serving, and completed a live prediction.
- [x] Complete and verify the exact-version handoff against the same MLflow registry used by the promotion workflow. Manual run `52769224090` promoted `transfer-fraud-model` v3 from training run `598c0d55162a4a05b49e7090119bd52f`; live prediction returned HTTP 200 using model v3. Keep dispatch manual.
- [x] Test candidate promotion and live serving confirmation in the GKE dev target; the transfer v3 workflow run completed with status `promoted_and_smoke_tested`.

**Rollback coverage:** The existing `scripts/mlops/tests/test_promote_candidate.py::test_smoke_failure_restores_previous_alias` exercises alias restoration and reloading the previous version with a simulated smoke-test failure. A live GKE failure-injection drill was canceled; no deliberate serving interruption is planned.

**Complete when:** A validated candidate can be promoted and verified by live serving.

**Phase 7 status:** Complete for the demo. Drift monitoring is deferred to production, where live feature distributions can be compared with the training baseline.

## Phase 8 — Close out and maintain the M5 runbook

- [x] Update the M5 roadmap to match implemented and verified work and record cost-capped/deferred tasks.
- [x] Record deployment, rollback, incident, and backup/restore procedures in `docs/m5-gke-operations-runbook.md`.
- [x] Record remaining risks and follow-ups in the operations runbook and this checklist.
- [ ] Remove unused demo resources and confirm the GCP project is within the agreed budget.

Drift monitoring is deferred until production feature telemetry is available; it is not an M5 demo closeout gate.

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
| 2026-12-22 | Phase 3 / GKE-managed ingress | Switched the chart from the retired community `ingress-nginx` controller to the GKE-managed external Ingress. Added GKE NEG annotations and narrow load-balancer source CIDRs to the frontend/API network policy. | Verify backend health and public TLS at `vigilia.8.233.204.138.nip.io` after the workloads are ready. |
| 2026-12-22 | Phase 3 / public URL requirement | Recorded that the user has no custom domain and needs a temporary public demo link. A nip.io hostname, stable IP, and active GKE-managed certificate have since been provisioned. | Verify application health and external access; custom domain remains optional for the temporary demo. |
| 2026-12-22 | Phase 3 / public endpoint provisioned | Reserved global IP `8.233.204.138`, deployed `vigilia-ingress` for `vigilia.8.233.204.138.nip.io`, and observed GKE ManagedCertificate `vigilia-demo-cert` become `Active`. | Verify the URL externally after all application pods are ready; there is no custom domain. |
| 2026-12-22 | Phase 3 / live GKE rollout troubleshooting | Deployed Helm release `vigilia` with `sha-9077525`; fixed Postgres PGDATA mount-root issue. Corrected Postgres Secret newline, enabled Secret Sync rotation, and raised Spring startup probes plus transaction/risk CPU. Final logs exposed `transaction.transactions.currency` as `bpchar` while Hibernate expects `VARCHAR`; applied and verified the live conversion to `varchar(3)`. Risk is now `1/1`; transaction replacement was just created and pending while the old pod terminates. Added transaction V12 and risk mapping fix in source. | Verify transaction readiness; deploy source fixes for fresh/repeatable rollout. Then investigate MLflow/model-serving. Do not delete the database StatefulSet or PVC. |
| 2026-12-23 | Post-Phase 3 / deploy merged schema fixes | Deployed main commit `cfb4457` (`sha-cfb4457`) with Helm revision `7`; all 11 pods were `1/1 Running` with zero restarts; Flyway V12 and V13 both report `success=true`; public HTTPS returned HTTP `200` and TLS verification `0`. | Begin Phase 4: add a gated GitHub Actions Helm deployment with rollout checks and rollback. |
| 2026-12-23 | Phase 4 / manual GKE release workflow | Added and merged `.github/workflows/deploy-gke.yml`: main-only manual dispatch, validated immutable image tag, WIF authentication, Helm readiness wait with atomic rollback, and a summary with release revision/history. The first dispatch failed during Helm upgrade due to missing NetworkPolicy permission; final Helm release state is unconfirmed. | Merge the RBAC and summary fixes, apply the supplemental Role/RoleBinding, inspect Helm history, then retry and run a controlled failure/rollback exercise from `main`. |
| 2026-12-23 | Phase 4 / first GKE workflow run | Run `51401956344` authenticated through WIF but Helm failed while accessing namespace NetworkPolicies because the deployer Role lacked `get`. The workflow summary had unescaped Markdown backticks that shell evaluated as commands. | Merge the summary fix and supplemental RBAC manifest, apply the Role/RoleBinding in `vigilia`, check current release state, then retry the workflow. |
| 2026-12-23 | Phase 4 / deployer RBAC security scan | Trivy flagged write verbs on the supplemental NetworkPolicy Role (`KSV0056`). Narrowed that rule to `get`, which addresses the workflow’s observed denial without granting the deployer the ability to alter traffic policy. | Confirm Trivy passes, merge the change, apply the supplemental Role/RoleBinding, then retry the GKE workflow. |
| 2026-12-23 | Phase 4 / successful automated GKE deployment | Applied namespace-scoped RBAC required for Helm resource reads, StatefulSet patching, and ReplicaSet/Pod readiness checks. Rerun `51416926237` (attempt 9) deployed `sha-29ab382`; Helm reported release `vigilia` deployed at revision `26` and rollout complete. | Run a controlled failed rollout with an absent GHCR tag and verify atomic rollback restores the prior revision with serving pods Ready. |
| 2026-12-23 | Phase 4 / controlled atomic rollback | Confirmed `sha-0000000` was absent from all ten GHCR app images. Workflow run `51432234154` timed out on the deliberate missing-image rollout; Helm history shows revision `27` failed and revision `28` deployed with description `Rollback to 26`. `helm status` reports `deployed`; all 11 pods are `1/1 Running` with zero restarts, and deployments are on `sha-29ab382`. | Phase 4 complete. Continue with Phase 5 runtime observability. |
| 2026-12-23 | Pre-Phase 5 / local data migration planned | Added a migration checkpoint for moving locally created users and transaction data into GKE, with backups, schema/ID-collision review, safe import, and post-import verification. | Start with this checkpoint tomorrow; begin Phase 5 only after the migration is verified. |
| 2026-12-24 | Pre-Phase 5 / local data merged into GKE | Backed up local `vigilia` and GKE `vigilia` plus `mlflow` databases. Compared schemas (local transaction v11 vs GKE v13; no column/type differences) and resolved seeded user, customer, merchant, and risk-policy ID collisions in a transactional merge. GKE now has 62 users, 81 customers, 2,055 transactions, 1,635 payments, 420 transfers, 53 wallets, 4 merchant-ledger rows, 2,040 risk evaluations, and 175 review cases. | Verify an imported user can sign in and restore application workloads to Ready. Keep both backups until verification is complete. |
| 2026-12-28 | GKE quota recovery and app restore | User evidence: replaced the failed small-node profile with one `e2-standard-8` workload node using a 40 GiB boot disk pinned to `europe-west1-d`, matching the persistent-volume zone. All 11 app pods later reached `1/1 Running`; Postgres reused the existing database and both champion aliases were present. | Keep the live app at one replica per role; scale workloads to zero when idle. Watch CPU, SSD, and regional address quotas before any scale test. |
| 2026-12-28 | Phase 5 / observability definitions | Added eight GKE Managed Prometheus `PodMonitoring` resources, three Grafana dashboard definitions, and corrected alert queries to use the Spring/ML Serving metric names present in the code. | Applied resources and verified all eight targets. Cloud Monitoring imported the three dashboards; verify panel data, configure email alert policies, and run alert drills. |
| 2026-12-28 | Phase 5 / GKE monitoring enabled | Cloud Shell confirmed managed Prometheus is enabled and the `PodMonitoring` CRD is present. Applied eight `PodMonitoring` resources for the seven Spring services and ML Serving. Metrics Explorer showed `up{namespace="vigilia"}=1` for all eight targets after allowing collector ingress. | Verify the imported dashboard panels, create and verify email alert policies, then run alert drills. |
| 2026-12-28 | Phase 5 / allow managed Prometheus scrapes | Metrics Explorer initially showed `up=0` for all eight app targets. The chart's ingress policies denied cross-namespace collector traffic. Added a collector-only NetworkPolicy to the Helm chart and applied a temporary live policy allowing `gmp-system`/`gke-gmp-system` collector pods to the eight metrics ports. A later Metrics Explorer table showed all eight at `1`. | Deploy the Helm source change to retain the policy, then remove the temporary `vigilia-gmp-collector-live-fix` policy. |
| 2026-12-28 | Phase 5 / Cloud Monitoring alert setup | Added `scripts/gcp/configure-vigilia-monitoring-alerts.sh` to create/reuse the approved repo email channel and add four PromQL policies, including GKE's built-in container restart metric. | Run it from Cloud Shell, verify the email channel if prompted, and confirm policy evaluation before alert drills. |
| 2026-12-28 | Phase 5 / service-down alert drill | Scaled `audit-service` to zero and restored it to one replica; rollout succeeded. No incident or email appeared because `up == 0` does not match a target that disappears from service discovery. | Update the service target policy to include five-minute absence checks for each expected target, apply the policy update, then repeat the controlled drill and verify email delivery. |
| 2026-12-28 | Phase 5 / service-down and restart alert drills | Updated the Cloud Monitoring service-target policy with `absent_over_time` checks for all eight expected targets. A second controlled `audit-service` scale-down opened an alert and delivered email. A single audit container restart incremented its restart count, recovered to Ready, and delivered a restart alert email. | Validate latency and 5xx PromQL policies against live metrics without generating costly load or changing the workload replica cap. |
| 2026-12-28 | Phase 5 / latency and 5xx policy validation | Metrics Explorer showed Spring latency at or below 0.005s (with per-service clamp-floor values at 0.001s), ML Serving p95 at 0.01s, and no recent 5xx series. Both are below their policy thresholds; no artificial errors or high-volume latency load was generated. | Phase 5 runtime observability is complete. Continue with Phase 6 only within the one-node and one-replica cost cap; defer scale-up validation. |
| 2026-12-29 | Phase 6 / live scale-up test canceled | User canceled live HPA scale-up/scale-down and high-volume load tests under the current one-node cost cap. The plan now retains only bounded smoke traffic and cost-safe recovery checks. | Do not run tests that may cause node auto-provisioning unless the user changes the cost cap. |
| 2026-12-29 | Phase 6 / public endpoint smoke check | User ran five sequential HTTPS GETs to the public frontend root; all returned HTTP 200 in 0.50–1.36 seconds. | Perform the remaining cost-safe recovery checks after the deployment workflow; do not scale replicas for this smoke check. |
| 2026-12-29 | GKE deploy / quota-safe rollout | The `sha-fd08627` Helm rollout first timed out because default one-replica surge requested a second GKE node and regional quota rejected scale-up. The atomic rollback left the previous pods Ready. After setting live deployments to `maxSurge: 0`, `maxUnavailable: 1`, rerun succeeded; Helm revision 33 is deployed. | Added the matching dev strategy to Helm source. Each single-replica service can be briefly unavailable during an update; HPA remains disabled. |
| 2026-12-29 | Phase 6 / recovery runbook prep | Added bounded steps for a single frontend pod restart under 1 request/second and a one-request ML-failure fallback check, including recovery commands and evidence to capture. | Run both cost-safe checks after confirming the gateway is Ready; keep HPA scale-up and high-volume load tests deferred under the one-node cost cap. |
| 2026-12-29 | Phase 6 / frontend pod recovery | During 20 sequential HTTPS requests at 1 request/second, the user deleted one frontend pod. Requests 1–2 returned 200, 3–7 returned 502 while the replacement started, and 8–20 returned 200. The replacement `frontend-9879db6bb-hwz82` reached `1/1 Running`; Deployment rollout completed. | Run the one-request ML-offline fallback check when a safe test account is available; restore ML Serving immediately after the request. |
| 2026-12-30 | Phase 6 / ML failure fallback | One €50 demo transfer to Julie during an ML Serving outage returned `PENDING_REVIEW` with reason `FALLBACK_ML_FAILURE` (transaction `f564b73d-61ba-422d-ab6f-400ded5bb6f0`). ML Serving was restored and confirmed `1/1 Running`; alert delivery was already verified in Phase 5. | Phase 6 cost-safe recovery checks are complete. Keep HPA scale-up/load testing deferred unless the cost cap changes. |
| 2026-12-30 | Risk review outbox recovery | A trailing newline in Secret Manager's internal service token made the relay reject its HTTP header. Secret version 3 was created without the newline, the live SecretProviderClass now references it, and risk/transaction services were restarted. A saved approval event reached Transaction Service as HTTP 400 because the relay request body omitted its JSON fields; replaying the same event ID as raw JSON applied the approval once and the customer dashboard showed `APPROVED` with no held funds. | The local risk relay now serializes the JSON body explicitly. Deploy this fix and confirm the outbox marks the event published / analyst case resolved. Dev Helm values now point to Secret Manager version 3. |
| 2026-12-28 | Phase 5 / dashboard imports | User confirmed Cloud Monitoring successfully imported and opened all three dashboards. Application and ML Serving show scrape/request data; Kubernetes health shows zero pods not ready and CPU/memory series. Error, model-load-failure, and restart panels show no data in the selected range. | Configure the email channel and alert policies, then verify delivery with a controlled drill. |
| 2026-12-28 | Ingress reconciliation check | Cloud Shell found the active GKE certificate covers `vigilia.8.233.204.138.nip.io`, while the live Ingress still routed `vigilia.local` and referenced missing Secret `vigilia-tls-secret`. Updated dev Helm values and patched the live Ingress to the public host with the GKE managed-certificate annotation and no TLS Secret reference. External `curl -I` returned HTTP/2 200 with certificate validation enabled; the follow-up describe showed a fresh normal sync and the missing-Secret warning was 6m40s old, before the patch. | Deploy the Helm source change through the manual release workflow so the fix persists across future releases. |
| 2026-12-28 | Phase 8 / operational runbook | Added `docs/m5-gke-operations-runbook.md` covering start/pause, Helm rollout/rollback, backups, quota/cost, and current follow-ups. | Do not claim full M5 closeout until sign-in, GKE monitoring, alert delivery, and the cost review are verified. |
| 2026-12-29 | Trivy / Helm deployer NetworkPolicy permissions | Removed `create` on NetworkPolicies from the GitHub deployer Role and moved the GMP collector ingress allow policy to `infrastructure/kubernetes/vigilia-gmp-collector-networkpolicy.yaml`, applied by an administrator. Helm's keep annotation preserves the existing policy when the chart drops it. | Apply the admin manifest before the next Helm upgrade, then rerun the security workflow and confirm all eight Prometheus targets remain up. |
| 2026-12-29 | Phase 7 / exact candidate handoff | Training registration already wrote the candidate lifecycle tag and validation artifact without changing `@champion`; its output now includes the exact model name, version, and family expected by the manual promotion workflow. Documented the local-vs-GKE registry boundary. | Confirm the validation policy, configure the protected GitHub Environment, and test one candidate with both workflows pointed at the same registry. |
| 2026-12-29 | Phase 7 / private GKE promotion access | Added a protected GitHub workflow path through a dedicated keyless WIF service account and namespace-scoped port-forward Role, plus Secret Manager provisioning and chart wiring for a dedicated ML Serving admin API key. | Run the two GCP setup scripts as an administrator, apply the Kubernetes Role, add the secret to the protected GitHub Environment without printing it, deploy the chart, then verify the manual promotion workflow. |
| 2026-12-29 | GKE deploy / collector policy recovery | User evidence: CI passed and `sha-d0604a5` deployed successfully as Helm revision 34. The static GMP collector NetworkPolicy was applied from stdin after the upgrade with `helm.sh/resource-policy: keep`; `kubectl` reported it configured. Aggregated Prometheus query shows seven service targets at `1` and `api-gateway` at `0`. Direct port-forward returns the API gateway Prometheus exposition; PodMonitoring reports `ConfigurationCreateSuccess=True`; collector pods in `gke-gmp-system` carry the expected `app.kubernetes.io/name=collector` label; recent logs show only normal garbage collection. | Check the current API gateway pod IP/readiness and target scrape error; the collector configuration and policy selectors appear correct. |
| 2026-12-30 | GKE workload resume | User scaled deployments and PostgreSQL back to one replica. Follow-up `kubectl get pods -n vigilia` showed all 11 pods `1/1 Running`, including PostgreSQL and MLflow; risk and transaction each had one startup restart, with no current readiness issue. | Check the API gateway Prometheus target separately; this readiness snapshot does not establish that its scrape issue is resolved. |
| 2026-12-30 | Phase 7 / promotion dependency fix and live candidate | Promotion run `52766687289` failed before alias change because its isolated Python environment lacked `xgboost`. PR #227 merged the workflow change to use the already-installed serving dependency environment. All required PR checks passed. Rerun `52769224090` validated and promoted `transfer-fraud-model` v3, reloaded ML Serving, and returned a live prediction with HTTP 200 and model version 3. | Add an operational drift check/response before closing Phase 7. |
| 2026-12-30 | Phase 7 / rollback drill scope | User canceled the live GKE rollback failure-injection drill. Retain the existing unit test `test_smoke_failure_restores_previous_alias` as rollback coverage; no workflow failure-injection mode was added. | Add a data or concept drift check and decide its alert/review response before closing Phase 7. |
| 2026-12-30 | Imported user sign-in | User confirmed an imported user can sign in through the deployed app. | None. |

