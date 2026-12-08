# Smart Attendance System (KUET)

> **CSE 3200: System Development Project** — Department of Computer Science and Engineering, Khulna University of Engineering & Technology (KUET)

A full-stack, multi-department **Smart Attendance System** combining contactless deep-learning facial recognition (**InsightFace SCRFD + ArcFace 512-d**), real-time anti-spoofing (**MediaPipe BlazeFace + Face Mesh EAR/motion liveness**), a **KUET-branded Android companion app** for device-bound 30-second signed QR fallback, and a **five-role React + FastAPI web portal** with routine-aware attendance sheets and one-time class rescheduling.

---

## Key Features

- **Department-Scoped Biometric Kiosk (`/kiosk/cse`, `/kiosk/eee`)**
  - Multi-scale face detection (**InsightFace SCRFD `det_10g`**) and **512-dimensional ArcFace (`w600k_r50`)** cosine similarity matching with two-tier SHA-256 and file `mtime` embedding caching.
  - Real-time liveness verification (**MediaPipe Face Mesh**) tracking adaptive **Eye Aspect Ratio (EAR)** blinks and normalized nose-tip head movement, paired with single-use liveness embedding binding (`live_similarity >= 0.45`) to block photo/screen spoofing and blink-and-swap attacks.
  - Strictly enforces department boundaries (CSE kiosks reject EEE students and vice versa) and resolves the matched student's exact active class and instructor.
- **Signed Dynamic QR Fallback (Android Mobile App)**
  - Native Android app (Java, Material 3, Google Sign-In, ZXing Core) branded with the official KUET emblem.
  - Binds each student account to a physical `device_id` and generates **HS256-signed, single-use JWT QR codes** that rotate every **30 seconds** (`consumed_attendance_qr` prevents replay).
  - Direct APK download via the **Download App** button on the Student Dashboard.
- **Five-Role Web Management Portal**
  - Dedicated dashboards for **Super Admin**, **Department System Admin**, **Department Student Admin**, **Faculty Member**, and **Student**.
  - **Multi-tab session isolation** via `sessionStorage` so Admin, Teacher, and Student dashboards can run concurrently in separate browser tabs without token conflicts.
  - Guided **5-angle student biometric enrollment** (`look_straight`, `turn_left`, `turn_right`, `tilt_up`, `tilt_down`) with BlazeFace single-face validation and latched liveness state.
- **Routine & One-Time Rescheduling Engine**
  - Bulk CSV/Excel import for weekly routines, student rosters, and course assignments.
  - **One-time date-specific class rescheduling**: teachers submit reschedule requests, department admins run conflict checks and approve, and both the kiosk window and roll-wise attendance sheets update strictly for that target date without altering future weeks.
  - **Printable PDF Routines** formatted in clean Times New Roman (`12pt`) with dynamic row heights.

---

## System Architecture

```mermaid
flowchart TD
    subgraph Clients["Client Applications"]
        Web["React 19 Web Portal\n(Super Admin / System Admin / Student Admin / Teacher / Student)\nTab-Isolated sessionStorage"]
        Kiosk["Classroom Browser Kiosk\n(/kiosk/cse, /kiosk/eee)\nWebcam + QR Decoder + Voice"]
        Android["Native Android App\n(Java + Material 3 + ZXing)\nDevice-Bound 30s Signed QR"]
    end

    subgraph Backend["FastAPI Backend (Python 3 / Uvicorn)"]
        Auth["Auth & RBAC Router\n(JWT HS256, Google OAuth, bcrypt)"]
        Academic["Courses, Students & Routine Routers\n(Bulk Import, Reschedule Approval, PDF Export)"]
        FaceRouter["Face & Kiosk Router\n(Thread-Safe Session Lock, Class Resolution)"]

        subgraph Vision["Biometric & Liveness Engine (FaceService)"]
            Blaze["MediaPipe BlazeFace\nSingle-Face Validation"]
            Mesh["MediaPipe Face Mesh\nAdaptive EAR Blink + Motion Liveness"]
            SCRFD["InsightFace SCRFD (det_10g)\nFace Detection & 5-Point Alignment"]
            ArcFace["InsightFace ArcFace (w600k_r50)\n512-d L2 Embedding + LRU Cache"]
        end
    end

    subgraph Storage["Persistence Layer"]
        DB[("SQLite / PostgreSQL\n(SQLAlchemy 2.0 ORM)\nUsers, Rosters, Routines, Sessions,\nAttendance, Consumed QR Nonces")]
        Photos["Department Photo Store\n(picture/CSE/, picture/EEE/)"]
    end

    Web -->|REST + Bearer JWT| Auth
    Web -->|REST + Bearer JWT| Academic
    Web -->|5-Angle Enrollment| Blaze
    Android -->|Google Sign-In + 30s QR Token| Auth
    Kiosk -->|Liveness Poll| FaceRouter
    Kiosk -->|Face Scan / QR Scan| FaceRouter

    FaceRouter --> Mesh
    FaceRouter --> SCRFD
    SCRFD --> ArcFace
    Auth --> DB
    Academic --> DB
    FaceRouter --> DB
    ArcFace --> Photos
```

### Biometric Verification & QR Fallback Flow

```mermaid
sequenceDiagram
    participant S as Student
    participant K as Classroom Kiosk
    participant API as FastAPI Backend
    participant ML as MediaPipe + InsightFace
    participant DB as Database

    S->>K: Looks at camera (blinks & moves head)
    K->>API: POST /api/face/kiosk/liveness (frame)
    API->>ML: MediaPipe Face Mesh (EAR + Nose Motion)
    ML-->>API: liveness=true + cached live_embedding (8s TTL)
    API-->>K: Live human verified

    K->>API: POST /api/face/kiosk/scan (640px frame)
    API->>ML: Consume live_embedding & extract SCRFD+ArcFace 512-d
    ML-->>API: Cosine similarity across department gallery

    alt Similarity >= 0.48 & Live Consistency >= 0.45
        API->>DB: Resolve active/rescheduled class & mark Present/Late
        API-->>K: Face Recognized (5s green banner)
    else Face Not Recognized
        API-->>K: Switch to QR Fallback (3s auto-reset)
        S->>K: Shows 30s Signed QR from Android App
        K->>API: POST /api/face/kiosk/qr-scan (JWT token)
        API->>DB: Verify HS256, expiry, single-use jti & mark Attendance
        API-->>K: QR Verified & Attendance Recorded
    end
```

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Backend API** | Python 3, FastAPI, Uvicorn, Pydantic v2, SQLAlchemy 2.0 |
| **Database** | SQLite (WAL mode) / PostgreSQL |
| **Computer Vision** | InsightFace (`buffalo_l`: SCRFD `det_10g` + ArcFace `w600k_r50`), ONNX Runtime, MediaPipe (BlazeFace & Face Mesh), OpenCV, NumPy |
| **Web Frontend** | React 19, Vite 8, Tailwind CSS v4, TanStack React Query, Axios, Recharts, `@zxing/browser` |
| **Android Client** | Native Android (Java, Material Design 3, ZXing Core, Google Sign-In, Firebase) |
| **Security & Reports** | PyJWT (HS256), bcrypt, Matplotlib PDF export, Pandas, OpenPyXL |

---

## Project Structure

```text
Smart_Attendance_System/
├── app/                          # Native Android app (Java, Material 3, KUET branding)
├── backend/
│   ├── app/
│   │   ├── main.py               # FastAPI app entry point
│   │   ├── models.py             # SQLAlchemy ORM models (14+ tables)
│   │   ├── database.py           # Engine & session configuration
│   │   ├── schedule_utils.py     # Routine & one-time reschedule helpers
│   │   ├── routers/              # auth.py, courses.py, face.py, routine.py, students.py, devices.py
│   │   └── services/
│   │       └── face_service.py   # SCRFD, ArcFace, BlazeFace, Face Mesh liveness & caching
│   ├── tests/                    # Pytest unit & integration tests
│   ├── requirements.txt
│   └── run_for_phone.bat         # Starts backend bound to 0.0.0.0:8000 for mobile testing
├── frontend/
│   ├── public/downloads/         # Hosted smart-attendance.apk for Student Dashboard download
│   └── src/
│       ├── context/AuthContext.jsx   # Tab-isolated sessionStorage auth
│       ├── lib/api.js                # Axios client & interceptors
│       └── pages/                    # admin/, teacher/, student/, biometrics/FaceLab.jsx
├── picture/                      # Department-scoped student photo galleries (CSE/, EEE/)
├── gradle.properties             # Android API_BASE_URL configuration
└── README.md
```

---

## Local Setup & Running

### 1. Backend (FastAPI)

```powershell
cd backend
python -m venv venv
.\venv\Scripts\activate
pip install -r requirements.txt
```

Create `backend/.env` from `backend/.env.example` (set `JWT_SECRET`, `ADMIN_ACCESS_CODE`, `GOOGLE_CLIENT_ID`, etc.), then start the server:

```powershell
# Standard local development
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

# Or for Android phone access on the same Wi-Fi (binds to 0.0.0.0:8000)
.\run_for_phone.bat
```

### 2. Frontend (React + Vite)

```powershell
cd frontend
npm install
npm run dev
```

- **Web Portal:** `http://localhost:5173`
- **CSE Classroom Kiosk:** `http://localhost:5173/kiosk/cse`
- **EEE Classroom Kiosk:** `http://localhost:5173/kiosk/eee`

### 3. Android Companion App

1. Open the root project in **Android Studio**.
2. Set your backend URL in `gradle.properties`:
   ```properties
   attendanceApiBaseUrl=http://<YOUR_PC_WIFI_IP>:8000/api/
   ```
3. Sync Gradle and run on a physical Android device or emulator.

### 4. Running Tests & Production Build

```powershell
# Backend liveness & biometric cache unit tests
cd backend
.\venv\Scripts\python.exe -m pytest tests/test_face_liveness.py

# Frontend production build
cd frontend
npm run build
```

---

## Core API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/auth/login` | Email/password (+ admin access code) JWT authentication |
| `POST` | `/api/auth/google` | Student Google OAuth login & onboarding check |
| `POST` | `/api/students/me/face-check` | Real-time MediaPipe liveness check during enrollment |
| `POST` | `/api/students/me/face-samples` | BlazeFace validation & 5-angle face registration |
| `POST` | `/api/face/kiosk/open` | Opens/reuses active session and warms gallery cache |
| `POST` | `/api/face/kiosk/liveness` | EAR blink + head-motion verification |
| `POST` | `/api/face/kiosk/scan` | Consumes liveness, runs SCRFD + ArcFace match, marks attendance |
| `POST` | `/api/face/kiosk/qr-scan` | Verifies 30s HS256 JWT QR token & prevents replay |
| `POST` | `/api/teacher/schedule-change-requests` | Submits date-specific one-time class reschedule request |
| `PATCH` | `/api/admin/schedule-change-requests/{id}` | Conflict-checks, approves, and syncs session timestamps |
| `GET` | `/api/teacher/attendance-sheets` | Roll-wise attendance sheets for assigned courses |
| `GET` | `/api/teacher/routine/download-pdf` | Generates formatted Times New Roman (`12pt`) faculty routine PDF |

---

## Team & Supervision

- **Authors:**
  - **Tanha Islam Sinthi** — Roll: `2207023`
  - **Sumaiya Afrin Eva** — Roll: `2207039`
- **Supervisor:** **Dr. Sk. Md. Masudul Ahsan**, Professor, Department of Computer Science and Engineering, KUET
- **Institution:** Department of Computer Science and Engineering, Khulna University of Engineering & Technology (KUET), Khulna 9203, Bangladesh
