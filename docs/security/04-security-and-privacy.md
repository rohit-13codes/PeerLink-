# 04 — Security and Privacy Document

**Project:** PeerLink — Decentralized Peer-to-Peer Communication and Intelligent Network Analytics Platform  
**Phase:** Phase 0 (Planning & Documentation)  
**Version:** 1.0  

---

## 1. Security Objectives and Threat Model

PeerLink handles real-time peer communication, binary file transfers across untrusted networks, and network performance telemetry. Security and privacy controls are designed upfront rather than deferred to post-MVP hardening.

### 1.1 Key Threat Vectors
1. **Identity Substitution / MitM at Signaling Layer:** Even though WebRTC DataChannels enforce DTLS, a compromised or spoofed signaling flow could swap SDP fingerprints if peer identities are not cryptographically verified.
2. **Unauthorized WebSocket Signaling & Abuse:** Unauthenticated sockets, cross-site WebSocket hijacking (CSWSH), signaling flood/DoS, or relaying `rtc:offer` to non-consenting peers.
3. **Malicious or Corrupted File Transfers:** Unwanted file pushes, oversized payload memory exhaustion, path-traversal filenames, or silently tampered files.
4. **Telemetry Privacy Leakage:** Accidental capture of message text, filenames, or unnecessary IP addresses in analytics logs or PostgreSQL.
5. **Local Storage Exposure:** Unencrypted chat history stored in browser IndexedDB on shared or compromised devices.

---

## 2. Transport and Channel Security

| Layer | Mechanism | Details |
| :--- | :--- | :--- |
| **Web Application** | **HTTPS (TLS 1.2/1.3)** | Mandatory in production; HSTS and secure cookie flags enabled. |
| **Signaling** | **WSS (TLS)** | Encrypted WebSocket transport; plaintext `ws://` permitted only on `localhost` during local development. |
| **WebRTC P2P** | **DTLS + SCTP** | WebRTC DataChannels are encrypted end-to-end between the DTLS endpoints using DTLS (note: TURN relays forward encrypted DTLS packets without decrypting DataChannel payloads). |
| **TURN Relay Auth** | **Short-Lived Credentials** | Time-limited HMAC-SHA1 TURN credentials (coturn `use-auth-secret`) issued only to authenticated peers upon accepted connection. |

---

## 3. Identity, Authentication, and Peer Verification

### 3.1 User Account Authentication
- Passwords hashed with Argon2id (or bcrypt with cost >= 12).
- Server-managed sessions via `HttpOnly`, `Secure`, `SameSite=Lax` (or `Strict`) session cookies / short-lived tokens.
- Explicit logout invalidates server session state.

### 3.2 Cryptographic Peer Identity Binding
Because DTLS secures the transport between two ICE endpoints without inherently proving *who* owns a PeerLink ID (`PL-XXXX-XXXX`):
1. On account/device setup, the browser generates an asymmetric keypair (e.g., ECDSA P-256 via Web Crypto API).
2. The public key is registered in `peer_profiles.public_key` with its SHA-256 `key_fingerprint`.
3. When Peer A and Peer B open the `control` DataChannel, each peer performs a signed challenge-response over the session nonce and exchanges/verifies the fingerprint against the signaling-provided registered public key.
4. Both peers display the verified identity badge (and optional fingerprint comparison) in the UI.

### 3.3 Expiring Invitations
- Invitation codes (`connection_invitations.invitation_code`) are generated with a CSPRNG, bound to a strict `expires_at` timestamp (e.g., 15 minutes), and marked `accepted`, `rejected`, or `revoked` after resolution so stale invitations cannot be replayed.

---

## 4. WebSocket Signaling Security (OWASP Controls)

Following OWASP WebSocket Security guidelines, the `ws` signaling server enforces controls independently from REST middleware:
1. **Authentication:** Upgrade requests or initial `auth` frames must present a valid active session before any presence or signaling event is processed; unauthenticated sockets are terminated after a short timeout.
2. **Origin Validation:** The WebSocket handshake checks the HTTP `Origin` header against an explicit allowlist of deployed frontend origins to prevent Cross-Site WebSocket Hijacking (CSWSH).
3. **Per-Message Authorization:** The server verifies that `rtc:offer`, `rtc:answer`, `rtc:ice`, and `peer:close` only route between two peers with an active `accepted` session relationship.
4. **Payload Size Restrictions:** Strict maximum WebSocket frame size (e.g., 64 KB) rejects oversized SDP/JSON abuse.
5. **Rate Limiting:** Per-user and per-connection sliding-window rate limits restrict `peer:request` spam and `rtc:ice` flooding.

---

## 5. File Handling and Integrity Controls

- **Explicit Receiver Approval:** No binary chunks are transmitted until the receiver sends `file.accept`.
- **Size Limits:** Configurable MVP limit of **100 MB** enforced on both sender UI (`file.offer` validation) and receiver (`file.accept` / chunk counter check).
- **Safe File Handling:** Incoming filenames are sanitized (stripping path separators, control characters, and reserved OS names) before offering browser download; files are never auto-executed or auto-opened.
- **SHA-256 Integrity Verification:** Receiver computes SHA-256 over the reassembled `Blob`/`ArrayBuffer` and compares it against the sender's declared digest. Any mismatch immediately marks `integrity_failed` and prevents normal save.

---

## 6. Privacy, Telemetry Consent, and Local Storage

### 6.1 Opt-In Telemetry Policy
- Telemetry collection is **disabled by default** (`telemetry_opt_in = false`).
- Users explicitly opt in (and can revoke consent at any time) via Settings; every change writes an auditable row to `consent_records` with `policy_version`.
- **Strict Data Minimization:**
  - Never collected or logged: chat text, message IDs linked to content, file contents, filenames, MIME types (beyond optional coarse size buckets if needed—excluded by default), private keys, or raw IP addresses.
  - Exported ML records use random `anon_transfer_id` identifiers rather than user emails or Peer IDs.

### 6.2 IndexedDB Local Storage Notice
- Browser IndexedDB persists local chat history for user convenience, **which is not automatically encrypted at rest by the browser**.
- **Phase 8 Design Requirement:** Document this clearly to users, provide a one-click `Clear Local Chat History` control, and evaluate optional Web Crypto AES-GCM local storage encryption keyed from a user passphrase as a dedicated security task.

---

## 7. Logging Hygiene
- Application logs (Node.js, Python FastAPI, `coturn`) must redact authorization headers, session cookies, TURN credentials, SDP IP candidates where feasible in production info logs, and **never** log chat payloads or file chunks.

---

## 8. Security Acceptance Gate (Phase 8 Exit Criteria)
Before marking security hardening complete, every item below must pass automated or documented manual tests:
1. No protected WebSocket event accepted before authentication.
2. Disallowed `Origin` headers rejected on WebSocket upgrade.
3. Unauthorized peer cannot inject `rtc:offer`, `rtc:answer`, or `rtc:ice` into another session.
4. Expired or replayed invitations rejected (`token_hash` single-use/expiry enforced).
5. Oversized or malformed signaling/DataChannel messages rejected safely without crash.
6. File offers cannot exceed configured limits; tampered payloads fail SHA-256 verification.
7. Logout revokes active signaling sockets immediately.
8. Peer key mismatch triggers verification failure and blocks trusted status.
9. Telemetry disabled means zero telemetry payloads uploaded.
10. Logs contain zero message bodies, file bytes, tokens, or private keys.
