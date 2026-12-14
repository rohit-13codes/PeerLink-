# PeerLink Sample Telemetry Dataset (`data/sample/`)

> **Important:** The CSV files in `data/sample/` are **SYNTHETIC** development fixtures (`is_synthetic = true`) created solely to test the Phase 9–12 ETL, EDA, and ML code paths before real two-computer observations are collected. Do **not** cite synthetic fixtures as real experimental findings in reports or resumes.

## Files
- `sample_transfers.csv` — Synthetic transfer-session summary records across `same_wifi`, `cross_network`, `mobile_hotspot`, `forced_relay`, and `throttled` scenarios.
- `sample_telemetry.csv` — Timestamped intra-transfer telemetry rows linked by `anon_transfer_id`, including deliberate missing `rtt_ms` values (`""` / `NaN`) to test nullable browser `getStats()` handling.
