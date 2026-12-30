#!/usr/bin/env bash
set -euo pipefail

domain="${1:-}"
case "$domain" in
  purchase|transfer) ;;
  *)
    echo "Usage: $0 <purchase|transfer>" >&2
    exit 2
    ;;
esac

context="$(kubectl config current-context)"
if [[ "$context" != *"vigilia-m5-dev" ]]; then
  echo "Refusing to register: current kubectl context is not vigilia-m5-dev ($context)." >&2
  exit 1
fi

pipeline="ml/training/artifacts/${domain}_evaluation_v2_pipeline.pkl"
if [[ ! -f "$pipeline" ]]; then
  echo "Missing $pipeline. Copy the candidate artifact bundle into ml/training/artifacts first." >&2
  exit 1
fi

log_file="${TMPDIR:-/tmp}/vigilia-mlflow-port-forward.log"
kubectl port-forward --namespace vigilia service/mlflow 5000:5000 >"$log_file" 2>&1 &
port_forward_pid=$!
cleanup() {
  kill "$port_forward_pid" 2>/dev/null || true
}
trap cleanup EXIT

for attempt in $(seq 1 30); do
  if curl --fail --silent http://127.0.0.1:5000/health >/dev/null; then
    break
  fi
  if [[ "$attempt" == 30 ]]; then
    echo "Timed out waiting for the GKE MLflow port-forward." >&2
    cat "$log_file" >&2 || true
    exit 1
  fi
  sleep 1
done

MLFLOW_TRACKING_URI=http://localhost:5000 \
  python3 ml/training/src/register_v2_candidates.py --domain "$domain"
