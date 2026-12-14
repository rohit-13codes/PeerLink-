from pathlib import Path
import shutil
import numpy as np
import pandas as pd
import pytest

from app.pipeline import (
    clean_samples_df,
    clean_transfers_df,
    compute_early_features,
    run_etl_from_csv,
)

SAMPLE_DIR = Path(__file__).resolve().parents[3] / "data" / "sample"


def test_clean_rejects_prohibited_columns() -> None:
    df = pd.DataFrame(
        [
            {
                "anon_transfer_id": "t1",
                "file_size_bytes": 1024,
                "chunk_size_bytes": 16384,
                "duration_seconds": 1.0,
                "route_type": "direct",
                "browser_family": "chrome",
                "transfer_success": True,
                "started_at": "2026-12-14T08:00:00Z",
                "ended_at": "2026-12-14T08:00:01Z",
                "file_name": "private.pdf",
            }
        ]
    )
    with pytest.raises(ValueError, match="Prohibited privacy columns"):
        clean_transfers_df(df)


def test_etl_preserves_missing_stats_as_nan_and_computes_early_features() -> None:
    out_dir = Path(__file__).resolve().parent / ".tmp_pipeline_out"
    shutil.rmtree(out_dir, ignore_errors=True)
    try:
        out_path = run_etl_from_csv(
            SAMPLE_DIR / "sample_transfers.csv",
            SAMPLE_DIR / "sample_telemetry.csv",
            out_dir,
        )
        assert out_path.exists()
        processed = pd.read_csv(out_path)
        assert len(processed) == 6

        # Firefox sample row intentionally lacked rtt_ms -> must stay NaN, never coerced to 0
        firefox_row = processed.loc[processed["browser_family"] == "firefox"].iloc[0]
        assert np.isnan(firefox_row["early_rtt_ms_mean"])
        assert firefox_row["early_throughput_bps_mean"] == pytest.approx(18_150_000.0)

        # Throttled row had a late 10s degradation sample; 2s early window must exclude the 10s drop
        throttled = processed.loc[processed["scenario_code"] == "throttled"].iloc[0]
        assert throttled["early_throughput_bps_mean"] == pytest.approx(19_000_000.0)
    finally:
        shutil.rmtree(out_dir, ignore_errors=True)


def test_clean_samples_drops_negative_rtt_without_zeroing() -> None:
    df = pd.DataFrame(
        [
            {
                "anon_transfer_id": "t1",
                "sampled_at": "2026-12-14T08:00:01Z",
                "rtt_ms": -5.0,
                "throughput_bps": 1000.0,
                "route_type": "direct",
            }
        ]
    )
    cleaned = clean_samples_df(df)
    assert np.isnan(cleaned.iloc[0]["rtt_ms"])
    featured = compute_early_features(
        clean_transfers_df(pd.read_csv(SAMPLE_DIR / "sample_transfers.csv")),
        cleaned,
    )
    assert len(featured) == 6
