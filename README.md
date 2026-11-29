# TZChat - Connect. Chat. Share.

## Task Overview (CodeAlpha Full Stack Development Internship - Task 2)
**Create a mini social media app.**

### Core Requirements Implemented First
- **User Profiles:** Registration, JWT authentication, editable bios, profile pictures, cover photos, profile view counters, and privacy controls.
- **Posts & Comments:** Create, view, filter, and delete text, photo, and video posts (Public, Friends, Followers, or Private) with nested comment replies.
- **Like / Follow System:** Post likes, independent Followers (with optional approval), and Mutual Friends requests.
- **Frontend:** HTML, CSS, JavaScript (built with React + Vite).
- **Backend:** Django (Django REST Framework + Django Channels).
- **Database:** PostgreSQL storing `users`, `posts`, `comments`, `likes`, `followers`, `friends`, `conversations`, `messages`, `groups`, `notifications`, and `privacy` records.

## Live Deployment
- **Live Frontend (Vercel):** https://tzchat-theta.vercel.app
- **Live Backend API (Render):** https://tzchat-backend.onrender.com
- **Live API Docs (Swagger UI):** https://tzchat-backend.onrender.com/api/docs/

## Extended Production Features
- **Light & Dark Mode:** Instant theme switcher in the top navbar and Settings, persisted in `localStorage`.
- **Real-Time Private & Group Messaging:** Django Channels WebSockets, cursor pagination with scroll preservation, typing indicators, live delivery/read receipts, message editing, replies, `@mentions`, emoji reactions, 120+ emojis, stickers, animated GIFs, contact sharing, and WhatsApp-style group management with invite links.
- **HD Audio & Video Calling (WebRTC):** 1-to-1 and multi-member group calls, `+ Add Member` during active calls, live outgoing video filters (including `Ice`, `Warm`, `Cool`, `B&W`, `Vivid`, `Vintage`, `Golden`), front/back camera switching, online `Ringing...` vs offline `Calling...` indicators, custom ringtones, and persistent Picture-in-Picture (`Minimize`) multitasking.
- **Fast & Secure Media / Document Sharing:** Client-side image compression, Direct Signed Browser-to-Cloudinary uploads with live 0-100% progress & retry, live Camera capture modal with filters, voice note recording, and authenticated signed backend proxy for private PDF, Word, Excel, PowerPoint, and ZIP files.
- **Offline Support & Push Notifications:** PWA Service Worker (`sw.js`), IndexedDB offline chat cache & automatic duplicate-free outbox sync, real-time Notification WebSocket, and server-side VAPID Web Push (`pywebpush`) for browser-closed Android/Desktop notifications.
- **Security & Privacy:** On-device Web Crypto encryption (ECDH P-256 + HKDF-SHA256 + AES-GCM-256) for private chats, granular privacy settings, phone-number friend discovery, message requests, user blocking, RBAC Admin Portal, and immutable Audit Logs.

## Technology Stack
- **Frontend:** HTML5, CSS3, JavaScript (React, Vite, PWA Service Worker, IndexedDB, WebRTC, Web Crypto API)
- **Backend:** Python 3.12, Django 5.1, Django REST Framework, Django Channels (Daphne), Simple JWT, `drf-spectacular`, Pillow, Cloudinary, `pywebpush`, WhiteNoise
- **Database:** PostgreSQL
- **Hosting:** Vercel (Frontend), Render (Backend + PostgreSQL), Cloudinary (Cloud Media)

## Backend Setup & Running Instructions
```bash
cd backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# Edit .env with SECRET_KEY, PostgreSQL DB_PASSWORD, and optional CLOUDINARY_URL / VAPID keys
python manage.py migrate
python manage.py createsuperuser
daphne -b 0.0.0.0 -p 8000 config.asgi:application
```

## Frontend Setup & Running Instructions
```bash
cd frontend
npm install
npm run dev
```

## API Documentation
- Swagger UI: `http://127.0.0.1:8000/api/docs/`
- ReDoc: `http://127.0.0.1:8000/api/redoc/`
- OpenAPI Schema: `http://127.0.0.1:8000/api/schema/`

## Running Backend Tests
```bash
cd backend
source venv/bin/activate
python manage.py test
```
