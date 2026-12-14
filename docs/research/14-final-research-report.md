# 14 — PeerLink Final Research & Empirical Benchmark Report

**Project:** PeerLink — Decentralized Peer-to-Peer Communication and Intelligent Network Analytics Platform  
**Phase:** Phase 14 (Research Release)  
**Scope Statement:** Every metric in this report distinguishes directly verified local/synthetic measurements from planned live multi-host WAN trials. No fabricated field measurements are claimed.

---

## 1. Research Questions & Current Findings

| Research Question | Implementation Status | Verified Observed Findings |
| :--- | :--- | :--- |
| **RQ1 — Direct vs. Relay Performance** | Implemented (`PeerConnectionEngine`, `getStats()`, `03_network_analysis.ipynb`) | Synthetic benchmark (`n=16` transfers: 8 `direct`, 8 `relay`) shows higher mean throughput and lower RTT on direct runs (~`19.90 Mbps` aggregate mean, `52.8 ms` mean sample RTT across synthetic direct+relay mix). Real two-browser Edge loopback achieved `52.43 Mbps` (`1 ms` RTT) on Direct host candidates. |
| **RQ2 — LAN vs. Internet Topology** | Scenario runner & `same_wifi` / `cross_network` / `mobile_hotspot` / `forced_relay` tags built | Automated loopback verification complete (`test:e2e`); physical multi-laptop ISP/mobile-hotspot comparisons require operator WAN execution using the Phase 7 runbook. |
| **RQ3 — Browser Consistency** | `detectBrowserMetadata()` + per-browser missingness tracking (`eda.py`) | `RTCStatsReport` missingness rates (`rtt_ms_missing_rate`, `throughput_bps_missing_rate`) are preserved as `NaN` rather than zero-filled, preventing cross-browser distortion. |
| **RQ4 — Duration Prediction vs. Math Baseline** | Implemented (`ml_models.py`, `04_prediction.ipynb`, `FastAPI /predict/duration`) | On current labeled synthetic fixtures (`GroupShuffleSplit` by `experiment_id`, `train=12`, `test=4`), the mathematical baseline $T = \frac{\text{size\_bits}}{\text{early\_throughput}}$ achieved **MAE `0.633s`, RMSE `1.0526s`, $R^2$ `0.9985`**, while `GradientBoostingRegressor` achieved **MAE `13.2062s`, RMSE `15.9332s`, $R^2$ `0.6545`** (`beats_baseline = false`). |
| **RQ5 — Network Anomaly Detection** | Implemented (`ml_models.py`, `05_anomaly_detection.ipynb`, `FastAPI /detect/anomaly`) | Transparent rolling rule (`throughput < 0.55 * rolling_mean`) achieved **Precision `1.0`, Recall `1.0`, F1 `1.0`, False Alarm Rate `0.0`** on held-out synthetic sessions (`test=9`), whereas standalone `IsolationForest` (`train_normal=24`, `test=9`) showed `0.25` false alarm rate when sample diversity was limited. Alerts are surfaced strictly as **advisory** indicators. |

---

## 2. Duration Model Benchmark Table (`models/duration_model_card.json`)

| Candidate Model | MAE (s) | RMSE (s) | MAPE | $R^2$ | Status |
| :--- | ---: | ---: | ---: | ---: | :--- |
| **Deterministic Math Baseline** | `0.6330` | `1.0526` | `0.0124` | `0.9985` | **Best on clean synthetic data** |
| **Gradient Boosting Regressor** | `13.2062` | `15.9332` | `0.6034` | `0.6545` | Selected ML (`v1.0.0`, `beats_baseline: false`) |
| **Random Forest Regressor** | `13.6848` | `19.1252` | `0.9330` | `0.5023` | Evaluated |
| **Linear Regression** | `15.1195` | `18.0845` | `1.1104` | `0.5549` | Evaluated |

### Key Analytical Insight
On small, clean synthetic transfers where opening throughput stays close to overall transfer speed, simple physics ($T = \text{bits}/\text{bps}$) is strongly superior to high-variance ML regressors. PeerLink explicitly preserves `beats_baseline: false` in the model registry and UI rather than overclaiming ML improvement, and is ready to re-evaluate once larger noisy cross-network datasets accumulate under opt-in consent.

---

## 3. Reproducible Engineering & System Benchmarks (Phase 13 Observed)

- **Transfer Engine (`12 MiB` Backpressure Benchmark):** `64 KiB` chunks completed in `123 ms` (`node` in-memory transport simulation) with exact SHA-256 verification under `bufferedAmount` flow control.
- **Signaling Concurrency Load (`10` Simultaneous Pairs):** `10` pairs (`20` sockets) completed `peer:request` → `peer:accept` → `rtc:offer` negotiation in `540 ms` (`453 ms`–`540 ms` across runs).
- **Live Microsoft Edge Two-Browser E2E:** Full signup, ECDSA P-256 challenge-response (`Identity: Key Verified`), real WebRTC DataChannel chat + IndexedDB persistence, `256 KB` SHA-256 chunked file transfer, offer rejection, `0` telemetry uploads with consent off, and live FastAPI prediction completed in `7.8s` (`12.4s` total Playwright run).

---

## 4. Ethics, Privacy & Limitations

- Opt-in default-off consent is verified in API tests, React UI tests, and live Playwright network monitors.
- Message plaintext, uploaded file bytes, filenames, and raw client IP addresses are excluded from telemetry tables and logs.
- Multi-host ISP/mobile-hotspot VPS trials remain an external field step documented in [07-lan-and-internet-setup.md](../networking/07-lan-and-internet-setup.md) and [14-deployment-runbook.md](../deployment/14-deployment-runbook.md).
