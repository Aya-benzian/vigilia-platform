FROM python:3.12.16-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2 AS builder
WORKDIR /tmp/build
COPY requirements.lock.txt .
RUN pip wheel --no-cache-dir --wheel-dir /tmp/wheels -r requirements.lock.txt

FROM python:3.12.16-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2

# Keep the model runtime aligned with ml/training/requirements.txt so registered
# sklearn and XGBoost artifacts deserialize with the same library versions.
RUN apt-get update && \
    apt-get install -y --no-install-recommends libgomp1=12.2.0-14+deb12u1 && \
    rm -rf /var/lib/apt/lists/*

COPY --from=builder /tmp/wheels /tmp/wheels
RUN pip install --no-cache-dir --no-index --no-deps /tmp/wheels/*.whl && \
    rm -rf /tmp/wheels

# Create dedicated non-root user and persistent artifact directory for DevSecOps compliance
RUN groupadd --system --gid 101 mlflow && useradd --system --uid 101 --gid 101 mlflow && \
    mkdir -p /mlflow/artifacts && \
    chown -R mlflow:mlflow /mlflow

USER mlflow
WORKDIR /mlflow

EXPOSE 5000
