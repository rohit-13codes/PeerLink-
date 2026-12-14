# PeerLink Analytics & Power BI Dashboard Guide

This directory contains the reproducible CSV export generator for building the **PeerLink Network Analytics & ML Evaluation Dashboard** in Power BI Desktop.

## 1. Export Clean Datasets

Run from the repository root using the Python ML virtual environment:

```powershell
services\ml-service\.venv\Scripts\python.exe dashboards\export_powerbi_csv.py
```

This generates three relational CSV files in `dashboards/exports/`:
1. `transfers_summary.csv` — Per-transfer summary, early opening-2s features, route classification (`direct` vs. `relay`), duration, and `is_synthetic` provenance flag.
2. `telemetry_timeseries.csv` — Interval `getStats()` samples (`rtt_ms`, `throughput_bps`, `buffered_amount_bytes`, `is_anomaly`).
3. `model_comparison.csv` — Model evaluation metrics (`naive_baseline`, `linear_regression`, `random_forest`, `gradient_boosting`, `rolling_rule_baseline`, `isolation_forest`).

## 2. Recommended Power BI Visuals (Blueprint Section 8E)

| Visual | Table & Fields |
| :--- | :--- |
| **KPI: Average Throughput (Mbps)** | `transfers_summary`: `AVERAGE(average_throughput_bps) / 1000000` |
| **KPI: Average RTT (ms)** | `telemetry_timeseries`: `AVERAGE(rtt_ms)` (ignoring blanks) |
| **KPI: Transfer Success Rate** | `transfers_summary`: `DIVIDE(COUNTROWS(FILTER(transfers_summary, [transfer_success]=TRUE())), COUNTROWS(transfers_summary))` |
| **Direct vs. Relay Comparison** | Clustered Bar Chart: Axis = `route_type`, Values = Avg Throughput & Avg RTT |
| **Transfer Duration Distribution** | Histogram / Bin on `duration_seconds` segmented by `route_type` |
| **Prediction Baseline vs. ML** | Bar Chart from `model_comparison` (`mae_seconds`, `rmse_seconds`, `r2` filtered by `task = "duration_regression"`) |
| **Network Anomalies Timeline** | Line Chart on `telemetry_timeseries` (`sampled_at` vs. `throughput_bps` with `is_anomaly` legend) |
| **Browser Performance Breakdown** | Bar Chart: Axis = `browser_family`, Values = `average_throughput_bps` |

> Always add a report filter or banner referencing `contains_synthetic_data` / `is_synthetic` so synthetic benchmark baselines are clearly distinguished from live two-computer trials.
