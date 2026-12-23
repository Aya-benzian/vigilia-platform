#!/bin/bash
set -euo pipefail

# The official Postgres image runs this once against a newly initialized
# data directory. Use psql variables plus format() so secret characters are
# quoted as SQL literals rather than interpolated into the command text.
psql -v ON_ERROR_STOP=1 \
  -v mlflow_user="$MLFLOW_DB_USER" \
  -v mlflow_password="$MLFLOW_DB_PASSWORD" \
  -v mlflow_database="$MLFLOW_DB_NAME" \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" <<'EOSQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'mlflow_user', :'mlflow_password')
WHERE NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = :'mlflow_user')
\gexec

SELECT format('CREATE DATABASE %I OWNER %I', :'mlflow_database', :'mlflow_user')
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'mlflow_database')
\gexec

SELECT format('GRANT ALL PRIVILEGES ON DATABASE %I TO %I', :'mlflow_database', :'mlflow_user')
\gexec
EOSQL
