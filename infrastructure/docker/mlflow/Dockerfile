FROM python:3.12-slim-bookworm

# Keep the model runtime aligned with ml/training/requirements.txt so registered
# sklearn and XGBoost artifacts deserialize with the same library versions.
ARG SECURITY_REFRESH=0
RUN apt-get update && \
    echo "OS package refresh ${SECURITY_REFRESH}" && \
    apt-get upgrade -y --no-install-recommends && \
    apt-get install -y --no-install-recommends libgomp1 && \
    rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir \
    mlflow==3.17.0 \
    'psycopg[binary]' \
    numpy==2.5.3 \
    scikit-learn==1.9.1 \
    xgboost==3.4.1

# Create dedicated non-root user and persistent artifact directory for DevSecOps compliance
RUN groupadd --system --gid 101 mlflow && useradd --system --uid 101 --gid 101 mlflow && \
    mkdir -p /mlflow/artifacts && \
    chown -R mlflow:mlflow /mlflow

USER mlflow
WORKDIR /mlflow

EXPOSE 5000
