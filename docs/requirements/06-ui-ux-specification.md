# 06 — UI/UX Specification

**Project:** PeerLink — Decentralized Peer-to-Peer Communication and Intelligent Network Analytics Platform  
**Phase:** Phase 0 (Planning & Documentation)  
**Version:** 1.0  

---

## 1. Design Philosophy and Principles

PeerLink uses a **modern, minimal dark-first interface** (with a high-contrast light theme as an accessibility option) that feels like a calm professional messenger for everyday communication while surfacing transparent network diagnostics and ML insights in dedicated views.

1. **Connection Transparency:** Always surface explicit observable states: `Offline`, `Online`, `Request pending`, `Connecting`, `Connected - Direct`, `Connected - Relayed`, `Reconnecting`, `Failed`. Never guess or mislabel a route.
2. **Explicit Consent First:** Incoming connection requests, file offers (`Offered`, `Waiting for approval`, `Accepted`, `Transferring`, `Verifying`, `Completed`, `Rejected`, `Cancelled`, `Failed`, `Interrupted`), and telemetry opt-in prompts must be unmistakable and require deliberate user action.
3. **Zero Jargon for Core Actions, Rich Detail on Demand:** Keep Messaging (`Empty`, `Loading local history`, `Connected`, `Peer unavailable`, `Send failed`, `Delivery acknowledged`) and File Drop effortless; put ICE candidate pairs, RTT distributions, and Analytics states (`Consent off`, `Collecting`, `No data yet`, `Insufficient sample`, `Model unavailable`, `Prediction available`) in dedicated views.
4. **Responsive & Accessible Layout:** Primary target is desktop browsers (Chrome, Edge, Firefox) with keyboard navigation, visible focus, semantic labels, and graceful adaptation down to tablet and narrow mobile widths.

---

## 2. Information Architecture and Navigation

### 2.1 Primary Shell Layout
- **Left Navigation Rail (Fixed, 240px on desktop, collapsible drawer on narrow viewports):**
  - Top Header: **PeerLink** logo + live presence pill (`Online` / `Connecting` / `Offline`).
  - Navigation Items:
    1. **Dashboard** — Account summary, active peer status, quick connect, recent transfers, and network snapshot.
    2. **My Peer ID** — Unique `PL-XXXX-XXXX` badge, copy button, QR code invitation generator, and public key fingerprint.
    3. **Connect to Peer** — Enter target Peer ID or scan/paste invitation, view pending incoming/outgoing requests.
    4. **Contacts** — Trusted peer list, online presence indicators, quick-connect, and auto-accept policy toggles.
    5. **Messages** — Real-time P2P chat interface with delivery acknowledgements and local IndexedDB indicator.
    6. **File Transfers** — Drag-and-drop sender, incoming file offer cards, chunk progress bars, speed readout, SHA-256 badge, and Transfer Manager history.
    7. **Network Monitor** — Live WebRTC `getStats()` diagnostics: route type (`Direct` vs. `Relay`), RTT (ms), throughput (Mbps), ICE state, and DataChannel buffer levels.
    8. **Intelligence** — PeerLink ML analytics: transfer duration predictor widget, anomaly alerts timeline, KPIs, and model version/accuracy cards.
    9. **Research Lab** — Controlled experiment runner, session tagger (`LAN` / `Internet` / `Relay`), dataset export, and benchmark comparisons.
    10. **Settings** — Account profile, session security, IndexedDB local storage management, and explicit telemetry opt-in/opt-out controls.

---

## 3. Screen-by-Screen Specification

### 3.1 Dashboard
- **Hero Status Strip:** Displays current user's Peer ID, signaling WebSocket state, and active P2P connection count.
- **4 KPI Cards:** Current Route (`Direct` / `Relay` / `None`), Latest RTT (`ms`), Average Throughput (`Mbps`), Total Verified Transfers.
- **Quick Actions:** `Copy My Peer ID`, `Connect to Peer`, `Send File`.
- **Active Peer & Recent Activity Table:** Shows connected peer(s), active transfers, and recent completed sessions.

### 3.2 My Peer ID & Connect to Peer
- **Identity Card:** Large monospace display of `PL-XXXX-XXXX`, copy-to-clipboard feedback toast, and a high-contrast QR code encoding the signed/expiring invitation payload.
- **Key Fingerprint:** Shortened SHA-256 fingerprint of the browser's identity public key for out-of-band verification.
- **Connect Form:** Input mask for `PL-XXXX-XXXX`, validation feedback, and `Send Request` button.
- **Incoming Request Modal / Banner:**
  - Displays requester name, Peer ID, public-key fingerprint, and invitation expiry countdown.
  - Distinct `[Accept]` (primary) and `[Reject]` (secondary/danger) buttons.

### 3.3 Messages
- **Two-Pane Layout:** Left list of active/recent peer conversations (with online badge); right active conversation thread.
- **Thread Header:** Peer name, Peer ID, route pill (`Direct P2P` in green or `TURN Relay` in amber), and `Disconnect` button.
- **Message Bubbles:**
  - Outgoing (right-aligned): timestamp + single check (`Sent`) -> double check (`Delivered` upon `chat.ack`).
  - Incoming (left-aligned): timestamp.
- **Local Storage Notice:** Subtle banner or footer badge confirming *"Messages travel P2P and are stored locally in IndexedDB only."*

### 3.4 File Transfers & Transfer Manager
- **Dropzone & File Picker:** Drag-and-drop area or file selector enforcing the configured limit (100 MB MVP). Displays pre-transfer ML estimate card:
  - *"File size: 85 MB · Estimated duration: ~38 sec (Experimental ML estimate vs. Baseline ~41 sec)"*
- **Incoming Offer Card:** Filename, size, sender Peer ID, and `[Accept File]` / `[Decline]` buttons.
- **Active Transfer Row:**
  - Filename + size + progress bar (`%`).
  - Live throughput (`Mbps` / `MB/s`), chunk progress (`e.g., 420 / 1600 chunks`), and `[Cancel]` button.
- **Completed / Failed States:**
  - Verified: Green badge `SHA-256 Verified`.
  - Corrupted/Tampered: Red warning `Integrity Check Failed — File Discarded`.
  - Cancelled: Neutral badge `Cancelled by Sender/Receiver`.

### 3.5 Network Monitor
- **Connection Topology Mini-Diagram:** `Peer A (You) ---> [Direct P2P / TURN Relay] ---> Peer B`.
- **Live Telemetry Cards:** RTT (`ms`), Current Throughput (`Mbps`), Bytes Sent/Received, `file` DataChannel `bufferedAmount`, ICE Connection State (`connected`, `checking`, `disconnected`, `failed`).
- **Live Time-Series Chart:** Rolling 60-second chart of Throughput (Mbps) and RTT (ms).

### 3.6 Intelligence & Research Lab
- **Intelligence Dashboard (Dark/High-Contrast Analytical Theme Option):**
  - KPI row: Avg Throughput, Avg RTT, Transfer Success Rate, Direct vs. Relay %.
  - Charts: Throughput line chart, RTT distribution, Transfer Duration histogram, Browser Comparison bar chart, Model Evaluation card (ML MAE/RMSE vs. mathematical baseline).
  - **Network Anomaly Feed:** Advisory alert cards (e.g., *"Network condition: Unusual — Significant throughput degradation detected. Suggested action: Check connection stability."*) with timestamp and severity, explicitly labeled as advisory.
- **Research Lab:**
  - Experiment tag form (`Scenario: Same-WiFi / Hotspot / Cross-Network`, `Expected Route: Direct / Forced Relay`, `Notes`).
  - Start/Stop Experiment toggle linking subsequent transfers to an `experiment_session_id`.
  - Export buttons (`CSV` / `JSON`) for anonymized telemetry datasets.

### 3.7 Settings
- **Account & Security:** Password update, active sessions, key regeneration warning.
- **Privacy & Telemetry:** Toggle for *"Share anonymized WebRTC performance metrics with PeerLink Intelligence"* (default: **Off** until user opts in), showing exact fields collected and confirming message/file exclusion.
- **Local Data:** Button to clear IndexedDB chat history.

---

## 4. Visual Design System

### 4.1 Color Palette (Tailwind CSS Tokens)
| Token / Role | Light Mode | Dark Mode (Analytics / Optional) | Usage |
| :--- | :--- | :--- | :--- |
| **Background Primary** | `#F8FAFC` (Slate 50) | `#0B1120` (Deep Navy) | App canvas |
| **Surface / Card** | `#FFFFFF` | `#111827` (Gray 900) | Cards, panels, modals |
| **Border** | `#E2E8F0` (Slate 200) | `#1F2937` (Gray 800) | Dividers, card outlines |
| **Primary Brand** | `#2563EB` (Blue 600) | `#3B82F6` (Blue 500) | Primary CTAs, active nav |
| **Direct P2P / Success** | `#10B981` (Emerald 500) | `#34D399` | Direct route, SHA-256 pass, Online |
| **TURN Relay / Advisory** | `#F59E0B` (Amber 500) | `#FBBF24` | Relay route, anomaly advisory |
| **Error / Integrity Fail** | `#EF4444` (Red 500) | `#F87171` | Failed transfer, hash mismatch |
| **Text Primary** | `#0F172A` (Slate 900) | `#F9FAFB` | Headings, body copy |
| **Text Muted** | `#64748B` (Slate 500) | `#9CA3AF` | Metadata, timestamps |

### 4.2 Typography
- **UI Font:** `Inter`, system-ui, `-apple-system`, sans-serif.
- **Monospace Font:** `JetBrains Mono` or `Fira Code` for Peer IDs (`PL-7K92-AB31`), SHA-256 hashes, key fingerprints, RTT/throughput metrics, and ICE candidate types.

### 4.3 Accessibility and Feedback Standards
- All interactive controls must support keyboard navigation and visible focus rings.
- Status badges must pair color with text/icon labels (never color alone) so Direct vs. Relay and Verified vs. Failed remain accessible for color-vision deficiency.
- Destructive actions (`Clear Local History`, `Disconnect Peer`, `Cancel Transfer`) must provide clear visual confirmation.
