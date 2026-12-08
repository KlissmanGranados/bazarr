# Stage 1: Build the React frontend bundle
FROM node:24-alpine AS frontend-builder

WORKDIR /frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
RUN npm run build


# Stage 2: Runtime Bazarr image with Python, FFmpeg, FFprobe, MediaInfo, and built UI
FROM alpine:3.22

RUN \
  apk add --no-cache --virtual=build-dependencies \
    build-base \
    cargo \
    libffi-dev \
    libpq-dev \
    libxml2-dev \
    libxslt-dev \
    python3-dev && \
  apk add --no-cache \
    bash \
    curl \
    ffmpeg \
    libpq \
    libxml2 \
    libxslt \
    mediainfo \
    p7zip \
    py3-pip \
    python3 \
    su-exec \
    tzdata && \
  mkdir -p /app/bazarr/bin /config

WORKDIR /app/bazarr/bin

COPY requirements.txt postgres-requirements.txt ./

RUN \
  pip install --break-system-packages -U --no-cache-dir \
    --find-links https://wheel-index.linuxserver.io/alpine-3.22/ \
    -r requirements.txt \
    -r postgres-requirements.txt && \
  apk del build-dependencies

COPY bazarr.py ./
COPY libs ./libs
COPY custom_libs ./custom_libs
COPY bazarr ./bazarr
COPY migrations ./migrations
COPY --from=frontend-builder /frontend/build ./frontend/build
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

RUN chmod +x /usr/local/bin/docker-entrypoint.sh

ENV \
  BAZARR_VERSION="custom" \
  SZ_USER_AGENT="Bazarr/custom" \
  PYTHONUNBUFFERED=1 \
  PYTHONPATH="/app/bazarr/bin/custom_libs:/app/bazarr/bin/libs:/app/bazarr/bin/bazarr:/app/bazarr/bin"

EXPOSE 6767

VOLUME ["/config"]

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD curl -fsS http://localhost:6767/api/system/ping || exit 1

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["python3", "bazarr.py", "--no-update", "--config", "/config"]
