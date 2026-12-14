# 05 — Research Methodology

**Project:** PeerLink — Decentralized Peer-to-Peer Communication and Intelligent Network Analytics Platform  
**Phase:** Phase 0 (Planning & Documentation)  
**Version:** 1.0  

---

## 1. Research Purpose

Beyond building a functional WebRTC communication tool, PeerLink includes **PeerLink Intelligence** and **PeerLink Research Lab** to empirically measure real-world browser P2P performance, validate whether Machine Learning improves file-transfer duration estimation over classical physics/math baselines, and detect network degradation anomalies in real time.

---

## 2. Research Questions

1. **RQ1 (Direct vs. Relay Performance):** How do throughput, round-trip time (RTT), and transfer success rate differ between direct WebRTC DataChannel connections (`host` / `srflx`) and TURN-relayed (`relay`) connections?
2. **RQ2 (LAN vs. Internet Topology):** What performance variance exists across Same-Wi-Fi (LAN), cross-network broadband, and mobile hotspot environments?
3. **RQ3 (Browser Consistency):** Do Chrome, Edge, and Firefox exhibit measurable differences in DataChannel throughput, buffer behavior, or `getStats()` metric availability?
4. **RQ4 (Duration Prediction vs. Baseline):** Can regression models trained on early transfer telemetry and connection metadata outperform the deterministic baseline $T \approx \frac{\text{File size in bits}}{\text{Measured throughput in bps}}$ on unseen network sessions?
5. **RQ5 (Anomaly Detection):** How reliably can statistical thresholds and Isolation Forest detect sudden throughput degradation or instability without generating excessive false alarms?

---

## 3. Experimental Design

### 3.1 Test Environments and Scenarios
Controlled experiments will be tagged with an `experiment_session` record across five scenarios:

| Scenario Tag | Network Setup | Expected Route |
| :--- | :--- | :--- |
| `same_wifi` | Peer A and Peer B on the same local Wi-Fi router | `direct` (`host`) |
| `cross_network` | Peer A on home Wi-Fi, Peer B on separate ISP | `direct` (`srflx` / `prflx`) or `relay` |
| `mobile_hotspot` | One peer tethered via cellular 4G/5G hotspot | `direct` or `relay` (symmetric/CGNAT) |
| `forced_relay` | WebRTC `iceTransportPolicy: 'relay'` via `coturn` | `relay` |
| `throttled` | Controlled bandwidth/latency throttling (DevTools/OS shaping) | `direct` or `relay` (for anomaly testing) |

### 3.2 Controlled Variables
- File sizes tested across standardized tiers: `1 MB`, `10 MB`, `25 MB`, `50 MB`, `100 MB`.
- Chunk sizes benchmarked: `16 KB`, `32 KB`, `64 KB`.
- Browsers tested: Chrome, Edge, Firefox.

---

## 4. Dataset Design

PeerLink produces two linked datasets (exported from PostgreSQL into `data/raw/` and cleaned into `data/processed/`):

### 4.1 Transfer Session Summary Dataset (`transfer_sessions`)
One row per transfer experiment:
- `anon_transfer_id` (random identifier)
- `experiment_id` & `network_scenario`
- `file_size_bytes`, `chunk_size_bytes`
- `connection_route` (`direct` | `relay`)
- `initial_throughput_mbps` (measured during first 2 seconds / opening N chunks)
- `average_throughput_mbps`
- `duration_seconds` (target variable for Model 1)
- `reconnect_count`
- `browser_family` (`chrome` | `edge` | `firefox`)
- `transfer_success` (boolean / status)

### 4.2 Time-Series Telemetry Dataset (`network_telemetry`)
Timestamped samples (e.g., every 1 second during active transfer) per `anon_transfer_id`:
- `recorded_at`, elapsed seconds
- `rtt_ms` (from `RTCStatsReport` `candidate-pair.currentRoundTripTime`)
- `throughput_mbps` (interval bytes / interval seconds)
- `bytes_transferred`
- `buffered_amount_bytes`
- `route_type`, `ice_candidate_pair_state`

*Note:* Missing browser-specific `RTCStatsReport` fields are explicitly recorded as `null` and handled during Phase 10 data cleaning.

---

## 5. Exploratory Data Analysis (EDA) Plan (Phase 10)
Implemented in `notebooks/01_data_cleaning.ipynb`, `02_eda.ipynb`, and `03_network_analysis.ipynb`:
- Missing-value audit by browser family (`getStats()` field coverage).
- Outlier detection (e.g., stalled tabs, abrupt disconnects) and cleaning rules documented reproducibly.
- Summary statistics (mean, median, IQR, P95) for RTT and throughput.
- Correlation matrix (RTT, chunk size, buffer depth, route type vs. throughput/duration).
- Hypothesis testing / visual comparison: Direct vs. TURN Relay, LAN vs. Internet, Chrome vs. Firefox vs. Edge.

---

## 6. Machine Learning Methodology (Phase 11)

### 6.1 Data Leakage Prevention (Critical Rule)
- **Group-based Train/Test Split:** Splits MUST be grouped by `experiment_session` (or independent day/network session), **never** a random row split across time-series snapshots or related runs of the same session.
- Only features observable *before or at the early prediction window* (file size, initial throughput, early rolling throughput trend, initial RTT, route type, chunk size, browser family) may be used to predict total `duration_seconds`. Post-hoc features (like `average_throughput` across the entire completed transfer) are strictly forbidden as inputs.

### 6.2 Model 1 — File Transfer Duration Prediction
- **Baseline:**
  $$T_{\text{baseline}} = \frac{\text{file\_size\_bytes} \times 8}{\text{initial\_throughput\_bps}}$$
- **Candidate Models (`notebooks/04_prediction.ipynb`):**
  1. Linear Regression (interpretable linear baseline)
  2. Random Forest Regressor
  3. Gradient Boosting Regressor
- **Evaluation Metrics:** MAE (seconds), RMSE (seconds), MAPE (%), and $R^2$ on held-out experiment sessions.
- **Success Criterion:** The selected ML model is marked successful **only if** it achieves lower MAE/RMSE/MAPE than $T_{\text{baseline}}$ on genuinely unseen network sessions.

### 6.3 Model 2 — Network Anomaly Detection
- **Approach (`notebooks/05_anomaly_detection.ipynb`):**
  - Rolling window statistics (rolling mean & rolling standard deviation of interval throughput and RTT).
  - Unsupervised **Isolation Forest** trained on normal stable transfer intervals.
- **Evaluation:** Evaluated on `throttled` and real degraded sessions using precision, recall, F1-score (against tagged throttling timestamps), and false-positive rate on stable LAN runs.
- **Product Framing:** Output is surfaced as an **advisory alert** (*"Significant throughput degradation detected — check connection stability"*) rather than claiming root-cause diagnosis.

---

## 7. Reproducibility and Reporting Deliverables
- All notebooks run deterministically with fixed random seeds (`random_state=42`).
- Sample anonymized dataset committed under `data/sample/` (real private user data never committed).
- Trained artifacts and metrics logged to `model_registry` and `models/`.
- Findings summarized in a final technical research report and Power BI dashboard (`dashboards/`).
