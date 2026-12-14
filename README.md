# PeerLink

**Status:** `Phase 0-14 Complete` · `All 15 Blueprint Phases Delivered`

**PeerLink — Decentralized Peer-to-Peer Communication and Intelligent Network Analytics Platform**

PeerLink is a browser-based peer-to-peer communication and file-sharing application paired with a consent-gated network telemetry, Machine Learning, and research pipeline.

> **Architecture Note:** PeerLink separates the **control plane** (Node.js REST API + authenticated WebSocket signaling) from the **peer data plane** (WebRTC `RTCDataChannel`s over DTLS). Chat messages and files travel directly between browsers whenever network topology permits; `coturn` TURN relays encrypted WebRTC packets only when direct connectivity is blocked.

---

## Features: Implemented vs. Planned

| Area | Status | Details |
| :--- | :--- | :--- |
| **Phase 0 Documentation & ADRs** | **Done** | SRS, SAD, DB Design, Security & Privacy, Research Methodology, UI/UX, Dev/Test Plan, `AGENTS.md` |
| **Phase 1 Repo & Shell** | **Done** | Monorepo (`apps/web`, `apps/signaling-server`, `packages/shared-types`), Prisma schema, Python `venv`, `/health` check, CI workflow |
| **Accounts & Peer IDs (`PL-XXXX-XXXX`)** | **Done** | Registration, Argon2id login, `HttpOnly` sessions, QR invitations, ECDSA P-256 public keys, Contacts |
| **WebSocket Signaling & Presence** | **Done** | Authenticated `ws` server, Origin/session/rate-limit security, presence, `peer:request/accept/reject`, `rtc:offer/answer/ice`, `peer:close` |
| **WebRTC P2P Engine** | **Done** | Native `RTCPeerConnection`, ICE buffering, `control`/`chat`/`file` DataChannels, `getStats()` route classification, ICE restart |
| **Real-Time Messaging** | **Done** | Versioned `chat.message`/`chat.ack` envelopes, deduplication, offline queue flush, local IndexedDB persistence |
| **Chunked File Transfers & SHA-256** | **Done** | Receiver-approved offers, 30-byte binary framing, 16–64 KB chunks, `bufferedAmount` backpressure, cancellation, 100 MiB cap, SHA-256 verification |
| **LAN + Cross-Network STUN/TURN** | **Done** | Short-lived HMAC `/api/ice-config`, `coturn` templates, Forced TURN Relay mode, offerer ICE restart fallback |
| **Security & Privacy Hardening** | **Done** | ECDSA P-256 `identity.challenge`/`proof` key verification, `/api/privacy/consent` & account deletion, Helmet CSP, log redaction |
| **Intelligence & ML Service** | Done (Phases 9–12) | Telemetry ETL pipeline, EDA notebooks, duration regression & anomaly models (`v1.0.0`), FastAPI service, and Intelligence dashboard integrated |
| **Testing & Optimization** | **Done** (Phase 13) | 37 Vitest + 13 pytest + two-browser Microsoft Edge Playwright WebRTC E2E (`test:e2e`), security/load benchmarks, route lazy-splitting (`-22.3%` entry bundle), and [Phase 13 Report](docs/13-testing-and-optimization-report.md) |
| **Deployment, Dashboards & Release** | **Done** (Phase 14) | Dockerfiles + `docker-compose.yml`, Nginx SPA config, Power BI CSV exporter (`dashboards/`), [Deployment Runbook](docs/deployment/14-deployment-runbook.md), [Research Report](docs/research/14-final-research-report.md), and [Demo & Portfolio Guide](docs/14-demo-and-portfolio-guide.md) |

---

## Technology Stack

- **Frontend:** React, TypeScript (strict), Vite, Tailwind CSS (dark-first UI)
- **Backend / Signaling:** Node.js, TypeScript (strict), Express, `ws`, Zod
- **Database & Local Storage:** PostgreSQL + Prisma ORM (server metadata), IndexedDB (local chat & buffers)
- **Networking:** Native Browser WebRTC (`RTCPeerConnection`, `RTCDataChannel`), STUN/TURN (`coturn`)
- **Data Science & ML:** Python, Pandas, NumPy, Scikit-learn, FastAPI, Jupyter, Power BI
- **Testing:** Vitest, Playwright, pytest, Supertest

---

## Prerequisites

- **Node.js:** v20+ (verified locally on `v26.14.0` / `npm 11.21.3`)
- **PostgreSQL:** 15+ (`psql` 17 installed locally)
- **Python:** 3.11+ (`Python 3.13.17` installed locally)

---

## Local Setup & Commands

1. **Copy environment templates:**
   ```powershell
   Copy-Item .env.example .env
   Copy-Item apps/signaling-server/.env.example apps/signaling-server/.env
   Copy-Item apps/web/.env.example apps/web/.env
   ```
2. **Install Node dependencies:**
   ```powershell
   npm install
   ```
3. **Run development servers:**
   ```powershell
   npm run dev
   ```
4. **Verify quality gates:**
   ```powershell
   npm run lint
   npm run typecheck
   npm test
   npm run build
   ```

---

## Documentation

Full specifications live in [`docs/`](docs/README.md) and engineering rules in [`AGENTS.md`](AGENTS.md).

---

## Screenshots

### Dashboard & Identity QR
![PeerLink Dashboard](docs/screenshots/01-dashboard.png)
![PeerLink My Peer ID & QR Invitation](docs/screenshots/02-my-peer-id-qr.png)

### WebRTC Connection, Real-Time P2P Messaging & SHA-256 File Sharing
![PeerLink Connect to Peer](docs/screenshots/03-connect-webrtc.png)
![PeerLink Real-Time P2P Messages](docs/screenshots/04-p2p-messages.png)
![PeerLink Chunked File Transfers](docs/screenshots/05-file-transfers.png)

### Network Diagnostics & PeerLink Intelligence (ML)
![PeerLink Network Monitor](docs/screenshots/06-network-monitor.png)
![PeerLink Intelligence ML](docs/screenshots/07-intelligence-ml.png)

---

## License

This project is licensed under the **MIT License** — see the [`LICENSE`](LICENSE) file for details.

