from __future__ import annotations

from pathlib import Path
import numpy as np
import pandas as pd

PROHIBITED_COLUMNS = {
    "file_name",
    "filename",
    "message",
    "text",
    "body",
    "email",
    "ip_address",
    "peer_id",
    "password",
    "token",
}

REQUIRED_TRANSFER_COLUMNS = {
    "anon_transfer_id",
    "file_size_bytes",
    "chunk_size_bytes",
    "duration_seconds",
    "route_type",
    "browser_family",
    "transfer_success",
    "started_at",
    "ended_at",
}

REQUIRED_SAMPLE_COLUMNS = {
    "anon_transfer_id",
    "sampled_at",
    "rtt_ms",
    "throughput_bps",
    "route_type",
}


def assert_no_prohibited_columns(df: pd.DataFrame) -> None:
    lowered = {col.lower(): col for col in df.columns}
    found = [lowered[p] for p in PROHIBITED_COLUMNS if p in lowered]
    if found:
        raise ValueError(f"Prohibited privacy columns detected: {sorted(found)}")


def clean_transfers_df(raw_df: pd.DataFrame) -> pd.DataFrame:
    """Validate and clean transfer-session summary telemetry while preserving missing metrics as NaN."""
    assert_no_prohibited_columns(raw_df)
    missing = REQUIRED_TRANSFER_COLUMNS - set(raw_df.columns)
    if missing:
        raise ValueError(f"Missing required transfer columns: {sorted(missing)}")

    df = raw_df.copy()
    df = df.drop_duplicates(subset=["anon_transfer_id"], keep="first")

    for col in ("file_size_bytes", "chunk_size_bytes", "duration_seconds"):
        df[col] = pd.to_numeric(df[col], errors="coerce")

    for opt_col in ("initial_throughput_bps", "average_throughput_bps", "reconnect_count"):
        if opt_col in df.columns:
            df[opt_col] = pd.to_numeric(df[opt_col], errors="coerce")

    df["started_at"] = pd.to_datetime(df["started_at"], utc=True, errors="coerce")
    df["ended_at"] = pd.to_datetime(df["ended_at"], utc=True, errors="coerce")
    df["transfer_success"] = df["transfer_success"].astype(bool)

    valid_mask = (
        df["anon_transfer_id"].notna()
        & (df["file_size_bytes"] > 0)
        & (df["chunk_size_bytes"] >= 1024)
        & (df["duration_seconds"] >= 0)
        & df["started_at"].notna()
        & df["ended_at"].notna()
    )
    df = df.loc[valid_mask].copy()

    df["route_type"] = (
        df["route_type"]
        .where(df["route_type"].isin(["direct", "relay", "unknown"]), "unknown")
    )
    df["browser_family"] = (
        df["browser_family"]
        .where(df["browser_family"].isin(["chrome", "edge", "firefox", "other"]), "other")
    )
    return df.reset_index(drop=True)


def clean_samples_df(raw_df: pd.DataFrame) -> pd.DataFrame:
    """Validate and clean timestamped network_telemetry samples, preserving null stats as NaN."""
    assert_no_prohibited_columns(raw_df)
    missing = REQUIRED_SAMPLE_COLUMNS - set(raw_df.columns)
    if missing:
        raise ValueError(f"Missing required sample columns: {sorted(missing)}")

    df = raw_df.copy()
    df["sampled_at"] = pd.to_datetime(df["sampled_at"], utc=True, errors="coerce")
    for col in ("rtt_ms", "throughput_bps", "bytes_sent", "bytes_received", "buffered_amount_bytes"):
        if col in df.columns:
            df[col] = pd.to_numeric(df[col], errors="coerce")

    df = df.loc[df["anon_transfer_id"].notna() & df["sampled_at"].notna()].copy()
    if "rtt_ms" in df.columns:
        df.loc[df["rtt_ms"] < 0, "rtt_ms"] = np.nan
    if "throughput_bps" in df.columns:
        df.loc[df["throughput_bps"] < 0, "throughput_bps"] = np.nan

    return df.sort_values(["anon_transfer_id", "sampled_at"]).reset_index(drop=True)


def compute_early_features(
    transfers_df: pd.DataFrame,
    samples_df: pd.DataFrame,
    window_seconds: float = 2.0,
) -> pd.DataFrame:
    """
    Compute early-transfer features strictly from the opening window (<= window_seconds)
    to prevent target leakage during duration prediction training.
    """
    if transfers_df.empty:
        return transfers_df.copy()

    start_lookup = transfers_df.set_index("anon_transfer_id")["started_at"].to_dict()
    rows: list[dict[str, object]] = []

    samples_by_transfer = (
        {tid: grp for tid, grp in samples_df.groupby("anon_transfer_id")}
        if not samples_df.empty
        else {}
    )

    for tid, start_ts in start_lookup.items():
        grp = samples_by_transfer.get(tid)
        if grp is None or grp.empty:
            rows.append(
                {
                    "anon_transfer_id": tid,
                    "early_sample_count": 0,
                    "early_rtt_ms_mean": np.nan,
                    "early_throughput_bps_mean": np.nan,
                    "early_throughput_trend_bps_per_sec": np.nan,
                }
            )
            continue

        elapsed = (grp["sampled_at"] - start_ts).dt.total_seconds()
        early = grp.loc[(elapsed >= 0) & (elapsed <= window_seconds)].copy()
        if early.empty:
            early = grp.iloc[[0]].copy()
            early_elapsed = (early["sampled_at"] - start_ts).dt.total_seconds()
        else:
            early_elapsed = elapsed.loc[early.index]

        valid_tp = early["throughput_bps"].dropna()
        if len(valid_tp) >= 2:
            x = early_elapsed.loc[valid_tp.index].to_numpy(dtype=float)
            y = valid_tp.to_numpy(dtype=float)
            trend = float(np.polyfit(x, y, 1)[0]) if np.ptp(x) > 0 else 0.0
        else:
            trend = 0.0 if len(valid_tp) == 1 else float("nan")

        rows.append(
            {
                "anon_transfer_id": tid,
                "early_sample_count": int(len(early)),
                "early_rtt_ms_mean": float(early["rtt_ms"].mean())
                if early["rtt_ms"].notna().any()
                else np.nan,
                "early_throughput_bps_mean": float(valid_tp.mean())
                if not valid_tp.empty
                else np.nan,
                "early_throughput_trend_bps_per_sec": trend,
            }
        )

    early_df = pd.DataFrame(rows)
    return transfers_df.merge(early_df, on="anon_transfer_id", how="left")


def run_etl_from_csv(
    transfers_csv: Path,
    samples_csv: Path,
    output_dir: Path,
    window_seconds: float = 2.0,
) -> Path:
    """Load raw CSV exports, clean, engineer early features, and persist processed dataset."""
    raw_transfers = pd.read_csv(transfers_csv)
    raw_samples = pd.read_csv(samples_csv)

    cleaned_transfers = clean_transfers_df(raw_transfers)
    cleaned_samples = clean_samples_df(raw_samples)
    featured = compute_early_features(cleaned_transfers, cleaned_samples, window_seconds=window_seconds)

    output_dir.mkdir(parents=True, exist_ok=True)
    out_transfers = output_dir / "processed_transfers.csv"
    out_samples = output_dir / "processed_telemetry.csv"
    featured.to_csv(out_transfers, index=False)
    cleaned_samples.to_csv(out_samples, index=False)
    return out_transfers
