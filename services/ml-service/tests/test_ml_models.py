import json
from pathlib import Path
import shutil
import joblib
import pandas as pd
import pytest

from app.ml_models import (
    assert_no_feature_leakage,
    detect_rolling_rule_anomalies,
    group_train_test_split,
    train_and_evaluate_anomaly_models,
    train_and_evaluate_duration_models,
)
from app.pipeline import clean_samples_df, clean_transfers_df, compute_early_features

REPO_ROOT = Path(__file__).resolve().parents[3]
SAMPLE_DIR = REPO_ROOT / "data" / "sample"
NOTEBOOKS_DIR = REPO_ROOT / "notebooks"


def test_leakage_guard_and_group_split() -> None:
    with pytest.raises(ValueError, match="leakage"):
        assert_no_feature_leakage(["file_size_bytes", "average_throughput_bps"])

    df = clean_transfers_df(pd.read_csv(SAMPLE_DIR / "sample_ml_transfers.csv"))
    train_df, test_df = group_train_test_split(df, group_col="experiment_id")
    assert set(train_df["experiment_id"]).isdisjoint(set(test_df["experiment_id"]))


def test_duration_and_anomaly_models_train_evaluate_and_serialize() -> None:
    raw_transfers = pd.read_csv(SAMPLE_DIR / "sample_ml_transfers.csv")
    raw_samples = pd.read_csv(SAMPLE_DIR / "sample_ml_telemetry.csv")

    transfers = clean_transfers_df(raw_transfers)
    samples = clean_samples_df(raw_samples)
    featured = compute_early_features(transfers, samples, window_seconds=2.0)
    featured["is_synthetic"] = raw_transfers["is_synthetic"]
    samples["is_anomaly"] = raw_samples["is_anomaly"].astype(bool)
    samples["is_synthetic"] = raw_samples["is_synthetic"].astype(bool)

    out_dir = Path(__file__).resolve().parent / ".tmp_models_out"
    shutil.rmtree(out_dir, ignore_errors=True)
    try:
        dur_card = train_and_evaluate_duration_models(featured, model_dir=out_dir)
        assert dur_card["contains_synthetic_data"] is True
        assert set(dur_card["train_groups"]).isdisjoint(set(dur_card["test_groups"]))
        assert "naive_baseline" in dur_card["metrics"]
        assert "random_forest" in dur_card["metrics"]
        assert "gradient_boosting" in dur_card["metrics"]
        assert (out_dir / "duration_predictor_v1.joblib").exists()
        assert (out_dir / "duration_model_card.json").exists()

        loaded = joblib.load(out_dir / "duration_predictor_v1.joblib")
        pred = loaded["pipeline"].predict(featured[dur_card["features"]].iloc[[0]])
        assert float(pred[0]) > 0

        anom_card = train_and_evaluate_anomaly_models(samples, model_dir=out_dir)
        assert anom_card["contains_synthetic_data"] is True
        assert "rolling_rule_baseline" in anom_card["metrics"]
        assert "isolation_forest" in anom_card["metrics"]
        assert (out_dir / "anomaly_detector_v1.joblib").exists()

        rule_flags = detect_rolling_rule_anomalies(
            samples.loc[samples["anon_transfer_id"] == "21111111-1111-4111-8111-111111111108"]
        )
        assert bool(rule_flags[-1]) is True
    finally:
        shutil.rmtree(out_dir, ignore_errors=True)


@pytest.mark.parametrize(
    "notebook_name",
    ["04_prediction.ipynb", "05_anomaly_detection.ipynb"],
)
def test_ml_notebooks_execute_cleanly(notebook_name: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.chdir(REPO_ROOT)
    nb_path = NOTEBOOKS_DIR / notebook_name
    nb = json.loads(nb_path.read_text(encoding="utf-8"))

    code_cells = [
        "".join(cell["source"])
        for cell in nb["cells"]
        if cell.get("cell_type") == "code"
    ]
    exec_globals: dict[str, object] = {"__name__": "__main__"}
    for source in code_cells:
        exec(compile(source, str(nb_path), "exec"), exec_globals)
