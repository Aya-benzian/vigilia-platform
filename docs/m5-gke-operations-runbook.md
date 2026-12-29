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

Use the manual `Deploy to GKE` GitHub Actions workflow with a CI-published immutable `sha-<7-char>` image tag. The workflow uses Helm atomic rollback. Inspect `helm history vigilia -n vigilia` and pod readiness after each run. Avoid direct edits to live objects when the equivalent Helm source can be changed and rolled out.

## Storage and backups

PostgreSQL stores the application database and MLflow metadata database. MLflow model files live on the separate artifact PVC. Before removing the cluster, take both PostgreSQL dumps and copy `/mlflow/artifacts` off-cluster using the backup procedure in `docs/m5-gke-todo.md`. Keep backups private and outside Git. Do not remove the StatefulSet or claims as part of an ordinary restart.

## Quota and cost

The workload ComputeClass requests `e2-standard-8` with a 40 GiB balanced boot disk in `europe-west1-d`. It uses node-based Autopilot billing while the node exists. Keep one replica per service and avoid load tests that can raise replicas without an agreed cap. If pods become Pending, inspect scheduling events and current regional CPU, SSD, and address quotas before changing storage or deleting data.

## Known follow-up checks

- Verify a migrated local user can sign in and confirm imported transaction links through the app.
- GKE Managed Prometheus targets are verified at `up=1` for all eight services. Cloud Monitoring imported all three dashboards on 2026-12-28; application and ML Serving show scrape/request data, and Kubernetes health shows zero pods not ready plus CPU/memory data. Empty error, model-load-failure, and restart panels had no events in the selected range. Run `bash scripts/gcp/configure-vigilia-monitoring-alerts.sh` from Cloud Shell to create/reuse the email channel and install alert policies; verify the channel and policies before drills.
- The temporary live policy `vigilia-gmp-collector-live-fix` allows only managed Prometheus collector pods to reach the app metrics ports. Keep the Helm equivalent after deployment, then remove the temporary policy.
- Run only recovery checks that keep the one-node cap. HPA scale-up and high-volume traffic tests are deferred because they can cause additional node creation.
- GKE registry champion versions observed on 2026-12-28: purchase v1 and transfer v2. The local Transfer v6 documented in `docs/mlflow-operations.md` belongs to a separate registry environment.
- Keep the demo through 2027-01-20, then verify billing and remove unused resources.
- The ingress previously reported that `vigilia-tls-secret` was missing. Check the current Ingress and ManagedCertificate before the demo; the backend pods can be healthy while ingress is not.
