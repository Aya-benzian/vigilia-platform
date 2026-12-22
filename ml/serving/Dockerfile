# Stage 1: Build wheels
FROM python:3.12.16-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2 AS builder
WORKDIR /app
COPY requirements.lock.txt .
RUN pip wheel --no-cache-dir --wheel-dir /app/wheels -r requirements.lock.txt

# Stage 2: Run
FROM python:3.12.16-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2
WORKDIR /app

RUN apt-get update && \
    apt-get install -y --no-install-recommends libgomp1=12.2.0-14+deb12u1 && \
    rm -rf /var/lib/apt/lists/*

# Create non-root user
RUN addgroup --system appgroup && adduser --system --group appuser

COPY --from=builder /app/wheels /wheels
RUN pip install --no-cache-dir --no-index --no-deps /wheels/*.whl && \
    rm -rf /wheels

COPY . .
RUN chown -R appuser:appgroup /app

USER appuser
EXPOSE 8000

# Compose checks readiness; retain a container-local liveness probe for runtimes
# that do not define a separate readiness probe.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health/live')" || exit 1

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
