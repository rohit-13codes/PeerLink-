# AGENTS.md — PeerLink Master Engineering Rules

**Project:** PeerLink — Decentralized Peer-to-Peer Communication and Intelligent Network Analytics Platform  
**Authoritative Spec:** `docs/` (Phase 0 Specification Package, Version 1.0)

---

## 1. Core Architectural & Non-Negotiable Rules

1. **Separate Control Plane from Data Plane:** Node.js handles accounts, presence, invitations, and WebRTC signaling (`SDP`/`ICE`). It must **never** proxy or store plaintext chat messages or file payloads in normal operation. TURN (`coturn`) relays encrypted WebRTC traffic only when direct P2P paths fail.
2. **Never Misrepresent Connectivity or Decentralization:** Describe PeerLink accurately as P2P data communication with centralized coordination/relay infrastructure. Always report the actual route (`Direct`, `Relayed`, `Connecting`, or `Unknown`) from observable WebRTC state.
3. **Explicit User Consent & Identity:** No silent LAN scanning. Peers connect only via explicit PeerLink IDs (`PL-XXXX-XXXX`), invitations, or QR codes with explicit accept/reject.
4. **One-to-One First:** Initial release covers 1:1 sessions. Multi-party/group rooms and offline store-and-forward are out of scope.
5. **Receiver-Approved, Bounded, Verified File Transfers:** Receivers must explicitly approve every `file.offer`. Files stream in bounded chunks (16–64 KB initial range) respecting `RTCSctpTransport.maxMessageSize` and `RTCDataChannel.bufferedAmount` / `bufferedamountlow` backpressure, and are verified with SHA-256 before completion.
6. **DTLS != Application Identity Authentication:** DTLS protects the WebRTC transport, but peer identity must also be verified via registered `peer_profiles.public_key` / fingerprint challenge-response before marking a peer trusted.
7. **Consent-Gated, Minimized Telemetry:** Telemetry is **opt-in** (`consent_records`). Never log or transmit message bodies, file contents, filenames, tokens, raw IPs, or private keys. Missing browser `RTCStatsReport` fields must be recorded as `null`, never `0`.
8. **Leakage-Free ML & Honest Baselines:** Train/test splits must be grouped by `experiment_session` / independent session. Evaluate duration regression against the deterministic baseline $T \approx \text{size\_bits} / \text{initial\_bps}$. Never fabricate metrics or test results.
9. **Validate All Untrusted Input:** Use TypeScript `strict` mode and Zod schemas on every REST endpoint, WebSocket frame, and DataChannel envelope. Enforce WebSocket auth, `Origin` allowlists, payload size caps, and rate limits.
10. **Phase Discipline:** Build strictly one phase at a time. Do not jump ahead until current-phase acceptance tests pass. Update `docs/` and ADRs when any architectural decision changes.

---

## 2. Repository Structure

```text
PeerLink/
├── apps/
│   ├── web/                    # React + Vite + TypeScript + Tailwind (dark-first UI)
│   └── signaling-server/       # Node.js + Express + ws + Prisma + Zod
├── packages/                   # Shared TS packages (webrtc-engine, transfer-engine, messaging-protocol, shared-types)
├── services/
│   └── ml-service/             # Python analytics & FastAPI inference service
├── data/                       # raw/ (gitignored), processed/, sample/
├── notebooks/                  # Jupyter EDA & ML training notebooks
├── models/                     # Serialized model artifacts
├── infrastructure/             # coturn, Docker configs
└── docs/                       # Phase 0 specifications & ADRs
```

---

## 3. Standard Commands (Root)

- `npm run dev` — Start frontend (`apps/web`) and backend (`apps/signaling-server`) in development mode
- `npm run lint` — Run ESLint across workspaces
- `npm run typecheck` — Run `tsc --noEmit` across workspaces
- `npm test` — Run Vitest unit/integration tests
- `npm run build` — Production build for TypeScript packages and Vite web bundle

---

## 4. Security & Git Hygiene

- Never commit `.env`, secrets, private keys, or real user/participant telemetry (`data/raw/`).
- Provide `.env.example` with dummy values only.
- Commit working checkpoints per phase using conventional prefixes (`docs:`, `feat:`, `fix:`, `test:`, `chore:`).
- Definition of Done for every feature: linked requirement ID, input validation + failure states, unit/integration tests (positive + negative), lint/typecheck/tests passing, and updated docs.
