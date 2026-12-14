from __future__ import annotations

from typing import Any
import numpy as np
import pandas as pd


def _series_stats(series: pd.Series) -> dict[str, float | int | None]:
    clean = pd.to_numeric(series, errors="coerce").dropna()
    if clean.empty:
        return {
            "count": 0,
            "mean": None,
            "median": None,
            "std": None,
            "iqr": None,
            "p95": None,
        }
    q25 = float(clean.quantile(0.25))
    q75 = float(clean.quantile(0.75))
    return {
        "count": int(len(clean)),
        "mean": round(float(clean.mean()), 4),
        "median": round(float(clean.median()), 4),
        "std": round(float(clean.std(ddof=1)), 4) if len(clean) > 1 else 0.0,
        "iqr": round(q75 - q25, 4),
        "p95": round(float(clean.quantile(0.95)), 4),
    }


def compute_descriptive_summary(
    transfers_df: pd.DataFrame,
    samples_df: pd.DataFrame,
) -> dict[str, Any]:
    """
    Compute reproducible EDA summary statistics, missingness audit by browser,
    route/scenario comparisons, and numeric correlations.
    """
    t_df = transfers_df.copy()
    s_df = samples_df.copy()

    contains_synthetic = bool(
        ("is_synthetic" in t_df.columns and t_df["is_synthetic"].astype(bool).any())
        or ("is_synthetic" in s_df.columns and s_df["is_synthetic"].astype(bool).any())
    )

    if "average_throughput_bps" in t_df.columns:
        t_df["avg_throughput_mbps"] = pd.to_numeric(t_df["average_throughput_bps"], errors="coerce") / 1_000_000.0
    else:
        t_df["avg_throughput_mbps"] = np.nan

    if "initial_throughput_bps" in t_df.columns:
        t_df["initial_throughput_mbps"] = pd.to_numeric(t_df["initial_throughput_bps"], errors="coerce") / 1_000_000.0
    else:
        t_df["initial_throughput_mbps"] = np.nan

    summary_stats = {
        "duration_seconds": _series_stats(t_df["duration_seconds"]) if not t_df.empty else _series_stats(pd.Series(dtype=float)),
        "avg_throughput_mbps": _series_stats(t_df["avg_throughput_mbps"]),
        "initial_throughput_mbps": _series_stats(t_df["initial_throughput_mbps"]),
        "sample_rtt_ms": _series_stats(s_df["rtt_ms"]) if "rtt_ms" in s_df.columns else _series_stats(pd.Series(dtype=float)),
    }

    # Missingness audit stratified by browser family
    missingness_by_browser: dict[str, dict[str, float]] = {}
    if not t_df.empty and not s_df.empty:
        merged_samples = s_df.merge(
            t_df[["anon_transfer_id", "browser_family"]],
            on="anon_transfer_id",
            how="left",
        )
        for browser, grp in merged_samples.groupby("browser_family"):
            missingness_by_browser[str(browser)] = {
                "sample_count": int(len(grp)),
                "rtt_ms_missing_rate": round(float(grp["rtt_ms"].isna().mean()), 4),
                "throughput_bps_missing_rate": round(float(grp["throughput_bps"].isna().mean()), 4),
                "bytes_received_missing_rate": round(float(grp["bytes_received"].isna().mean()), 4)
                if "bytes_received" in grp.columns
                else 1.0,
            }

    # Route comparison (direct vs relay)
    route_comparison: dict[str, dict[str, Any]] = {}
    if not t_df.empty:
        for route, grp in t_df.groupby("route_type"):
            route_samples = s_df.loc[s_df["anon_transfer_id"].isin(grp["anon_transfer_id"])] if not s_df.empty else pd.DataFrame()
            route_comparison[str(route)] = {
                "transfer_count": int(len(grp)),
                "success_rate": round(float(grp["transfer_success"].astype(bool).mean()), 4),
                "avg_throughput_mbps": _series_stats(grp["avg_throughput_mbps"]),
                "duration_seconds": _series_stats(grp["duration_seconds"]),
                "rtt_ms": _series_stats(route_samples["rtt_ms"]) if "rtt_ms" in route_samples.columns else _series_stats(pd.Series(dtype=float)),
            }

    # Scenario comparison
    scenario_comparison: dict[str, dict[str, Any]] = {}
    if not t_df.empty and "scenario_code" in t_df.columns:
        for scenario, grp in t_df.groupby("scenario_code"):
            scenario_comparison[str(scenario)] = {
                "transfer_count": int(len(grp)),
                "success_rate": round(float(grp["transfer_success"].astype(bool).mean()), 4),
                "median_throughput_mbps": _series_stats(grp["avg_throughput_mbps"])["median"],
                "median_duration_seconds": _series_stats(grp["duration_seconds"])["median"],
            }

    # Numeric correlations
    corr_cols = [
        c
        for c in (
            "file_size_bytes",
            "chunk_size_bytes",
            "duration_seconds",
            "avg_throughput_mbps",
            "early_rtt_ms_mean",
            "early_throughput_bps_mean",
        )
        if c in t_df.columns
    ]
    correlations: dict[str, dict[str, float | None]] = {}
    if len(corr_cols) >= 2 and len(t_df) >= 2:
        corr_df = t_df[corr_cols].apply(pd.to_numeric, errors="coerce").corr(method="spearman")
        for row_name in corr_df.index:
            correlations[str(row_name)] = {
                str(col_name): None
                if pd.isna(corr_df.loc[row_name, col_name])
                else round(float(corr_df.loc[row_name, col_name]), 4)
                for col_name in corr_df.columns
            }

    return {
        "transfer_count": int(len(t_df)),
        "sample_count": int(len(s_df)),
        "contains_synthetic": contains_synthetic,
        "summary_stats": summary_stats,
        "missingness_by_browser": missingness_by_browser,
        "route_comparison": route_comparison,
        "scenario_comparison": scenario_comparison,
        "spearman_correlations": correlations,
    }
