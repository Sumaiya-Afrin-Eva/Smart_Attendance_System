# Stage 1: Build the React frontend
FROM node:20-slim AS frontend-builder

WORKDIR /app/frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./

# Optional build-time variables for Vite (pass via HF Space Variables if needed)
ARG VITE_GOOGLE_CLIENT_ID=""
ARG VITE_API_URL=""
ARG VITE_ANDROID_APK_URL=""
ENV VITE_GOOGLE_CLIENT_ID=${VITE_GOOGLE_CLIENT_ID}
ENV VITE_API_URL=${VITE_API_URL}
ENV VITE_ANDROID_APK_URL=${VITE_ANDROID_APK_URL}

RUN npm run build


# Stage 2: FastAPI + AI Face Recognition Runtime (Hugging Face Spaces compatible)
FROM python:3.11-slim

# System libraries required by OpenCV, MediaPipe, and InsightFace (g++ for Cython build)
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libgl1 \
    libglib2.0-0 \
    libsm6 \
    libxext6 \
    libxrender1 \
    libgomp1 \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Hugging Face Spaces runs containers as UID 1000
RUN useradd -m -u 1000 user

WORKDIR /app

COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir -r /app/backend/requirements.txt

COPY backend/ /app/backend/
COPY picture/ /app/picture/
COPY --from=frontend-builder /app/frontend/dist /app/frontend/dist

RUN mkdir -p /app/backend/storage /app/picture /home/user/.insightface \
    && chown -R user:user /app /home/user

USER user

ENV HOME=/home/user \
    PYTHONUNBUFFERED=1 \
    MPLCONFIGDIR=/tmp \
    FRONTEND_DIST_DIR=/app/frontend/dist \
    FRONTEND_ORIGINS=*

# Pre-download InsightFace buffalo_l model so Space startup is fast and reliable
RUN python -c "from insightface.app import FaceAnalysis; app = FaceAnalysis(name='buffalo_l', providers=['CPUExecutionProvider']); app.prepare(ctx_id=-1, det_size=(640, 640))"

WORKDIR /app/backend

EXPOSE 7860

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "7860"]
