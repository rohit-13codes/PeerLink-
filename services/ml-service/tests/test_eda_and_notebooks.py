import json
from pathlib import Path
import pandas as pd
import pytest

from app.eda import compute_descriptive_summary
from app.pipeline import clean_samples_df, clean_transfers_df, compute_early_features

REPO_ROOT = Path(__file__).resolve().parents[3]
SAMPLE_DIR = REPO_ROOT / "data" / "sample"
NOTEBOOKS_DIR = REPO_ROOT / "notebooks"


def test_eda_summary_on_sample_fixtures() -> None:
    transfers = clean_transfers_df(pd.read_csv(SAMPLE_DIR / "sample_transfers.csv"))
    samples = clean_samples_df(pd.read_csv(SAMPLE_DIR / "sample_telemetry.csv"))
    featured = compute_early_features(transfers, samples)

    summary = compute_descriptive_summary(featured, samples)
    assert summary["transfer_count"] == 6
    assert summary["sample_count"] == 9
    assert summary["contains_synthetic"] is True

    # Firefox fixture intentionally omits rtt_ms -> missingness rate must be 1.0
    assert summary["missingness_by_browser"]["firefox"]["rtt_ms_missing_rate"] == 1.0
    assert summary["missingness_by_browser"]["chrome"]["rtt_ms_missing_rate"] == 0.0

    # Route comparison contains both direct and relay
    assert summary["route_comparison"]["direct"]["transfer_count"] == 4
    assert summary["route_comparison"]["relay"]["transfer_count"] == 2
    assert "spearman_correlations" in summary


@pytest.mark.parametrize(
    "notebook_name",
    ["01_data_cleaning.ipynb", "02_eda.ipynb", "03_network_analysis.ipynb"],
)
def test_eda_notebooks_execute_cleanly(notebook_name: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.chdir(REPO_ROOT)
    nb_path = NOTEBOOKS_DIR / notebook_name
    nb = json.loads(nb_path.read_text(encoding="utf-8"))

    code_cells = [
        "".join(cell["source"])
        for cell in nb["cells"]
        if cell.get("cell_type") == "code"
    ]
    assert len(code_cells) >= 1

    exec_globals: dict[str, object] = {"__name__": "__main__"}
    for source in code_cells:
        exec(compile(source, str(nb_path), "exec"), exec_globals)
