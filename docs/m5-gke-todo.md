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
- [ ] Configure GitHub Actions access using Workload Identity Federation with limited permissions.
- [ ] Decide how database, JWT, internal-service, and MLflow credentials will be supplied.
- [ ] Add least-privilege Kubernetes service accounts and required role bindings.
- [ ] Add pod security contexts and network policies where compatible with the workloads.

**Complete when:** GitHub Actions has scoped cluster access and application secrets have a documented delivery path.

**Current cluster:** Cloud Shell reports the replacement `vigilia-m5-dev` was created successfully and is `RUNNING` in `europe-west1`, with 0 nodes and no app workloads. `autopilot.enabled` returned `True`. DNS-based control-plane access is enabled and IPv4 endpoint access is disabled. `kubectl` credentials were refreshed with the DNS endpoint, and namespace `vigilia` is `Active`.

**Replacement status:** The old empty Standard cluster was deleted, and the replacement Autopilot cluster creation completed successfully. Autopilot mode and DNS-only endpoint configuration are verified.

## Phase 3 — Deploy the platform foundation

- [ ] Decide where PostgreSQL data, MLflow metadata, and model artifacts will persist.
- [ ] Add the MLflow deployment and persistent artifact storage; current Kubernetes files do not include a complete MLflow deployment.
- [ ] Verify PostgreSQL persistence and define a backup/restore approach.
- [ ] Configure ingress and TLS for the target environment.
- [ ] Deploy the platform with Helm using the selected environment values.
- [ ] Verify Kubernetes readiness and liveness probes for all enabled workloads.
- [ ] Verify ML serving can reach MLflow and load the champion model.

**Complete when:** The platform is reachable through ingress, workloads are healthy, and ML serving loads its champion model.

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
|  |  |  |  |

