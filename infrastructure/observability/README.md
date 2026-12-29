# Vigilia observability

The Prometheus rules and Grafana dashboards in this directory cover the local Compose stack. For GKE, use Google Cloud Managed Service for Prometheus collection and Cloud Monitoring dashboards/alerts instead of adding a second Prometheus server or an always-on Grafana workload to the cost-constrained demo cluster.

## GKE application scrape targets

The `infrastructure/kubernetes/observability-podmonitoring.yaml` manifest configures 30-second scrapes for the seven Spring services and ML Serving. It uses the existing `app` pod labels and each service's metrics endpoint. MLflow does not expose a Prometheus endpoint in this deployment and is intentionally not included.

Before applying it, confirm managed collection is enabled and the `PodMonitoring` CRD is served:

```bash
kubectl api-resources --api-group=monitoring.googleapis.com | grep PodMonitoring
```

Then apply and check the resources:

```bash
kubectl apply -f infrastructure/kubernetes/observability-podmonitoring.yaml
kubectl get podmonitorings -n vigilia
```

In Cloud Monitoring's Prometheus query interface, query `up{namespace="vigilia"}` and confirm all eight targets are `1`. The cluster's built-in Kubernetes metrics are available in Cloud Monitoring; don't install a second kube-state-metrics deployment unless a query proves the needed metric is absent.

## Dashboards

Grafana dashboard JSON files in `grafana/dashboards/` use PromQL and cover application request rate/latency, Kubernetes pod health/resource use, and ML Serving traffic/model-load failures. For the GKE demo, import these files from Monitoring > Dashboards > Import Dashboard. Cloud Monitoring converts supported PromQL panels and reads the managed metrics directly, so a Grafana server and service-account key are not needed. Review the import report for unsupported panel features.

## Alert routing

`rules/vigilia.rules.yml` contains local Compose service availability, latency, error-rate, model-load, pod-readiness, and restart alerts. `alertmanager.yml` is for the local Compose stack and currently has a no-op `default` receiver. For GKE, use Cloud Monitoring PromQL alert policies and an email notification channel for the approved repo email. This avoids SMTP secrets and sends alerts through the managed service.

From Cloud Shell with this repository checked out, create or reuse the email channel and install the four GKE policies (service target down, latency, HTTP 5xx rate, and container restart):

```bash
bash scripts/gcp/configure-vigilia-monitoring-alerts.sh
```

The defaults are the Vigilia GKE project and the repository email `benziyanaya@gmail.com`. The helper updates existing policies as well as creating missing ones. The service target policy catches failed scrapes and any of the eight expected targets missing for five minutes. Cloud Monitoring does not provide a test-send action for email channels, so verify delivery by triggering an alert. Policy queries should be checked against current series in Metrics Explorer; low demo traffic can leave latency and error-rate policies without data until requests occur.

## Alert drills

Run drills only in the dev cluster, during a window when temporary service interruption is acceptable. Prefer a single stateless pod and keep the current one-node cap. Do not delete the PostgreSQL StatefulSet, PVCs, MLflow artifact PVC, or change the champion alias for alert testing. Save the Cloud Monitoring incident state and email delivery result with the M5 evidence.
