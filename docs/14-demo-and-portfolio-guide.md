# 14 — Live Demonstration, Video Script, & Portfolio Guide

**Project:** PeerLink — Decentralized Peer-to-Peer Communication and Intelligent Network Analytics Platform

---

## 1. Local Full-Stack Launch & Two-Context Demo Walkthrough

1. **Start Services Locally (No PostgreSQL Required for Demo Mode):**
   - Terminal 1 (ML Service): `cd services\ml-service && .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000`
   - Terminal 2 (Signaling & Proxy): `cd apps\signaling-server && $env:PEERLINK_DEV_IN_MEMORY="1" ; node dist/server.js`
   - Terminal 3 (Web UI): `cd apps\web && npm run preview -- --host localhost --port 5173 --strictPort`
2. **Demo Script (2-Minute Portfolio Recording Flow):**
   - **Scene 1 — Two Isolated Windows (`Normal` + `InPrivate/Incognito`):** Register Peer A and Peer B at `http://localhost:5173`. Show unique `PL-XXXX-XXXX` Peer IDs and QR invitation in **My Peer ID**. *(Note: Separate contexts avoid sharing the `HttpOnly` session cookie.)*
   - **Scene 2 — P2P Handshake & Key Verification:** Connect via Peer ID or Trusted Contacts, show `control:open · chat:open · file:open` and `Identity: Key Verified` (ECDSA P-256).
   - **Scene 3 — Real-Time P2P Chat & IndexedDB:** Exchange messages in **Messages** (`Sent` → `Delivered`), reload Peer B, and confirm chat history persists locally with zero server storage.
   - **Scene 4 — Chunked SHA-256 File Transfer:** Send a multi-chunk file in **File Transfers**, accept on Peer B, show live Mbps progress and `SHA-256 Verified`.
   - **Scene 5 — Consent-Gated Telemetry & Intelligence:** Toggle opt-in consent in **Settings**, open **Network Monitor** (`Direct` vs. `Relayed`, RTT), then run **Transfer Duration Estimator** & **Evaluate Latest Session** in **Intelligence** (`GradientBoosting` + `IsolationForest` + rolling rule).

---

## 2. Verified Resume Project Summary

> **PeerLink — Decentralized Peer-to-Peer Communication & Intelligent Network Analytics**  
> *TypeScript, React, Vite, Node.js, Express, `ws`, WebRTC, PostgreSQL/Prisma, Python, Scikit-learn, FastAPI, Playwright*
> - Architected a browser-based P2P messaging and chunked file-transfer platform separating an authenticated WebSocket/REST control plane from DTLS-encrypted WebRTC DataChannels (`control`, `chat`, `file`).
> - Implemented `bufferedAmount` backpressure chunking (`16–64 KB` configurable), SHA-256 byte integrity verification, ECDSA P-256 challenge-response peer identity binding, and IndexedDB local message persistence.
> - Engineered a consent-gated `RTCStatsReport` telemetry ETL pipeline in Python/Pandas, leakage-free `GroupShuffleSplit` regression models (`GradientBoosting`, `RandomForest`, `LinearRegression`) benchmarked honestly against a deterministic throughput baseline, and rolling-rule + `IsolationForest` advisory anomaly detection served via FastAPI.
> - Hardened OWASP WebSocket controls (Origin validation, `64 KiB` payload limits, sliding-window rate limits) and verified end-to-end across Vitest (`37` tests), `pytest` (`13` tests), and automated two-browser Microsoft Edge Playwright E2E testing.

---

## 3. Technical Interview Talking Points (Verified Against Implementation)

- **Why keep signaling and chat separate?** The Node.js `ws` server coordinates presence, authorization, SDP offer/answer, and ICE candidates, keeping message bodies and binary files off application servers and inside browser-to-browser DTLS DataChannels.
- **What race condition did WebRTC E2E testing reveal?** Sending `file.complete` over the `control` DataChannel immediately after queueing the final `file` chunk allowed `file.complete` to arrive first over independent SCTP streams; deferring verification until both `file.complete` and all expected bytes arrive eliminated premature failures (`TransferEngine.ts`).
- **How did you prevent ML data leakage?** `assert_no_feature_leakage()` forbids post-hoc columns (`average_throughput_bps`, `duration_seconds`), `GroupShuffleSplit` isolates entire `experiment_id` sessions, and the model card reports `beats_baseline: false` transparently when simple throughput division wins on small clean synthetic samples.
