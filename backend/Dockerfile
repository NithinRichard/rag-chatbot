FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    DATA_DIR=/app/data \
    HF_HUB_DISABLE_PROGRESS_BARS=1

WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends libgomp1 curl tesseract-ocr poppler-utils \
 && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install -r requirements.txt

# Download embedding weights into the image so runtime uploads do not block on Hugging Face.
ARG EMBED_MODEL_NAME=BAAI/bge-small-en-v1.5
RUN python -c "from fastembed import TextEmbedding; m = TextEmbedding(model_name='${EMBED_MODEL_NAME}'); list(m.embed(['warmup']))"

COPY app ./app
COPY alembic ./alembic
COPY alembic.ini ./alembic.ini
COPY worker_entrypoint.py ./worker_entrypoint.py
COPY scripts ./scripts

RUN mkdir -p /app/data

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=5 \
  CMD curl -fsS http://localhost:8000/api/health || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
