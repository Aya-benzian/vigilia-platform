# FinTech MLOps Platform

University project for a high-availability fraud/risk platform combining Spring Boot,
React, FastAPI, machine learning, MLflow, Kubernetes, CI/CD, Prometheus, and Grafana.

The professor's [`project specification`](Projet%20ML-jee%20LSI%202026.pdf) is the primary
source of truth. [`Roles.md`](Roles.md) and [`Datasets.md`](Datasets.md) contain the team's
responsibilities and dataset decisions.

## Architecture

```text
React -> API Gateway -> Transaction Service -> Risk Management -> FastAPI ML
                                      |                |
                                      v                v
                              Notification/Audit   Human review
```

The ML service returns prediction evidence. The risk-management service makes the final
`APPROVED`, `REJECTED`, or `PENDING_REVIEW` business decision.

## Repository

| Path | Responsibility | Owner |
| --- | --- | --- |
| `ml/training/` | Data, training, evaluation, statistics, calibration, MLflow | Member 1 |
| `ml/serving/` | FastAPI, uncertainty, explainability, ML metrics | Member 2 |
| `backend/` | Gateway, auth, customer, transaction, risk services | Member 3 |
| `frontend/` | React customer and analyst interfaces | Member 4 |
| `backend/notification-service/` | Notifications | Member 4 |
| `backend/audit-service/` | Audit history | Member 4 |
| `infrastructure/` | Docker, Kubernetes, CI/CD, monitoring, load testing | Member 5 |
| `contracts/` | Shared API, ML, event, and observability contracts | Shared |
| `tests/integration/` | Cross-component tests | Shared |

Each component owns its dependencies, tests, configuration, and eventual Dockerfile.
Components integrate through contracts, not shared source code or database tables.

## Dataset Decision

- Fraud Detection Handbook simulator: primary ML experiment.
- PaySim: separate robustness experiment.
- Never merge the two datasets or claim real-bank generalization.
- Never commit datasets, generated models, MLflow runs, or secrets.

## Running the Platform Locally

All platform infrastructure (8 application microservices, PostgreSQL, Prometheus, Grafana, and Alertmanager) can be started with Docker Compose.

> [!IMPORTANT]
> **Do not forget to create your `.env` file locally before starting!**  
> Actual secrets and environment configurations are strictly gitignored and never committed. You **must** create `.env` from the provided template:
> ```bash
> cp .env.example .env
> ```
> Replace every `change_me_*` value in `.env` with a unique secret before starting the stack. This includes `POSTGRES_PASSWORD`, `JWT_SECRET`, `ML_SERVING_ADMIN_API_KEY`, `VIGILIA_INTERNAL_SERVICE_TOKEN`, `GF_SECURITY_ADMIN_PASSWORD`, and `MLFLOW_DB_PASSWORD`. Compose now fails early if a required secret is missing.

Once `.env` is created, run:

```bash
# Build and launch the platform in detached mode
docker compose up -d --build

# Verify that all containers are healthy and running
docker compose ps

# Check ML Serving readiness after its model has loaded
curl -fsS http://localhost:8000/health/ready

# Verify the six mounted PCA, t-SNE, and UMAP JSON artifacts
docker compose exec ml-serving sh -c 'find "$VISUALIZATION_DATA_DIR" -maxdepth 1 -type f -name "*.json" | sort'
```

To shut down the platform:
```bash
docker compose down
```

The local demo merchant account is `merchant@vigilia.ma` with the shared seed password `Vigilia2026!`. It is intended for local presentations only. Sign in to open the merchant payments dashboard at `/merchant/dashboard.html`.

## Deployed Demo and TechStore Checkout

Vigilia is deployed to the GKE development cluster. TechStore uses Vigilia's public API
gateway to create payment sessions and redirects customers to Vigilia's hosted checkout.

| Service | URL |
| --- | --- |
| Vigilia | <https://vigilia.8.233.204.138.nip.io> |
| Hosted checkout | <https://vigilia.8.233.204.138.nip.io/hosted-checkout.html> |
| TechStore demo | <https://techstore-production-e57d7b8f.up.railway.app> |

For the Railway TechStore service, configure `VIGILIA_CHECKOUT_MODE=live`,
`VIGILIA_API_BASE_URL=https://vigilia.8.233.204.138.nip.io`, the Vigilia merchant email and
password as Railway variables, and `PUBLIC_BASE_URL` as the TechStore URL above. Do not
commit or post the GKE merchant password; store it as a Railway variable. The API base URL
must not include `/api/v1`.

The deployed transaction service creates the hosted-checkout URL; Helm sets
`VIGILIA_CHECKOUT_HOSTED_URL` to the public Vigilia checkout page. The GKE API Gateway and
transaction service both allow the hosted checkout's HTTPS origin.

### Checkout flow

1. TechStore creates a checkout session using its merchant credentials.
2. The customer's browser opens Vigilia's hosted checkout, where the customer signs in.
3. The customer authorizes the fixed order amount from a Vigilia wallet in the same currency.
4. Vigilia's risk service can approve, decline, or hold the payment for analyst review.
5. Approved payments credit the merchant account. Payments under review remain pending until
   an analyst decides them.

The TechStore demo is denominated in USD, so the customer needs a USD wallet. Currency
conversion is not performed during checkout. The Railway-to-GKE checkout flow was verified:
the customer was redirected to Vigilia, a test payment entered manual review, and analyst
approval completed the payment flow.

## Start Here

1. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) and your ownership area.
2. Review [`docs/open-decisions.md`](docs/open-decisions.md) before defining shared behavior.
3. Agree on interfaces under `contracts/` before integrating components.
4. Keep implementation, dependencies, and tests inside your workspace.

Useful references:

- [`docs/architecture.md`](docs/architecture.md)
- [`docs/ownership.md`](docs/ownership.md)
- [`docs/requirements-traceability.md`](docs/requirements-traceability.md)
- [`contracts/CONVENTIONS.md`](contracts/CONVENTIONS.md)
- [`contracts/observability/runtime-v0.1.md`](contracts/observability/runtime-v0.1.md)

Project status: the application is deployed to GKE for the demo, and the TechStore hosted
checkout integration has been verified through analyst approval. Deadline:
**January 10, 2027**.
