from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI
from pydantic import BaseModel, Field

from app.eda import compute_descriptive_summary
from app.ml_models import (
    ANOMALY_FEATURES,
    detect_rolling_rule_anomalies,
    naive_baseline_duration_seconds,
)
from app.pipeline import clean_samples_df, clean_transfers_df, compute_early_features

REPO_ROOT = Path(__file__).resolve().parents[3]
MODELS_DIR = REPO_ROOT / "models"
SAMPLE_DIR = REPO_ROOT / "data" / "sample"

app = FastAPI(title="PeerLink Intelligence API", version="0.2.0")


class DurationPredictionRequest(BaseModel):
    file_size_bytes: int = Field(..., ge=1, le=10_737_418_240)
    chunk_size_bytes: int = Field(default=32_768, ge=1024, le=262_144)
    early_throughput_bps_mean: float | None = Field(default=None, ge=0)
    early_throughput_trend_bps_per_sec: float | None = Field(default=0.0)
    early_rtt_ms_mean: float | None = Field(default=None, ge=0, le=120_000)
    route_type: Literal["direct", "relay", "unknown"] = "direct"
    browser_family: Literal["chrome", "edge", "firefox", "other"] = "chrome"


class AnomalySampleInput(BaseModel):
    anon_transfer_id: str = "live-session"
    throughput_bps: float | None = Field(default=None, ge=0)
    rtt_ms: float | None = Field(default=None, ge=0, le=120_000)
    buffered_amount_bytes: int | None = Field(default=None, ge=0)


class AnomalyDetectionRequest(BaseModel):
    samples: list[AnomalySampleInput] = Field(..., min_length=1, max_length=1000)


def _load_artifact(filename: str) -> dict[str, Any] | None:
    path = MODELS_DIR / filename
    if not path.exists():
        return None
    try:
        loaded = joblib.load(path)
        if isinstance(loaded, dict) and "pipeline" in loaded and "card" in loaded:
            return loaded
    except Exception:
        return None
    return None


@app.get("/health")
def health() -> dict[str, object]:
    """Return Phase 12 readiness status and loaded model versions."""
    dur = _load_artifact("duration_predictor_v1.joblib")
    anom = _load_artifact("anomaly_detector_v1.joblib")
    return {
        "status": "ok",
        "service": "peerlink-ml-service",
        "version": "0.2.0",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "models_loaded": {
            "duration": dur["card"]["model_version"] if dur else None,
            "anomaly": anom["card"]["model_version"] if anom else None,
        },
    }


@app.get("/models")
def list_models() -> dict[str, object]:
    """Return model cards, evaluation metrics, and synthetic provenance metadata."""
    dur = _load_artifact("duration_predictor_v1.joblib")
    anom = _load_artifact("anomaly_detector_v1.joblib")
    return {
        "duration_model": dur["card"] if dur else None,
        "anomaly_model": anom["card"] if anom else None,
    }


@app.post("/predict/duration")
def predict_duration(req: DurationPredictionRequest) -> dict[str, object]:
    """Predict file transfer duration alongside the deterministic math baseline."""
    dur = _load_artifact("duration_predictor_v1.joblib")
    fallback_tp = float(dur["card"].get("fallback_throughput_bps", 10_000_000.0)) if dur else 10_000_000.0

    row = pd.DataFrame(
        [
            {
                "file_size_bytes": req.file_size_bytes,
                "chunk_size_bytes": req.chunk_size_bytes,
                "early_throughput_bps_mean": req.early_throughput_bps_mean
                if req.early_throughput_bps_mean is not None
                else np.nan,
                "early_throughput_trend_bps_per_sec": req.early_throughput_trend_bps_per_sec
                if req.early_throughput_trend_bps_per_sec is not None
                else 0.0,
                "early_rtt_ms_mean": req.early_rtt_ms_mean
                if req.early_rtt_ms_mean is not None
                else np.nan,
                "route_type": req.route_type,
                "browser_family": req.browser_family,
            }
        ]
    )

    baseline_seconds = round(float(naive_baseline_duration_seconds(row, fallback_tp)[0]), 3)

    if not dur:
        return {
            "available": False,
            "prediction_status": "model_unavailable",
            "estimated_duration_seconds": baseline_seconds,
            "baseline_duration_seconds": baseline_seconds,
            "model_version": None,
            "algorithm": "math_baseline_only",
            "contains_synthetic_data": False,
        }

    pipeline = dur["pipeline"]
    card = dur["card"]
    ml_seconds = round(float(max(0.01, pipeline.predict(row[card["features"]])[0])), 3)
    low_confidence = (
        req.early_throughput_bps_mean is None or req.early_throughput_bps_mean <= 0
    )

    return {
        "available": True,
        "prediction_status": "low_confidence" if low_confidence else "experimental_estimate",
        "estimated_duration_seconds": ml_seconds,
        "baseline_duration_seconds": baseline_seconds,
        "model_version": card["model_version"],
        "algorithm": card["selected_algorithm"],
        "beats_baseline": card.get("beats_baseline", False),
        "contains_synthetic_data": card.get("contains_synthetic_data", False),
    }


@app.post("/detect/anomaly")
def detect_anomaly(req: AnomalyDetectionRequest) -> dict[str, object]:
    """Evaluate interval telemetry for unusual throughput degradation as an advisory alert."""
    anom = _load_artifact("anomaly_detector_v1.joblib")
    df = pd.DataFrame([s.model_dump() for s in req.samples])

    rule_flags = detect_rolling_rule_anomalies(df)
    rule_triggered = bool(rule_flags.any())

    iso_triggered = False
    model_version: str | None = None
    if anom:
        model_version = str(anom["card"]["model_version"])
        preds = anom["pipeline"].predict(df[ANOMALY_FEATURES])
        iso_triggered = bool((preds == -1).any())

    is_unusual = rule_triggered or iso_triggered
    advisory_message = (
        "Significant throughput degradation detected — check connection stability."
        if is_unusual
        else "Connection throughput appears within expected range."
    )

    return {
        "is_unusual": is_unusual,
        "severity": "advisory" if is_unusual else "normal",
        "rule_triggered": rule_triggered,
        "isolation_forest_triggered": iso_triggered,
        "advisory_message": advisory_message,
        "model_version": model_version,
        "samples_evaluated": int(len(df)),
    }


@app.get("/analytics/summary")
def analytics_summary() -> dict[str, object]:
    """Return EDA summary metrics computed over sample/processed datasets."""
    transfers_path = SAMPLE_DIR / "sample_ml_transfers.csv"
    telemetry_path = SAMPLE_DIR / "sample_ml_telemetry.csv"
    if not transfers_path.exists() or not telemetry_path.exists():
        return {"available": False, "summary": None}

    raw_transfers = pd.read_csv(transfers_path)
    raw_samples = pd.read_csv(telemetry_path)
    cleaned_transfers = clean_transfers_df(raw_transfers)
    cleaned_samples = clean_samples_df(raw_samples)
    featured = compute_early_features(cleaned_transfers, cleaned_samples)
    if "is_synthetic" in raw_transfers.columns:
        featured["is_synthetic"] = raw_transfers["is_synthetic"]

    summary = compute_descriptive_summary(featured, cleaned_samples)
    return {
        "available": True,
        "summary": summary,
    }
