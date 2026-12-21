# Backend integration audit fixes

Updated: 2026-12-21

## Changes

- The synthetic customer seed is now additive and idempotent. It has no `DELETE` statements and uses targetless `ON CONFLICT DO NOTHING`, including for review decisions after migration V6. It preserves system users and `TECHSTORE_DEMO`.
- `db-seed` is now behind the explicit `demo-seed` Compose profile and waits for Auth, Customer, Transaction, and Risk health checks. SQL errors are fatal. Run it with `docker compose --profile demo-seed run --rm db-seed`.
- The destructive reset is isolated in `scripts/dev/reset_customer_synthetic_data.sql`. It is not mounted by Compose, requires `vigilia.allow_destructive_reset=yes`, and preserves `customer@vigilia.ma` and `TECHSTORE_DEMO`.
- Auth resolves Notification through `notification-service` by default, with `NOTIFICATION_SERVICE_URL` available for overrides.
- The ML client validates response correlation, feature spec, required metadata, probability/uncertainty ranges, and conformal fields. Invalid responses take the existing safe `PENDING_REVIEW` path.
- Conformal empty/multi-class sets open review; a singleton `FRAUD` set rejects; singleton `LEGITIMATE` continues through the existing business policy thresholds.
- Migration V11 materializes the existing Backend baseline for Purchase and Transfer (approve 0.30, reject 0.70, uncertainty 0.50). Existing active policies are left unchanged. Training statistical thresholds are not copied into business policy.
- Prediction, explanation, and connection timeouts have separate environment settings. Both read timeouts default to 1,500 ms; Serving latency measurements are still needed before changing the explanation value.
- Transfer feature tests cover cold start, new/known recipient, zero balance, partial/total drain, and cent precision. Purchase now has an explicit cents-preservation test.

## Verification

- `mvn -f backend/risk-management-service/pom.xml test` — 125 tests passed, 0 failures/errors.
- `mvn -f backend/auth-service/pom.xml test` — 41 tests passed, 0 failures/errors.
- PostgreSQL 16 disposable database: applied all Auth, Customer, Transaction, and Risk migrations including V11; ran the seed twice. Counts stayed at 50 customers, 2,018 transactions, and 18 review decisions. `customer@vigilia.ma` and `TECHSTORE_DEMO` remained present.
- PostgreSQL reset check: without opt-in, the reset was rejected. With explicit opt-in, it removed demo rows while preserving the two system records; the seed then ran again successfully.
- `docker compose config --quiet` passed.
- `docker compose build auth-service risk-management-service` passed.
- `git diff --check` passed.

The PostgreSQL check exercised the SQL and migration behavior directly. A full live Backend-to-Serving E2E run and cold-start SHAP latency measurement remain dependent on the Serving runtime and its measurements.
