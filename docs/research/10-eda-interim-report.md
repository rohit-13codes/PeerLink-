# 10 — Exploratory Data Analysis (EDA) Interim Report

**Project:** PeerLink — Decentralized Peer-to-Peer Communication and Intelligent Network Analytics Platform  
**Phase:** Phase 10 (EDA and Research Comparisons)  

---

## 1. Purpose & Pipeline Validation Status

This interim report documents the reproducible data cleaning, missingness audit, descriptive statistics, and route/scenario comparison pipeline implemented in `services/ml-service/app/eda.py` and `notebooks/01`–`03`.

> **Synthetic Validation Notice:** All metrics currently exercised in CI and notebooks come from the labeled synthetic development fixtures in `data/sample/` (`is_synthetic = true`). Live two-computer experimental measurements across Same-Wi-Fi, Cross-Network, Mobile Hotspot, and Forced TURN Relay scenarios will be analyzed through these exact notebooks once participant/two-device test runs are collected under explicit consent.

---

## 2. Reproducible Notebook Suite

| Notebook | Purpose |
| :--- | :--- |
| `notebooks/01_data_cleaning.ipynb` | Validates schema, enforces prohibited-column privacy checks, preserves missing `getStats()` fields as `NaN`, and extracts opening-2s early features without leakage. |
| `notebooks/02_eda.ipynb` | Computes descriptive statistics (mean, median, IQR, P95), browser missingness rates, and Spearman correlations. |
| `notebooks/03_network_analysis.ipynb` | Compares `direct` vs. `relay` routes, network scenarios, and browser families while flagging synthetic data and confounders. |

---

## 3. Missingness & Confounder Controls

1. **Browser `RTCStatsReport` Missingness Audit:** Firefox/Edge/Chrome expose subtly different `candidate-pair` stats. `compute_descriptive_summary()` computes `rtt_ms_missing_rate`, `throughput_bps_missing_rate`, and `bytes_received_missing_rate` stratified by `browser_family` so missing telemetry is never silently imputed as `0`.
2. **Confounder Stratification:** Comparisons across browsers or scenarios must control for `file_size_bytes`, `chunk_size_bytes`, `route_type`, and time-of-day before drawing conclusions.
3. **Synthetic Separation:** `compute_descriptive_summary()` explicitly sets `contains_synthetic = true` whenever any row carries `is_synthetic = true`, preventing accidental presentation of synthetic benchmarks as empirical results.
