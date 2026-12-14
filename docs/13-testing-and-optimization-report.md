# 13 — Testing, Bug Fixes, and Optimization Report

**Project:** PeerLink — Decentralized Peer-to-Peer Communication and Intelligent Network Analytics Platform  
**Phase:** Phase 13 (Complete Testing and Optimization)  
**Scope Note:** Only directly observed test runs, fixes, and measurements from the local repository suite are reported below.

---

## 1. Defects Caught & Fixed During Phase 13 Testing

1. **WebSocket `ws` Uncaught `Max payload size exceeded` Crash (`signalingServer.ts`):**
   - *Finding:* Oversized frames (`> 64 KiB`, E2E-11) triggered a `RangeError: Max payload size exceeded` `'error'` event on the server `WebSocket` before socket close, causing an uncaught exception if no socket `'error'` listener was attached.
   - *Fix:* Added an explicit `ws.on('error', ...)` handler inside `attachSignalingServer` (`apps/signaling-server/src/ws/signalingServer.ts`) to close oversized sockets cleanly (`1009`) or terminate aborted connections without crashing Node.js.
2. **Stale Pre-Registration User Profile on Active WebSocket Context (`signalingServer.ts`):**
   - *Finding:* Two-browser Playwright testing caught a race condition where a client opened its authenticated WebSocket before `PUT /api/profile/public-key` finished, causing `ctx.user` to cache `publicKey: null` and failing remote ECDSA challenge-response (`Identity: KEY MISMATCH`).
   - *Fix:* Updated `handleMessage` in `apps/signaling-server/src/ws/signalingServer.ts` to refresh `ctx.user = stillActive` from the identity store on each verified signaling event so newly registered and rotated public keys propagate immediately.

---

## 2. Frontend Bundle Optimization (`apps/web`)

- **Change:** Converted 8 secondary route views (`ContactsView`, `FileTransfersView`, `IdentityView`, `IntelligenceView`, `MessagesView`, `NetworkMonitorView`, `ResearchLabView`, `SettingsView`) to `React.lazy(...)` + `<Suspense>` in `apps/web/src/App.tsx`, and configured `manualChunks` (`vendor-react`, `vendor-icons`, `vendor-qrcode`) in `apps/web/vite.config.ts`.
- **Measured Production Output (`npm run build`):**
  - **Before optimization:** monolithic `index-qak8PMk1.js` = `446.60 kB` (`127.75 kB` gzip)
  - **After optimization:** entry `index-9ORRF6ER.js` = `346.94 kB` (`100.58 kB` gzip) (**-22.3% raw / -21.3% gzip**), with 8 route chunks (`1.49 kB` – `8.82 kB` each) and separated vendor chunks (`vendor-qrcode`: `25.32 kB`, `vendor-icons`: `24.71 kB`, `vendor-react`: `4.22 kB`).

---

## 3. Verified Test Suite Results

| Suite | Scope | Result |
| :--- | :--- | :--- |
| `npm run lint` | Root ESLint (apps, packages, `tests/`, `playwright.config.ts`) | Passed (`0` errors) |
| `npm run typecheck` | TypeScript strict `--noEmit` across all 6 workspaces | Passed |
| `npm test` (`@peerlink/messaging-protocol`) | Envelope validation & deduplication | `3 passed` |
| `npm test` (`@peerlink/webrtc-engine`) | `RTCPeerConnection` state, ICE buffering, DataChannels | `2 passed` |
| `npm test` (`@peerlink/transfer-engine`) | Chunking, tamper hash fail, cancel/reject, 12 MiB backpressure load benchmark (`123ms`) | `5 passed` |
| `npm test` (`@peerlink/signaling-server`) | Auth, Prisma/in-memory store CRUD, WS relay, >64 KiB & rate-limit E2E-11, 10-pair concurrent signaling load (`540ms`), consent, ML proxy | `18 passed` |
| `npm test` (`@peerlink/web`) | Shell navigation, Identity, Messages, File Transfers, Research Lab, Intelligence UI | `8 passed` |
| `npm run test:e2e` (`Playwright + Edge`) | Live two-browser Microsoft Edge P2P test (Node HTTP/WS + Vite preview + FastAPI `uvicorn`) | `1 passed` (`7.8s` spec, `13.5s` total) |
| `pytest services/ml-service/tests` | Health, ETL cleaning, EDA notebooks, ML models & FastAPI endpoints | `13 passed` (`3.64s`) |

---

## 4. Blueprint E2E Matrix (`E2E-01` to `E2E-12`) Coverage Status

| Test ID | Verification Method & Status |
| :--- | :--- |
| **E2E-01** | Verified locally via two-context Microsoft Edge Playwright test over loopback WebRTC DataChannels (`control:open · chat:open · file:open`). Physical two-laptop same-Wi-Fi runbook remains manual ([07-lan-and-internet-setup.md](networking/07-lan-and-internet-setup.md)). |
| **E2E-02 / E2E-03** | TURN HMAC credential API, Forced Relay UI/engine policy (`iceTransportPolicy: 'relay'`), and `coturn` configs verified in unit/API suites; live cross-network VPS `coturn` testing occurs in **Phase 14**. |
| **E2E-04** | Verified in live two-browser Edge test (`chat.message`, `chat.ack` -> `Delivered`, IndexedDB persistence across `page.reload()`). |
| **E2E-05 / E2E-06 / E2E-07** | Verified in live two-browser Edge test (256 KB SHA-256 verified transfer + offer reject) and Vitest (`12 MiB` load benchmark, tamper failure, mid-transfer cancellation). |
| **E2E-08** | Verified in `@peerlink/transfer-engine` unit tests (`handleTransportInterrupted` transitions active transfers to `FAILED`). |
| **E2E-09** | Verified in `phase2.test.ts` (replay and expiry rejection on hashed invitation tokens). |
| **E2E-10** | Verified in `security.test.ts`, `telemetry.test.ts`, and live Playwright (`0` telemetry uploads observed when consent is disabled). |
| **E2E-11** | Verified in `security-load.test.ts` (disallowed `Origin` rejected, `>64 KiB` frame closes cleanly without server crash, sliding-window rate limits enforced). |
| **E2E-12** | Verified in `IdentityVerification.test.ts` and live two-browser Edge test (`Identity: Key Verified`). |

---

## 5. Documented Limitations

1. **Database Execution:** `apps/signaling-server` unit/E2E tests run cleanly against `InMemoryIdentityStore`; live PostgreSQL migrations (`npx prisma migrate dev`) have not yet been executed against a local PostgreSQL database (`apps/signaling-server/.env` is left for deployment/operator configuration).
2. **Physical Multi-Host & TURN Relay Verification:** The automated Playwright E2E test runs two isolated Microsoft Edge contexts on `127.0.0.1` (`stunUrls: []`). Physical two-computer cross-network, mobile-hotspot, and Linux VPS `coturn` relay validation are scheduled in **Phase 14**.
3. **Synthetic ML Fixtures:** `v1.0.0` model artifacts remain trained on labeled synthetic validation datasets (`contains_synthetic_data: true`) and provide experimental estimates / advisory alerts only.
