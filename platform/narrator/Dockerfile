# syntax=docker/dockerfile:1.7
# The lesson video narrator (server.py): Kokoro text to speech on the CPU. About 650 MB with the model; it needs no
# network at runtime. Behind a TLS-inspecting proxy, pass its CA as the extra_ca build secret (see compose.yaml).

ARG PYTHON_IMAGE=python:3.12.13-slim-trixie

# --- Model files: downloaded and checksum-verified in their own stage --------------------------------------------
# Kept apart from the Python packages, so a requirements change does not download the ~120 MB model again, and
# both download at the same time.
FROM ${PYTHON_IMAGE} AS models
ARG KOKORO_RELEASE=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0
# sha256 of the model files, so a changed download fails the build instead of changing the voice.
ARG MODEL_SHA256=6e742170d309016e5891a994e1ce1559c702a2ccd0075e67ef7157974f6406cb
ARG VOICES_SHA256=bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d
RUN --mount=type=secret,id=extra_ca,required=false \
    --mount=type=tmpfs,target=/tmp \
    set -e; \
    if [ -s /run/secrets/extra_ca ]; then cat /etc/ssl/certs/ca-certificates.crt /run/secrets/extra_ca > /tmp/ca.pem; export SSL_CERT_FILE=/tmp/ca.pem; fi; \
    mkdir -p /models; \
    python - "$KOKORO_RELEASE" "$MODEL_SHA256" "$VOICES_SHA256" <<'PY'
import hashlib, shutil, sys, time, urllib.request
base, model_sha, voices_sha = sys.argv[1:4]
for name, want in (("kokoro-v1.0.int8.onnx", model_sha), ("voices-v1.0.bin", voices_sha)):
    path = f"/models/{name}"
    for attempt in range(5):
        try:
            # Streamed to disk, so the build does not hold the whole model in memory.
            with urllib.request.urlopen(f"{base}/{name}", timeout=300) as response, open(path, "wb") as out:
                shutil.copyfileobj(response, out, 1 << 20)
            break
        except Exception as err:
            if attempt == 4: raise
            print(f"download {name} failed ({err}), retrying", flush=True); time.sleep(10 * (attempt + 1))
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            digest.update(chunk)
    if digest.hexdigest() != want: sys.exit(f"{name}: sha256 {digest.hexdigest()}, expected {want}")
PY

# --- Runtime -------------------------------------------------------------------------------------------------------
FROM ${PYTHON_IMAGE}
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
# pip keeps downloaded wheels in a cache mount (outside the image), so a rebuild does not fetch onnxruntime again.
# The proxy CA lives on a tmpfs: it never lands in a layer.
RUN --mount=type=secret,id=extra_ca,required=false \
    --mount=type=cache,id=narrator-pip,target=/root/.cache/pip \
    --mount=type=tmpfs,target=/tmp \
    set -e; \
    if [ -s /run/secrets/extra_ca ]; then cat /etc/ssl/certs/ca-certificates.crt /run/secrets/extra_ca > /tmp/ca.pem; export PIP_CERT=/tmp/ca.pem SSL_CERT_FILE=/tmp/ca.pem; fi; \
    for n in 1 2 3; do pip install --retries 5 -r requirements.txt && break; [ "$n" = 3 ] && exit 1; sleep $((n * 15)); done; \
    useradd --uid 1000 --create-home --shell /usr/sbin/nologin narrator
COPY --from=models /models /models
COPY server.py .
USER narrator
EXPOSE 8880
# Checked every 2 s while the model loads, then every 30 s (each check starts a Python process).
HEALTHCHECK --interval=30s --timeout=3s --start-period=180s --start-interval=2s --retries=3 \
  CMD ["python", "-c", "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8880/health', timeout=2).status == 200 else 1)"]
CMD ["python", "server.py"]
