# 11 — PeerLink ML Model Cards

**Project:** PeerLink — PeerLink Intelligence  
**Phase:** Phase 11 (Machine Learning Development)  
**Feature Schema Version:** `1.0.0`  

---

## Model 1 — `transfer_duration_predictor` (`v1.0.0`)

- **Purpose:** Estimate expected file-transfer duration (seconds) from pre-transfer metadata and opening 2-second WebRTC throughput/RTT telemetry.
- **Intended Use:** Informational estimate in PeerLink File Transfers (`Experimental estimate` alongside the deterministic math baseline).
- **Candidate Algorithms:** `LinearRegression`, `RandomForestRegressor`, `GradientBoostingRegressor` (`random_state=42`), benchmarked against:
  $$T_{\text{baseline}} = \frac{\text{file\_size\_bytes} \times 8}{\text{early\_throughput\_bps\_mean}}$$
- **Leakage Safeguards:**
  - `assert_no_feature_leakage()` forbids post-hoc columns (`average_throughput_bps`, `duration_seconds`, `ended_at`, `transfer_success`, `status`).
  - `GroupShuffleSplit` grouped by `experiment_id` ensures zero session overlap between train and held-out test sets.
- **Limitations:** Current serialized `v1.0.0` pipeline validation artifacts are trained on labeled synthetic benchmark fixtures (`contains_synthetic_data: true`) and must be re-evaluated on real two-computer telemetry before claiming empirical outperformance.

---

## Model 2 — `network_anomaly_detector` (`v1.0.0`)

- **Purpose:** Flag unusual intra-transfer throughput drops or RTT spikes during active WebRTC sessions.
- **Methods Compared:**
  1. Transparent rolling-mean rule (`throughput_bps < 0.55 * rolling_prior_mean`).
  2. Unsupervised `IsolationForest(contamination=0.1, random_state=42)` trained exclusively on normal baseline intervals.
- **Non-Goals / Guardrails:** Outputs are surfaced strictly as **advisory alerts** (*"Unusual network condition detected — check connection stability"*), never as a claim that PeerLink diagnosed the exact physical/ISP root cause.
