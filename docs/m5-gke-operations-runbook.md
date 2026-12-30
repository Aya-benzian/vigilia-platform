# Vigilia M5 GKE operations runbook

## Environment

- Project: `project-330e1609-f1f5-47a4-af8`
- Cluster: `vigilia-m5-dev` in `europe-west1`
- Namespace: `vigilia`
- Helm release: `vigilia`
- Public demo host: `vigilia.8.233.204.138.nip.io`
- Keep workloads at one replica for the demo. The ComputeClass is pinned to `europe-west1-d` because the database and MLflow artifact disks are zonal there.

## Start and pause the demo

Start one replica of every app deployment and PostgreSQL:

```bash
kubectl scale deployment --all --replicas=1 -n vigilia
kubectl scale statefulset postgres --replicas=1 -n vigilia
kubectl rollout status statefulset/postgres -n vigilia --timeout=10m
kubectl get pods -n vigilia
```

Wait until all enabled pods are `1/1 Running` before using the demo. If a pod is not ready, inspect its events and current logs before restarting it.

Pause workload compute when the demo is not in use:

```bash
kubectl scale deployment --all --replicas=0 -n vigilia
kubectl scale statefulset postgres --replicas=0 -n vigilia
```

This keeps PostgreSQL and MLflow data on their PVCs. Never delete the PVCs to pause the demo. Persistent disks and reserved networking can continue to consume trial credit while workloads are stopped.

## Deploy and rollback

Before the next Helm deployment, apply the managed Prometheus ingress allow policy with an administrator identity:

```bash
kubectl apply -f infrastructure/kubernetes/vigilia-gmp-collector-networkpolicy.yaml
kubectl get networkpolicy vigilia-allow-gmp-collector-ingress -n vigilia
```

This moves the policy out of Helm so the GitHub deployer can keep NetworkPolicy permissions read-only. The manifest includes Helm's `resource-policy: keep` annotation so the first Helm upgrade that removes the old chart-managed copy preserves the policy. Then use the manual `Deploy to GKE` GitHub Actions workflow with a CI-published immutable `sha-<7-char>` image tag. The workflow uses Helm atomic rollback. Inspect `helm history vigilia -n vigilia` and pod readiness after each run.

## Storage and backups

PostgreSQL stores the application database and MLflow metadata database. MLflow model files live on the separate artifact PVC. Before removing the cluster, take both PostgreSQL dumps and copy `/mlflow/artifacts` off-cluster using the backup procedure in `docs/m5-gke-todo.md`. Keep backups private and outside Git. Do not remove the StatefulSet or claims as part of an ordinary restart.

## Quota and cost

The workload ComputeClass requests `e2-standard-8` with a 40 GiB balanced boot disk in `europe-west1-d`. It uses node-based Autopilot billing while the node exists. Keep one replica per service and avoid load tests that can raise replicas without an agreed cap. If pods become Pending, inspect scheduling events and current regional CPU, SSD, and address quotas before changing storage or deleting data. Dev Deployments use `maxSurge: 0` and `maxUnavailable: 1` to avoid a temporary second pod/node request during single-replica rollouts; expect brief service unavailability while each replacement starts. Default values retain the standard percentage-based rolling update strategy.

## Bounded recovery checks

Run these checks only when the `api-gateway` and all target pods are healthy, and stop if a second node is requested or quota warnings appear. Keep replicas at one. Capture the command output and the matching Cloud Monitoring dashboard/policy view for the M5 evidence.

### Restart one pod while sending light traffic

Use the frontend root endpoint and a single request per second. This does not scale the Deployment or generate high-volume traffic. Replace the public host only if the current ingress host differs:

```bash
host=https://vigilia.8.233.204.138.nip.io/
(for i in $(seq 1 20); do
  curl -sS --max-time 5 -o /dev/null -w "$i HTTP %{http_code} %{time_total}s\n" "$host" || true
  sleep 1
done) &
traffic_pid=$!
sleep 3
pod=$(kubectl get pods -n vigilia -l app=frontend -o jsonpath='{.items[0].metadata.name}')
kubectl delete pod -n vigilia "$pod"
wait "$traffic_pid"
kubectl rollout status deployment/frontend -n vigilia --timeout=5m
kubectl get pods -n vigilia -l app=frontend
```

Record how many requests returned non-200 or timed out, replacement pod readiness time, and whether the public endpoint returned to HTTP 200. If the replacement cannot schedule, stop and inspect node/quota events; do not increase replicas.

**Observed 2026-12-29:** During 20 requests, requests 1–2 returned HTTP 200, 3–7 returned HTTP 502 while the replacement started, and 8–20 returned HTTP 200. The replacement frontend pod reached `1/1 Running` and the Deployment rollout completed. This confirms recovery with a brief interruption during the configured one-replica rollout.

### Verify ML failure fallback and alert

First identify a safe test account and confirm the normal transaction flow works while ML Serving is healthy. Record the baseline transaction result. Then take only ML Serving offline and submit one new valid test transaction through the normal app/API flow. The expected risk outcome is `PENDING_REVIEW` with reason `FALLBACK_ML_FAILURE`; it must not be automatically approved. Restore ML Serving immediately after the single request and wait for readiness:

```bash
kubectl scale deployment/ml-serving -n vigilia --replicas=0
# Submit exactly one test transaction using the normal UI/API flow and record its ID/result.
kubectl scale deployment/ml-serving -n vigilia --replicas=1
kubectl rollout status deployment/ml-serving -n vigilia --timeout=5m
kubectl get pods -n vigilia -l app=ml-serving
```

The service-down policy uses a five-minute absence window, so keep ML Serving at zero for at least five minutes only if the alert delivery itself is being verified and the user accepts that interruption. Otherwise verify the fallback and restore immediately; use the already verified Phase 5 email drill as alert-delivery evidence. Do not use synthetic load or leave ML Serving down while idle.

**Observed 2026-12-30:** With ML Serving scaled to zero, one €50 transfer returned `PENDING_REVIEW` with reason `FALLBACK_ML_FAILURE` (transaction `f564b73d-61ba-422d-ab6f-400ded5bb6f0`). ML Serving was restored and its pod returned to `1/1 Running`. Alert delivery was not re-drilled because Phase 5 already verified it. An earlier `sha-fd08627` gateway startup failure was resolved before these recovery checks; the gateway was Ready during the live test.

## Known follow-up checks

- Verify a migrated local user can sign in and confirm imported transaction links through the app.
- GKE Managed Prometheus targets are verified at `up=1` for all eight services. Cloud Monitoring imported all three dashboards on 2026-12-28; application and ML Serving show scrape/request data, and Kubernetes health shows zero pods not ready plus CPU/memory data. Empty error, model-load-failure, and restart panels had no events in the selected range. Run `bash scripts/gcp/configure-vigilia-monitoring-alerts.sh` from Cloud Shell to create/reuse the email channel and install alert policies; verify the channel and policies before drills.
- The chart no longer manages the GMP collector ingress policy. Apply `infrastructure/kubernetes/vigilia-gmp-collector-networkpolicy.yaml` with admin access before the next Helm deployment; it allows only managed Prometheus collector pods to reach the app metrics ports. Remove the temporary `vigilia-gmp-collector-live-fix` policy after confirming the permanent policy is active and all eight scrape targets remain up.
- Run only recovery checks that keep the one-node cap. HPA scale-up and high-volume traffic tests are deferred because they can cause additional node creation.
- The bounded pod-restart and ML-fallback procedures are in “Bounded recovery checks” above. They have not been run against the current deployment; the gateway must first be rebuilt with the local WebClient starter fix and verified Ready.
- HPA templates for `api-gateway` and `frontend` are source-only preparation and remain disabled in the dev values. `tests/k6/phase6-smoke.js` sends five sequential frontend requests and does not test autoscaling. A manual equivalent check on 2026-12-29 returned HTTP 200 for all five requests to the public root URL (0.50–1.36 seconds each); the k6 script itself has not been run against GKE.
- GKE registry champion versions observed on 2026-12-28: purchase v1 and transfer v2. The local Transfer v6 documented in `docs/mlflow-operations.md` belongs to a separate registry environment.
- Keep the demo through 2027-01-20, then verify billing and remove unused resources.
- The ingress previously reported that `vigilia-tls-secret` was missing. Check the current Ingress and ManagedCertificate before the demo; the backend pods can be healthy while ingress is not.
