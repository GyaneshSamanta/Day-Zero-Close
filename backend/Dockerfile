# Build with backend/ as the context. Only the private application is started.
FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    DZC_HOSTED=true DZC_DEMO_AUTH=false DZC_ALLOW_INFERENCE=false \
    DZC_SHADOW_READS=false DZC_AWS_READS_APPROVED=false AWS_REGION=us-east-1
WORKDIR /service
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates poppler-utils tesseract-ocr tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./backend/requirements.txt
RUN python -m pip install --no-cache-dir -r backend/requirements.txt
COPY __init__.py ./backend/
COPY app/ ./backend/app/
RUN mkdir -p /var/lib/dzc && chown 10001:10001 /var/lib/dzc && chmod 700 /var/lib/dzc
USER 10001:10001
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=4s --start-period=15s --retries=3 \
  CMD ["python","-c","import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health',timeout=2).close()"]
CMD ["python","-m","uvicorn","backend.app.hosted:app","--host","0.0.0.0","--port","8000","--workers","1","--no-access-log","--no-proxy-headers"]
