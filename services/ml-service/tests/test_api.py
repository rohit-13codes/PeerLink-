from pathlib import Path
from fastapi.testclient import TestClient
import pandas as pd

from app.main import MODELS_DIR, app
from app.ml_models import train_and_evaluate_anomaly_models, train_and_evaluate_duration_models
from app.pipeline import clean_samples_df, clean_transfers_df, compute_early_features

REPO_ROOT = Path(__file__).resolve().parents[3]
SAMPLE_DIR = REPO_ROOT / "data" / "sample"


def _ensure_models_present() -> None:
    if (MODELS_DIR / "duration_predictor_v1.joblib").exists() and (
        MODELS_DIR / "anomaly_detector_v1.joblib"
    ).exists():
        return
    raw_t = pd.read_csv(SAMPLE_DIR / "sample_ml_transfers.csv")
    raw_s = pd.read_csv(SAMPLE_DIR / "sample_ml_telemetry.csv")
    featured = compute_early_features(clean_transfers_df(raw_t), clean_samples_df(raw_s))
    featured["is_synthetic"] = raw_t["is_synthetic"]
    samples = clean_samples_df(raw_s)
    samples["is_anomaly"] = raw_s["is_anomaly"].astype(bool)
    samples["is_synthetic"] = raw_s["is_synthetic"].astype(bool)
    train_and_evaluate_duration_models(featured, model_dir=MODELS_DIR)
    train_and_evaluate_anomaly_models(samples, model_dir=MODELS_DIR)


def test_ml_endpoints_predict_detect_and_summarize() -> None:
    _ensure_models_present()
    client = TestClient(app)

    models_res = client.get("/models")
    assert models_res.status_code == 200
    assert models_res.json()["duration_model"]["model_version"] == "v1.0.0"

    pred_res = client.post(
        "/predict/duration",
        json={
            "file_size_bytes": 26_214_400,
            "chunk_size_bytes": 32_768,
            "early_throughput_bps_mean": 18_000_000,
            "early_rtt_ms_mean": None,
            "route_type": "direct",
            "browser_family": "firefox",
        },
    )
    assert pred_res.status_code == 200
    pred_body = pred_res.json()
    assert pred_body["available"] is True
    assert pred_body["prediction_status"] == "experimental_estimate"
    assert pred_body["estimated_duration_seconds"] > 0
    assert pred_body["baseline_duration_seconds"] > 0

    low_conf_res = client.post(
        "/predict/duration",
        json={
            "file_size_bytes": 10_485_760,
            "route_type": "relay",
        },
    )
    assert low_conf_res.status_code == 200
    assert low_conf_res.json()["prediction_status"] == "low_confidence"

    normal_res = client.post(
        "/detect/anomaly",
        json={
            "samples": [
                {"throughput_bps": 20_000_000, "rtt_ms": 24.0, "buffered_amount_bytes": 32768},
                {"throughput_bps": 19_800_000, "rtt_ms": 25.0, "buffered_amount_bytes": 32768},
                {"throughput_bps": 19_500_000, "rtt_ms": 24.5, "buffered_amount_bytes": 32768},
            ]
        },
    )
    assert normal_res.status_code == 200
    assert normal_res.json()["severity"] == "normal"

    drop_res = client.post(
        "/detect/anomaly",
        json={
            "samples": [
                {"throughput_bps": 20_000_000, "rtt_ms": 24.0, "buffered_amount_bytes": 32768},
                {"throughput_bps": 19_500_000, "rtt_ms": 25.0, "buffered_amount_bytes": 32768},
                {"throughput_bps": 3_200_000, "rtt_ms": 185.0, "buffered_amount_bytes": 800000},
            ]
        },
    )
    assert drop_res.status_code == 200
    assert drop_res.json()["is_unusual"] is True
    assert drop_res.json()["severity"] == "advisory"

    summary_res = client.get("/analytics/summary")
    assert summary_res.status_code == 200
    assert summary_res.json()["available"] is True
    assert summary_res.json()["summary"]["contains_synthetic"] is True
