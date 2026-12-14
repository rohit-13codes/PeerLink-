# 07 — Development and Testing Plan

**Project:** PeerLink — Decentralized Peer-to-Peer Communication and Intelligent Network Analytics Platform  
**Phase:** Phase 0 (Planning & Documentation)  
**Version:** 1.0  

---

## 1. Execution Strategy and Incremental Rule

PeerLink will be built strictly **phase by phase (Phases 0–14)**.
- Do **not** scaffold all future directories or write speculative ML pipelines before the core P2P product works.
- **Primary Early Milestone (End of Phase 6):** Two separate computers successfully exchange a real-time P2P text message and a chunked, SHA-256-verified file over WebRTC DataChannels.
- Each phase ends with explicit **Gate Acceptance Criteria**; only proceed once verified.

---

## 2. GitHub Workflow and Repository Discipline

- **Branching Model:**
  - `main`: Always buildable, tested, and matches verified phase milestones.
  - `phase/<number>-<short-name>` or `feat/<scope>`: Active development branches merged via clean PRs or fast-forward/squash commits.
- **Commit Hygiene:** Conventional prefixes (`docs:`, `feat:`, `fix:`, `test:`, `chore:`, `ml:`).
- **Secrets & Data Hygiene:**
  - Never commit `.env`, TURN shared secrets, database credentials, or private raw telemetry exports (`data/raw/`).
  - Commit `.env.example` templates and anonymized `data/sample/` fixtures only.

---

## 3. 15-Phase Roadmap and Acceptance Gates

| Phase | Title | Target Month | Gate Acceptance Criteria |
| :--- | :--- | :--- | :--- |
| **0** | Planning and Documentation | Month 1 | All 7 Phase 0 documents completed and reviewed. |
| **1** | Development Environment & Setup | Month 1 | Monorepo initialized (`apps/web`, `apps/signaling-server`, PostgreSQL, Python venv); frontend opens in browser and backend `/health` returns `200 OK`. |
| **2** | User Accounts & PeerLink Identity | Month 1 | Two users can register, log in, maintain sessions, view unique `PL-XXXX-XXXX` IDs, generate QR invites, and register public identity keys. |
| **3** | Signaling Server | Month 1 | Authenticated WebSocket (`ws`) tracks presence, validates `peer:request` / `peer:accept` / `peer:reject`, and relays `rtc:offer`, `rtc:answer`, `rtc:ice` only between authorized peers. |
| **4** | WebRTC Connection Engine | Month 1 | Two separate computers establish a real `RTCPeerConnection` with `control`, `chat`, and `file` DataChannels and handle ICE failure/reconnection. |
| **5** | Real-Time Messaging | Month 2 | Users exchange `chat.message` and `chat.ack` over `chat` DataChannel with local IndexedDB history and zero server message storage. |
| **6** | File Sharing | Month 2 | Receiver approves `file.offer`; sender streams 16–64 KB chunks with `bufferedAmount` backpressure; cancellation works; SHA-256 verifies integrity (up to 100 MB MVP cap). |
| **7** | LAN and Internet Support | Month 2 | Verified on same Wi-Fi (direct), mobile hotspot, and cross-network internet via deployed `coturn` STUN/TURN with short-lived credentials and route detection. |
| **8** | Security and Privacy | Month 3 | HTTPS/WSS verified, OWASP WebSocket controls (auth, `Origin` check, size limits, rate limits), expiring invitations, sanitized filenames, opt-in telemetry consent enforced. |
| **9** | Telemetry and Data Engineering | Month 3 | `getStats()` collector and Python ingestion pipeline capture valid anonymized `transfer_sessions` and `network_telemetry` time-series datasets. |
| **10** | Exploratory Data Analysis | Month 3–4 | Reproducible Jupyter notebooks (`01`–`03`) complete data cleaning, missing-value handling, Direct vs. Relay, LAN vs. Internet, and browser comparisons. |
| **11** | Machine Learning Development | Month 4 | Group-split (by `experiment_session`) models trained (`Linear`, `Random Forest`, `Gradient Boosting`, `Isolation Forest`); duration model benchmarked against mathematical baseline. |
| **12** | PeerLink Intelligence Integration | Month 4 | FastAPI `/predict/duration` and `/detect/anomaly` endpoints integrated into PeerLink UI with model version metadata and advisory alerts. |
| **13** | Complete Testing & Optimization | Month 5 | Unit (`Vitest`, `pytest`), integration, Playwright E2E, two-computer cross-network, tampered-file, load, and security tests pass with documented limitations. |
| **14** | Deployment, Docs & Research | Month 6 | Production deployment (Frontend + Node.js WSS + PostgreSQL + Linux VPS `coturn` + Python FastAPI), final research report, Power BI dashboard, demo video, and resume bullets. |

---

## 4. Testing Strategy and Toolchain

### 4.1 Testing Tools
- **Vitest:** Unit tests for `messaging-protocol`, `transfer-engine` chunking/backpressure, and React UI hooks/components.
- **pytest:** Unit and pipeline tests for Python cleaning, feature engineering, baseline vs. ML evaluation, and FastAPI endpoints.
- **Playwright:** Automated two-context browser E2E tests (signaling handshake, chat delivery, file transfer, cancellation, consent enforcement).
- **Postman / Supertest:** REST API authentication, contacts, invitation expiry, and telemetry validation tests.
- **Wireshark:** Packet-level verification confirming direct local P2P UDP/DTLS traffic vs. TURN relay encapsulation.

### 4.2 Core End-to-End Test Matrix (Blueprint E2E-01 to E2E-12)

| Test ID | Scenario | Expected Result | Evidence |
| :--- | :--- | :--- | :--- |
| **E2E-01** | Two browsers on same Wi-Fi | Invitation accepted; P2P channel opens; route classified if stats allow | Screenshots + test log |
| **E2E-02** | Two computers on different networks | Direct connection or TURN fallback succeeds if network allows | Network scenario sheet |
| **E2E-03** | Force relay route | Connection completes via TURN and UI indicates relayed route | Selected candidate pair evidence |
| **E2E-04** | Send a text message | Receiver renders once and sends receipt | Message IDs & event log without content |
| **E2E-05** | Send `1 MB`, `10 MB`, `100 MB` fixtures | Received bytes and SHA-256 match | Hash report & transfer metrics |
| **E2E-06** | Reject file offer | Sender stops / does not begin chunk transfer | State transition log |
| **E2E-07** | Cancel during transfer | Sender stops; receiver discards or marks partial data | State & cleanup evidence |
| **E2E-08** | Disconnect network during transfer | Transfer becomes `INTERRUPTED`/`FAILED`; no false completion | Recovery log |
| **E2E-09** | Re-use expired/used invitation | Server rejects request | Negative API test |
| **E2E-10** | Analytics consent disabled | Zero telemetry upload | Network/API test & DB query |
| **E2E-11** | Send malformed/oversized signaling event | Rejected without crash/resource exhaustion | Security test report |
| **E2E-12** | Peer identity fingerprint mismatch | Trusted session blocked or prominently marked unverified | Identity test evidence |

---

## 5. Pre-Phase-2 Decisions to Validate (Blueprint Section 14.1)

Before starting Phase 2 implementation, explicitly confirm:
1. Email verification provider & password reset flow.
2. Cookie/session approach and allowed production origins.
3. Peer public-key generation, persistence, recovery, and rotation design.
4. Default-off telemetry + separate research consent policy.
5. Initial file-size limit and allowed file-type policy.
6. Exact retention durations for invitations, session metadata, and telemetry.
7. Production domain, hosting provider, `coturn` port/network plan, and bandwidth budget.
8. Whether public demo requires full registration or supports time-limited demo accounts.
