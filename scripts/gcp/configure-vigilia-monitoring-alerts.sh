#!/usr/bin/env bash
set -euo pipefail

project_id="${1:-project-330e1609-f1f5-47a4-af8}"
alert_email="${2:-benziyanaya@gmail.com}"
work_dir="$(mktemp -d)"
trap 'rm -rf "$work_dir"' EXIT

gcloud config set project "$project_id" >/dev/null

channels_file="$work_dir/channels.json"
gcloud beta monitoring channels list --project "$project_id" --format=json > "$channels_file"
channel_name="$(python3 - "$channels_file" "$alert_email" <<'PY'
import json, sys
channels = json.load(open(sys.argv[1]))
matches = [c["name"] for c in channels if c.get("type") == "email" and c.get("labels", {}).get("email_address", "").lower() == sys.argv[2].lower()]
print(matches[0] if matches else "")
PY
)"

if [[ -z "$channel_name" ]]; then
  cat > "$work_dir/channel.json" <<EOF
{
  "type": "email",
  "displayName": "Vigilia demo alerts",
  "description": "Vigilia GKE demo service and pod alerts",
  "labels": {"email_address": "$alert_email"}
}
EOF
  channel_name="$(gcloud beta monitoring channels create --project "$project_id" --channel-content-from-file="$work_dir/channel.json" --format='value(name)')"
fi

create_policy() {
  local name="$1" query="$2" duration="$3" description="$4"
  local existing_policy
  existing_policy="$(gcloud monitoring policies list --project "$project_id" --format=json | python3 -c 'import json,sys; policies=json.load(sys.stdin); wanted=sys.argv[1]; print(next((p["name"] for p in policies if p.get("displayName")==wanted), ""))' "$name")"
  if [[ -n "$existing_policy" ]]; then
    gcloud monitoring policies describe "$existing_policy" --project "$project_id" --format=json > "$work_dir/policy.json"
  fi
  python3 - "$work_dir/policy.json" "$name" "$query" "$duration" "$description" "$channel_name" <<'PY'
import json, sys
path, name, query, duration, description, channel = sys.argv[1:]
try:
    with open(path) as f:
        policy = json.load(f)
except FileNotFoundError:
    policy = {"displayName": name, "combiner": "OR", "conditions": [{}]}
condition = policy["conditions"][0]
condition["displayName"] = name
condition["conditionPrometheusQueryLanguage"] = {
    "query": query,
    "duration": duration,
    "evaluationInterval": "60s",
}
policy.update({
    "displayName": name,
    "combiner": "OR",
    "documentation": {"content": description, "mimeType": "text/markdown"},
    "notificationChannels": [channel],
    "conditions": [condition],
    "enabled": True,
})
with open(path, "w") as f:
    json.dump(policy, f, indent=2)
PY
  if [[ -n "$existing_policy" ]]; then
    printf 'Updating existing policy: %s (%s)\n' "$name" "$existing_policy"
    gcloud monitoring policies update "$existing_policy" --project "$project_id" --policy-from-file="$work_dir/policy.json" --format='value(name)'
  else
    gcloud monitoring policies create --project "$project_id" --policy-from-file="$work_dir/policy.json" --format='value(name)'
  fi
}

printf 'Email channel: %s\n' "$channel_name"
create_policy \
  'Vigilia service target down' \
  'up{namespace="vigilia"} == 0 or absent_over_time(up{namespace="vigilia",job="api-gateway"}[5m]) or absent_over_time(up{namespace="vigilia",job="auth-service"}[5m]) or absent_over_time(up{namespace="vigilia",job="customer-service"}[5m]) or absent_over_time(up{namespace="vigilia",job="transaction-service"}[5m]) or absent_over_time(up{namespace="vigilia",job="risk-management-service"}[5m]) or absent_over_time(up{namespace="vigilia",job="notification-service"}[5m]) or absent_over_time(up{namespace="vigilia",job="audit-service"}[5m]) or absent_over_time(up{namespace="vigilia",job="ml-serving"}[5m])' \
  '0s' \
  'A Vigilia Managed Prometheus scrape target is failing or one of the expected service targets has been missing for five minutes.'
create_policy \
  'Vigilia high request latency' \
  'sum by (application) (rate(http_server_requests_seconds_sum{namespace="vigilia"}[5m])) / clamp_min(sum by (application) (rate(http_server_requests_seconds_count{namespace="vigilia"}[5m])), 0.001) > 1 or histogram_quantile(0.95, sum by (le, handler) (rate(http_request_duration_highr_seconds_bucket{job="ml-serving"}[5m]))) > 1' \
  '120s' \
  'A Vigilia Spring service average request latency or ML Serving p95 latency is above one second.'
create_policy \
  'Vigilia high server error rate' \
  'sum(rate(http_server_requests_seconds_count{namespace="vigilia",status=~"5.."}[5m])) / clamp_min(sum(rate(http_server_requests_seconds_count{namespace="vigilia"}[5m])), 0.001) > 0.05 or sum(rate(http_requests_total{job="ml-serving",status=~"5.."}[5m])) / clamp_min(sum(rate(http_requests_total{job="ml-serving"}[5m])), 0.001) > 0.05' \
  '120s' \
  'The five minute HTTP 5xx rate for Vigilia Spring services or ML Serving is above five percent.'
create_policy \
  'Vigilia container restarted' \
  'rate(kubernetes_io:container_restart_count{namespace_name="vigilia"}[15m]) * 900 > 0' \
  '60s' \
  'A container in the Vigilia namespace restarted during the last 15 minutes.'

printf '\nAlert policy configuration finished. Verify the channel and policies in Cloud Monitoring > Alerting, then confirm delivery with a controlled alert drill.\n'
