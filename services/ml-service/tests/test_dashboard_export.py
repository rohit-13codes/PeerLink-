from pathlib import Path
import shutil
import sys
import pandas as pd

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "dashboards"))

from export_powerbi_csv import export_powerbi_tables  # noqa: E402


def test_powerbi_export_generates_expected_csvs() -> None:
    out_dir = Path(__file__).resolve().parent / ".tmp_powerbi_exports"
    shutil.rmtree(out_dir, ignore_errors=True)
    try:
        paths = export_powerbi_tables(output_dir=out_dir)
        assert paths["transfers"].exists()
        assert paths["timeseries"].exists()
        assert paths["models"].exists()

        transfers_df = pd.read_csv(paths["transfers"])
        models_df = pd.read_csv(paths["models"])
        assert len(transfers_df) > 0
        assert "average_throughput_bps" in transfers_df.columns
        assert set(models_df["task"]).issuperset({"duration_regression", "anomaly_detection"})
    finally:
        shutil.rmtree(out_dir, ignore_errors=True)
