"""Export PeerLink cleaned telemetry and ML model evaluation CSVs for Power BI."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

REPO_ROOT = Path(__file__).resolve().parents[1]
ML_APP_ROOT = REPO_ROOT / "services" / "ml-service"
if str(ML_APP_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_APP_ROOT))

from app.pipeline import clean_samples_df, clean_transfers_df, compute_early_features  # noqa: E402


def export_powerbi_tables(
    transfers_csv: Path = REPO_ROOT / "data" / "sample" / "sample_ml_transfers.csv",
    samples_csv: Path = REPO_ROOT / "data" / "sample" / "sample_ml_telemetry.csv",
    models_dir: Path = REPO_ROOT / "models",
    output_dir: Path = REPO_ROOT / "dashboards" / "exports",
) -> dict[str, Path]:
    """Build relational CSV tables ready for Power BI Desktop import."""
    output_dir.mkdir(parents=True, exist_ok=True)

    raw_transfers = pd.read_csv(transfers_csv)
    raw_samples = pd.read_csv(samples_csv)

    cleaned_transfers = clean_transfers_df(raw_transfers)
    cleaned_samples = clean_samples_df(raw_samples)
    featured_transfers = compute_early_features(cleaned_transfers, cleaned_samples)
    if "is_synthetic" in raw_transfers.columns:
        featured_transfers["is_synthetic"] = raw_transfers["is_synthetic"].astype(bool)
    if "is_synthetic" in raw_samples.columns:
        cleaned_samples["is_synthetic"] = raw_samples["is_synthetic"].astype(bool)
    if "is_anomaly" in raw_samples.columns:
        cleaned_samples["is_anomaly"] = raw_samples["is_anomaly"].astype(bool)

    transfers_out = output_dir / "transfers_summary.csv"
    samples_out = output_dir / "telemetry_timeseries.csv"
    models_out = output_dir / "model_comparison.csv"

    featured_transfers.to_csv(transfers_out, index=False)
    cleaned_samples.to_csv(samples_out, index=False)

    model_rows: list[dict[str, object]] = []
    duration_card_path = models_dir / "duration_model_card.json"
    if duration_card_path.exists():
        dur_card = json.loads(duration_card_path.read_text(encoding="utf-8"))
        for model_name, metrics in dur_card.get("metrics", {}).items():
            model_rows.append(
                {
                    "task": "duration_regression",
                    "model_version": dur_card.get("model_version"),
                    "candidate": model_name,
                    "selected": model_name == dur_card.get("selected_algorithm"),
                    "contains_synthetic_data": dur_card.get("contains_synthetic_data", False),
                    **metrics,
                }
            )

    anomaly_card_path = models_dir / "anomaly_model_card.json"
    if anomaly_card_path.exists():
        anom_card = json.loads(anomaly_card_path.read_text(encoding="utf-8"))
        for model_name, metrics in anom_card.get("metrics", {}).items():
            model_rows.append(
                {
                    "task": "anomaly_detection",
                    "model_version": anom_card.get("model_version"),
                    "candidate": model_name,
                    "selected": model_name == "rolling_rule_baseline",
                    "contains_synthetic_data": anom_card.get("contains_synthetic_data", False),
                    **metrics,
                }
            )

    pd.DataFrame(model_rows).to_csv(models_out, index=False)

    return {
        "transfers": transfers_out,
        "timeseries": samples_out,
        "models": models_out,
    }


if __name__ == "__main__":
    paths = export_powerbi_tables()
    for name, path in paths.items():
        print(f"Exported {name}: {path}")
