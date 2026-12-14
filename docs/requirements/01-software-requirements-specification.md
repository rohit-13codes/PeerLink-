# 01 — Software Requirements Specification (SRS)

**Project:** PeerLink — Decentralized Peer-to-Peer Communication and Intelligent Network Analytics Platform  
**Phase:** Phase 0 (Planning & Documentation)  
**Version:** 1.0  

---

## 1. Purpose and Scope

### 1.1 Purpose
This Software Requirements Specification (SRS) defines the functional, non-functional, interface, and constraint requirements for **PeerLink**. It establishes an unambiguous baseline for building PeerLink across Phases 1–14.

### 1.2 Product Vision
PeerLink is a browser-based Peer-to-Peer (P2P) communication and file-sharing platform integrated with a consent-driven network telemetry, Machine Learning, and research pipeline. It consists of three interconnected subsystems:

| Subsystem | Core Responsibility |
| :--- | :--- |
| **PeerLink Connect** | Real-time P2P messaging, chunked file transfer, peer identity, and WebRTC signaling over LAN and Internet. |
| **PeerLink Intelligence** | Telemetry ingestion, cleaning, EDA, transfer-duration prediction, network anomaly detection, and analytics dashboards. |
| **PeerLink Research Lab** | Controlled network experiments, direct vs. TURN relay benchmarks, LAN vs. Internet comparisons, and reproducible datasets. |

### 1.3 In-Scope vs. Out-of-Scope (MVP through v1.0)
- **In-Scope:**
  - User registration, login, session management, and unique `PL-XXXX-XXXX` PeerLink IDs.
  - QR code and link-based peer connection invitations with explicit acceptance/rejection.
  - Node.js + Express REST API and WebSocket (`ws`) signaling server.
  - Native browser WebRTC (`RTCPeerConnection` + `RTCDataChannel`) using three logical channels (`control`, `chat`, `file`).
  - STUN discovery and `coturn` TURN relay fallback with short-lived credentials.
  - Real-time text messaging with acknowledgements and local IndexedDB history.
  - Chunked file transfers (16–64 KB configurable chunks, `bufferedAmount` backpressure, 100 MB initial MVP cap, SHA-256 verification).
  - Consent-based `RTCPeerConnection.getStats()` and application-level telemetry collection.
  - Python (Pandas, NumPy, Scikit-learn, FastAPI) analytics and ML inference service.
- **Out-of-Scope (Initial Release):**
  - Multi-party audio/video conferencing or SFU media routing.
  - Server-side storage of plaintext chat messages or transferred file payloads.
  - Native mobile (iOS/Android) binaries (responsive browser support only).
  - End-to-end encrypted cloud chat backup (deferred as future research).

---

## 2. User Roles and Personas

| Role | Description | Key Goals |
| :--- | :--- | :--- |
| **Standard Peer User** | End user connecting from Chrome, Edge, or Firefox on LAN or Internet. | Exchange Peer ID, connect securely, chat in real time, send/receive verified files, monitor connection quality. |
| **Trusted Contact** | A peer added to a user's contact list with explicit trust policies. | Reconnect quickly without repetitive manual identity verification. |
| **Researcher / Analyst** | Project maintainer or data scientist using Intelligence & Research Lab. | Export anonymized datasets, run controlled experiments, evaluate ML models vs. baseline, review Power BI/dashboard KPIs. |

---

## 3. Functional Requirements

### 3.1 Identity and Account Management (FR-ID)
- **FR-ID-01:** Users shall be able to register and authenticate using email and password with secure server-managed sessions.
- **FR-ID-02:** Upon registration, the system shall assign a unique human-readable PeerLink ID (format: `PL-XXXX-XXXX`, e.g., `PL-7K92-AB31`) that serves as an application identifier rather than exposing raw IP addresses.
- **FR-ID-03:** The user's browser shall generate an asymmetric identity keypair, registering the public key with `peer_profiles` while keeping the private key local.
- **FR-ID-04:** Users shall be able to view their PeerLink ID, copy a connection invitation, and display a scannable QR code.
- **FR-ID-05:** Users shall be able to manage profile details and trusted contacts (`contacts` table).

### 3.2 Signaling and Peer Discovery (FR-SIG)
- **FR-SIG-01:** Opening the authenticated web application shall establish a WebSocket (`WSS` in production) connection to the signaling server and authenticate the session (`auth`).
- **FR-SIG-02:** The signaling server shall track online presence for authenticated peers without exposing raw IP addresses to unaccepted peers.
- **FR-SIG-03:** A user shall be able to initiate a connection request (`peer:request`) to another PeerLink ID.
- **FR-SIG-04:** The target peer shall receive an interactive notification showing requester identity and `[Accept]` / `[Reject]` actions (`peer:accept`, `peer:reject`), unless pre-authorized by a trusted-contact policy.
- **FR-SIG-05:** Connection invitations shall have a configurable expiration timestamp and single-use/revocation semantics.
- **FR-SIG-06:** Once accepted, the signaling server shall validate authorization and forward `rtc:offer`, `rtc:answer`, `rtc:ice`, and `peer:close` events exclusively between the two authorized peers.

### 3.3 WebRTC P2P Connection Engine (FR-RTC)
- **FR-RTC-01:** Peer browsers shall negotiate connections using native browser WebRTC APIs (`RTCPeerConnection`) configured with STUN and TURN servers.
- **FR-RTC-02:** Peers shall establish three logical `RTCDataChannel` instances: `control`, `chat`, and `file`.
- **FR-RTC-03:** The engine shall detect whether the active candidate pair uses a direct P2P path (`host` / `srflx` / `prflx`) or a TURN `relay` path and surface this in the Network Monitor.
- **FR-RTC-04:** The engine shall handle ICE failures, temporary disconnects, ICE restarts, and clean session teardown.

### 3.4 Real-Time Messaging (FR-MSG)
- **FR-MSG-01:** Users shall be able to send and receive UTF-8 text messages over the `chat` DataChannel using a structured JSON protocol (`chat.message`).
- **FR-MSG-02:** Each message shall include a unique Message ID, Conversation ID, sender Peer ID, and timestamp.
- **FR-MSG-03:** The receiving peer shall automatically emit a delivery acknowledgement (`chat.ack`) so the sender UI updates message status.
- **FR-MSG-04:** Chat history shall be persisted locally in the browser using IndexedDB and shall not be stored on the central signaling server.

### 3.5 Chunked File Sharing (FR-FILE)
- **FR-FILE-01:** Users shall be able to select a file and send a `file.offer` over the `control` channel containing filename, MIME type, byte size, chunk size, and file SHA-256 hash (or pre-computed/streaming verification metadata).
- **FR-FILE-02:** The receiver shall explicitly accept (`file.accept`) or reject (`file.reject`) an incoming file offer before binary transmission begins.
- **FR-FILE-03:** The sender shall slice the file into configurable chunks (16–64 KB initial range, respecting negotiated `maxMessageSize`) and send binary frames over the `file` DataChannel.
- **FR-FILE-04:** The sender shall monitor `RTCDataChannel.bufferedAmount` against `bufferedAmountLowThreshold` and pause sending until the buffer drains.
- **FR-FILE-05:** Both peers shall track real-time transfer progress (bytes transferred, percentage, instantaneous and average throughput, elapsed/estimated time) via `transfer.progress`.
- **FR-FILE-06:** Either peer shall be able to cancel an active transfer (`file.cancel`), immediately releasing buffers and updating transfer state.
- **FR-FILE-07:** Upon receiving all chunks (`file.complete`), the receiver shall reconstruct the file and compute its SHA-256 hash; if the hash mismatches, the UI shall mark an integrity failure and block/warn before saving.
- **FR-FILE-08:** MVP transfers shall enforce a configurable 100 MB maximum file size limit (expandable post-benchmarking).

### 3.6 Telemetry, Analytics, and Machine Learning (FR-ML)
- **FR-ML-01:** Telemetry collection shall be strictly opt-in via explicit user consent records (`consent_records`).
- **FR-ML-02:** When consented, the browser shall periodically sample `RTCPeerConnection.getStats()` (RTT, candidate pair type, bytes sent/received) and transfer session outcomes, submitting anonymized records to the backend.
- **FR-ML-03:** No message bodies, filenames, or file contents shall enter the telemetry pipeline.
- **FR-ML-04:** **Model 1 (Transfer Duration Prediction):** Given file size, initial throughput, recent throughput trend, RTT, and connection route, the FastAPI ML service shall return an experimental duration estimate and compare performance against the baseline formula $T \approx \frac{\text{File size (bits)}}{\text{Measured throughput (bps)}}$.
- **FR-ML-05:** **Model 2 (Network Anomaly Detection):** Using rolling statistics and Isolation Forest, the analytics engine shall flag significant throughput degradation or instability as advisory alerts in the UI.
- **FR-ML-06:** The Intelligence and Research Lab modules shall display KPIs (average throughput, average RTT, success rate, direct vs. relay ratio, browser comparison, model version/accuracy) and allow experiment dataset export.

---

## 4. User Stories and Acceptance Criteria

| ID | User Story | Acceptance Criteria |
| :--- | :--- | :--- |
| **US-01** | As a user, I want to share my PeerLink ID or QR code so a friend on another network can connect to me. | PeerLink ID `PL-XXXX-XXXX` and QR code render on the Identity page; scanning/entering ID sends a `peer:request`; target sees Accept/Reject prompt. |
| **US-02** | As a user, I want to send messages directly to a connected peer without the server reading or storing them. | Messages travel over `chat` DataChannel, show delivery ack, appear in IndexedDB after reload, and leave zero message content in server logs/PostgreSQL. |
| **US-03** | As a user, I want to send a file up to 100 MB and be sure it arrived intact. | Receiver approves offer; transfer streams in 16–64 KB chunks with live speed/progress; SHA-256 verification succeeds; tampered test payloads trigger integrity failure. |
| **US-04** | As a user behind a strict NAT/firewall, I want connections to fall back gracefully so transfers still succeed. | If direct host/STUN candidates fail, ICE negotiates `coturn` relay using short-lived credentials and labels the route as `relay` in Network Monitor. |
| **US-05** | As a data science researcher, I want to view predicted transfer time and anomalous throughput drops during experiments. | Duration prediction displays alongside baseline comparison; simulated bandwidth throttling triggers an advisory anomaly alert. |

---

## 5. Non-Functional Requirements (NFR)

### 5.1 Performance
- **NFR-PERF-01:** Signaling latency for presence and SDP/ICE relay shall be `< 200 ms` under normal load.
- **NFR-PERF-02:** Chunked file transfer memory overhead in the browser shall remain bounded via `bufferedAmount` backpressure (target `< 250 MB` browser tab RAM growth during a 100 MB transfer).
- **NFR-PERF-03:** ML inference API endpoints (`/predict/duration`, `/detect/anomaly`) shall respond within `< 150 ms` at P95.

### 5.2 Security & Privacy
- **NFR-SEC-01:** All production web traffic shall use HTTPS and WebSocket connections shall use WSS.
- **NFR-SEC-02:** WebRTC DataChannels use mandatory DTLS encryption; additionally, peer public keys shall be bound to session verification to prevent identity substitution.
- **NFR-SEC-03:** WebSocket signaling shall enforce session authentication, `Origin` header validation, per-user message authorization, payload size caps, and rate limiting.
- **NFR-SEC-04:** Telemetry requires explicit opt-in consent; identifiers are anonymized using random experiment/transfer IDs.

### 5.3 Reliability & Compatibility
- **NFR-REL-01:** Supported browsers: latest stable Chrome, Microsoft Edge, and Mozilla Firefox on desktop OS (Windows, macOS, Linux).
- **NFR-REL-02:** Network Monitor and telemetry collector shall gracefully handle browser differences in `RTCStatsReport` fields by normalizing missing metrics to `null` rather than throwing runtime errors.

---

## 6. System Constraints and Assumptions
- **Constraint 1:** Browser WebRTC file reconstruction in memory using `Blob`/`ArrayBuffer` constrains initial file sizes; hence the MVP enforces a configurable 100 MB cap.
- **Constraint 2:** TURN relay deployment requires a Linux VPS with open UDP/TCP ports (e.g., 3478, 5349, and relay port range); static hosts cannot run `coturn`.
- **Assumption 1:** Users have modern browsers supporting WebRTC DataChannels, Web Crypto API (`crypto.subtle.digest` for SHA-256), and IndexedDB.
- **Assumption 2:** ML models are trained offline in Python notebooks and served via FastAPI; online per-event retraining is not required in v1.0.
