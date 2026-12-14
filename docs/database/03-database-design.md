# 03 — Database Design

**Project:** PeerLink — Decentralized Peer-to-Peer Communication and Intelligent Network Analytics Platform  
**Phase:** Phase 0 (Planning & Documentation, aligned to Blueprint v1.0)  
**Database Engine:** PostgreSQL + Prisma ORM (`apps/signaling-server`); Python analytics reads  
**Version:** 1.1  

---

## 1. Storage Philosophy and Data Separation

| Data Category | Storage Location | Stored in PostgreSQL? |
| :--- | :--- | :--- |
| User accounts, Peer IDs, public identity keys | PostgreSQL | **Yes** |
| Contacts, invitations, peer session metadata | PostgreSQL | **Yes** |
| Purpose-specific consent records | PostgreSQL | **Yes** |
| Transfer metadata, anonymized telemetry, experiments, ML registry | PostgreSQL | **Yes** |
| Chat message bodies & conversation history | Browser IndexedDB | **No** |
| Transferred file payloads | Browser memory / user disk | **No** |
| Private cryptographic keys & raw session secrets | Browser local keystore / memory | **No** |
| Unnecessary raw user IP addresses | Not persisted | **No** |

---

## 2. Core PostgreSQL Entities (10 Tables)

```mermaid
erDiagram
    USERS ||--|| PEER_PROFILES : owns
    USERS ||--o{ CONTACTS : manages
    USERS ||--o{ CONNECTION_INVITATIONS : initiates
    USERS ||--o{ PEER_SESSIONS : participates
    USERS ||--o{ CONSENT_RECORDS : grants
    USERS ||--o{ TRANSFER_SESSIONS : sends_or_receives
    EXPERIMENT_SESSIONS ||--o{ NETWORK_TELEMETRY : groups
    TRANSFER_SESSIONS ||--o{ NETWORK_TELEMETRY : generates
```

### Data Dictionary

| Table | Key Fields | Constraints & Privacy Notes |
| :--- | :--- | :--- |
| **`users`** | `id` (UUID PK), `email` (unique normalized), `password_hash`, `status`, `created_at`, `updated_at` | Argon2id password hash only; soft delete / deletion workflow supported. |
| **`peer_profiles`** | `id` (UUID PK), `user_id` (FK unique), `peer_id` (unique `PL-XXXX-XXXX`), `public_key`, `key_fingerprint`, `key_version`, `created_at` | 1:1 with `users`; supports key rotation. |
| **`contacts`** | `id` (UUID PK), `owner_user_id` (FK), `contact_user_id` (FK), `trust_state`, `created_at` | `UNIQUE (owner_user_id, contact_user_id)`, `CHECK (owner_user_id <> contact_user_id)`. |
| **`connection_invitations`** | `id` (UUID PK), `requester_id` (FK), `invitee_id` (FK nullable), `token_hash` (unique), `expires_at`, `status`, `created_at` | Store SHA-256 `token_hash` (never raw invitation secret); strict expiry & state transitions. |
| **`peer_sessions`** | `id` (UUID PK), `peer_a_id` (FK), `peer_b_id` (FK), `status`, `route_type`, `started_at`, `ended_at` | Short-lived session metadata; never persist raw SDP/ICE beyond transient negotiation. |
| **`transfer_sessions`** | `id` (UUID PK), `sender_id` (FK), `receiver_id` (FK), `anon_transfer_id` (unique), `file_size_bytes`, `chunk_size_bytes`, `mime_hint`, `status`, `route_type`, `started_at`, `ended_at` | Do not persist original filenames by default; enforce `file_size_bytes >= 0`. |
| **`consent_records`** | `id` (UUID PK), `user_id` (FK), `purpose`, `status`, `policy_version`, `changed_at` | Purpose-specific (`product_analytics` vs. `research_study`); auditable opt-in/opt-out. |
| **`network_telemetry`** | `id` (UUID PK), `transfer_id` (FK), `experiment_id` (FK nullable), `sampled_at`, `rtt_ms`, `throughput_bps`, `bytes_sent`, `bytes_received`, `buffered_amount_bytes`, `route_type` | Missing browser stats stored as `NULL` (never `0`); UTC `TIMESTAMPTZ`; units explicit in column names. |
| **`experiment_sessions`** | `id` (UUID PK), `participant_code`, `scenario_code`, `browser_family`, `browser_version_major`, `network_label`, `started_at`, `ended_at` | `participant_code` must be pseudonymous; coarse network labels only (no raw IPs). |
| **`model_registry`** | `id` (UUID PK), `model_name`, `model_version` (unique), `feature_schema_version`, `algorithm`, `artifact_uri`, `metrics_json`, `is_active`, `trained_at` | Tracks offline-trained models, feature schema version, and held-out evaluation metrics. |

---

## 3. Indexes & Planned Migration Sequence

### Key Indexes
- `UNIQUE` on `users(email_normalized)`, `peer_profiles(peer_id)`, `contacts(owner_user_id, contact_user_id)`.
- `connection_invitations(invitee_id, status, expires_at)` and `(requester_id)`.
- `transfer_sessions(started_at, status)`, `(sender_id)`, `(receiver_id)`.
- `network_telemetry(transfer_id, sampled_at)` and `(experiment_id, sampled_at)`.

### Migration Sequence Outline
1. `001_init_users_and_peer_profiles` (Phase 1–2)
2. `002_contacts_and_invitations` (Phase 2–3)
3. `003_peer_sessions_and_transfers` (Phase 3–6)
4. `004_consent_and_privacy` (Phase 8)
5. `005_experiment_sessions_and_telemetry` (Phase 9)
6. `006_model_registry_and_indexes` (Phase 11–12)

---

## 4. Browser Local IndexedDB Stores

| Store | Purpose | Retention & Controls |
| :--- | :--- | :--- |
| **`conversations`** | Conversation metadata and local peer list | User can clear single conversation or all history. |
| **`messages`** | Local message records keyed by conversation & `messageId` | No automatic server sync; local export/delete supported. |
| **`transfer_cache`** | Temporary chunks/metadata for active transfers only if needed | Purged immediately on completion, cancellation, failure, or expiry. |
| **`app_preferences`** | Theme (`dark`/`light`), notification, and UI preferences | User-resettable. |
| **`identity_material`** | Non-extractable WebCrypto keys when browser keystore is used | Threat-modeled separately; never store raw private key strings. |
