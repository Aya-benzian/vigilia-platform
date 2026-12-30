# Vigilia

### Risk-aware payments and fraud decisioning

Vigilia is a fintech platform for customer transactions, merchant payments, and fraud-risk
review. It combines a Spring Boot service architecture with a Python ML service, model
tracking through MLflow, and customer and analyst workspaces.

The platform keeps the final transaction decision in the risk service. ML supplies prediction
evidence; business rules and analysts determine whether a transaction is approved, rejected,
or held for review.

## Live demo

| Experience | Address |
| --- | --- |
| Vigilia platform | <https://vigilia.8.233.204.138.nip.io> |
| Hosted checkout | <https://vigilia.8.233.204.138.nip.io/hosted-checkout.html> |
| TechStore storefront | <https://techstore-production-e57d7b8f.up.railway.app> |

The TechStore demo is integrated with Vigilia's hosted checkout. A customer can review an
order, sign in to Vigilia, authorize payment, and return to the merchant after a decision.
Payments approved by risk are credited to the merchant. Payments held for review remain
pending until an analyst resolves them.

## Platform overview

```mermaid
flowchart LR
    Store[TechStore or merchant] -->|Create checkout session| Gateway[API Gateway]
    Customer[Customer browser] -->|Hosted checkout| Web[Customer workspace]
    Web -->|Authenticated requests| Gateway
    Gateway --> Auth[Authentication]
    Gateway --> Tx[Transaction service]
    Tx --> Risk[Risk management]
    Risk --> ML[FastAPI ML serving]
    Risk --> Review[Analyst review]
    Tx --> Ledger[Wallet and merchant ledger]
    Tx --> Events[Audit and notifications]
    ML --> Registry[MLflow registry]
```

### Core capabilities

- Customer authentication, wallet management, payments, transfers, and transaction history.
- Merchant checkout sessions and a hosted Vigilia payment experience.
- ML-assisted fraud evaluation with prediction evidence and model-version traceability.
- Risk outcomes for approval, rejection, and analyst review.
- Analyst workflows for reviewing and resolving flagged transactions.
- Operational metrics, dashboards, alerting, and health probes.
- Container builds, automated CI and security scans, Helm packaging, and GKE deployment.

## Architecture and stack

| Area | Technology |
| --- | --- |
| Application services | Java 21, Spring Boot, Spring Cloud Gateway |
| ML serving | Python, FastAPI, scikit-learn |
| Model lifecycle | MLflow Tracking and Model Registry |
| Data | PostgreSQL |
| Web application | Vite-based frontend with customer, merchant, and analyst workspaces |
| Local environment | Docker Compose |
| Cloud runtime | Google Kubernetes Engine, Helm, managed TLS |
| Delivery and monitoring | GitHub Actions, GHCR, Prometheus, Cloud Monitoring |

The transaction service owns transaction and ledger operations. Risk management coordinates
policy and model evidence, then persists the business decision. The ML service does not
approve or settle transactions. Pending-review payments are not credited to the merchant
until they are approved.

## Run locally

### Requirements

- Docker Engine with the Compose plugin
- Git

### Start the stack

Create a local environment file and replace its placeholder secrets with unique development
values:

```bash
cp .env.example .env
```

Build and start the platform:

```bash
docker compose up -d --build
docker compose ps
```

Check ML serving readiness after its model has loaded:

```bash
curl -fsS http://localhost:8000/health/ready
```

The customer and analyst workspaces are served from `http://localhost:8087`. The API gateway
is available at `http://localhost:8080`; Prometheus, Grafana, Alertmanager, and MLflow use
ports `9090`, `3000`, `9093`, and `5000` respectively. Local demo users are seeded by the
auth-service Flyway migrations; these credentials are for local demonstrations only.

Stop the stack with:

```bash
docker compose down
```

Use `docker compose down -v` only when you intend to remove local database and model-tracking
data as well.

## TechStore integration

TechStore creates checkout sessions through the public Vigilia API gateway. Vigilia returns a
hosted-checkout URL, and the customer's browser continues on the Vigilia domain. The
transaction service is configured through Helm with the public hosted-checkout address.

Configure the Railway TechStore service with:

```env
VIGILIA_CHECKOUT_MODE=live
VIGILIA_API_BASE_URL=https://vigilia.8.233.204.138.nip.io
VIGILIA_MERCHANT_EMAIL=<Vigilia merchant account email>
VIGILIA_MERCHANT_PASSWORD=<set as a Railway secret variable>
PUBLIC_BASE_URL=https://techstore-production-e57d7b8f.up.railway.app
```

Set the merchant password directly in Railway. Do not commit credentials. Keep
`VIGILIA_API_BASE_URL` as the base URL without `/api/v1`.

## Repository map

| Path | Contents |
| --- | --- |
| `backend/` | API gateway and authentication, customer, transaction, risk, audit, and notification services |
| `frontend/` | Customer, merchant, analyst, and hosted-checkout interfaces |
| `ml/training/` | Dataset preparation, training, evaluation, calibration, and model registration |
| `ml/serving/` | Model inference, risk evidence, explanations, and ML metrics |
| `helm/vigilia/` | Helm chart and environment-specific GKE values |
| `infrastructure/` | Docker, Kubernetes, CI/CD, and observability resources |
| `contracts/` | Shared API, ML, event, and observability contracts |
| `tests/integration/` | Cross-service integration tests |
| `docs/` | Architecture, operations, requirements, and project delivery notes |

## Data and model scope

The Fraud Detection Handbook simulator is the primary ML experiment. PaySim is kept as a
separate robustness experiment. Results from these synthetic datasets should not be presented
as evidence of real-bank generalization. Do not commit datasets, generated model artifacts,
MLflow runs, or credentials.

## Documentation

- [Architecture](docs/architecture.md)
- [GKE operations runbook](docs/m5-gke-operations-runbook.md)
- [Requirements traceability](docs/requirements-traceability.md)
- [Open decisions](docs/open-decisions.md)
- [Ownership](docs/ownership.md)
- [Contributing](CONTRIBUTING.md)
