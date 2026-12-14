from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import (
    GradientBoostingRegressor,
    IsolationForest,
    RandomForestRegressor,
)
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LinearRegression
from sklearn.metrics import (
    mean_absolute_error,
    mean_absolute_percentage_error,
    precision_recall_fscore_support,
    r2_score,
    root_mean_squared_error,
)
from sklearn.model_selection import GroupShuffleSplit
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

FEATURE_SCHEMA_VERSION = "1.0.0"

NUMERIC_DURATION_FEATURES = [
    "file_size_bytes",
    "chunk_size_bytes",
    "early_throughput_bps_mean",
    "early_throughput_trend_bps_per_sec",
    "early_rtt_ms_mean",
]
CATEGORICAL_DURATION_FEATURES = ["route_type", "browser_family"]
ALLOWED_DURATION_FEATURES = NUMERIC_DURATION_FEATURES + CATEGORICAL_DURATION_FEATURES

FORBIDDEN_LEAKAGE_COLUMNS = {
    "average_throughput_bps",
    "duration_seconds",
    "ended_at",
    "transfer_success",
    "status",
}

ANOMALY_FEATURES = ["throughput_bps", "rtt_ms", "buffered_amount_bytes"]


def assert_no_feature_leakage(feature_columns: list[str]) -> None:
    leaked = sorted(set(feature_columns).intersection(FORBIDDEN_LEAKAGE_COLUMNS))
    if leaked:
        raise ValueError(f"Target/post-hoc leakage columns forbidden in features: {leaked}")


def group_train_test_split(
    df: pd.DataFrame,
    group_col: str = "experiment_id",
    test_size: float = 0.25,
    random_state: int = 42,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Split rows strictly by session/experiment group so no session spans train and test."""
    groups = df[group_col].fillna(df.get("anon_transfer_id", pd.Series(df.index, index=df.index)))
    unique_groups = groups.nunique()
    if unique_groups < 2:
        raise ValueError("Need at least 2 distinct experiment groups for group-based split")

    splitter = GroupShuffleSplit(n_splits=1, test_size=test_size, random_state=random_state)
    train_idx, test_idx = next(splitter.split(df, groups=groups))

    train_groups = set(groups.iloc[train_idx])
    test_groups = set(groups.iloc[test_idx])
    if not train_groups.isdisjoint(test_groups):
        raise AssertionError("Group leakage detected between train and test splits")

    return df.iloc[train_idx].copy(), df.iloc[test_idx].copy()


def naive_baseline_duration_seconds(
    df: pd.DataFrame,
    fallback_throughput_bps: float,
) -> np.ndarray:
    """Deterministic mathematical estimate: T = (file_size_bytes * 8) / early_throughput_bps."""
    size_bits = pd.to_numeric(df["file_size_bytes"], errors="coerce").to_numpy(dtype=float) * 8.0
    tp = pd.to_numeric(df["early_throughput_bps_mean"], errors="coerce").to_numpy(dtype=float)
    safe_tp = np.where(np.isnan(tp) | (tp <= 0), fallback_throughput_bps, tp)
    return size_bits / np.maximum(safe_tp, 1.0)


def _regression_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict[str, float]:
    return {
        "mae_seconds": round(float(mean_absolute_error(y_true, y_pred)), 4),
        "rmse_seconds": round(float(root_mean_squared_error(y_true, y_pred)), 4),
        "mape": round(float(mean_absolute_percentage_error(y_true, y_pred)), 4),
        "r2": round(float(r2_score(y_true, y_pred)), 4) if len(y_true) >= 2 else 0.0,
    }


def _build_duration_preprocessor() -> ColumnTransformer:
    numeric_pipe = Pipeline(
        [
            ("imputer", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
        ]
    )
    categorical_pipe = Pipeline(
        [
            ("imputer", SimpleImputer(strategy="most_frequent")),
            ("encoder", OneHotEncoder(handle_unknown="ignore")),
        ]
    )
    return ColumnTransformer(
        [
            ("num", numeric_pipe, NUMERIC_DURATION_FEATURES),
            ("cat", categorical_pipe, CATEGORICAL_DURATION_FEATURES),
        ]
    )


def train_and_evaluate_duration_models(
    featured_df: pd.DataFrame,
    model_dir: Path | None = None,
    model_version: str = "v1.0.0",
    random_state: int = 42,
) -> dict[str, Any]:
    """
    Train Linear Regression, Random Forest, and Gradient Boosting duration predictors
    using group-based splitting and evaluate against the mathematical baseline.
    """
    assert_no_feature_leakage(ALLOWED_DURATION_FEATURES)
    df = featured_df.loc[featured_df["duration_seconds"].notna()].copy()
    for col in ALLOWED_DURATION_FEATURES:
        if col not in df.columns:
            df[col] = np.nan

    train_df, test_df = group_train_test_split(df, group_col="experiment_id", random_state=random_state)

    X_train = train_df[ALLOWED_DURATION_FEATURES]
    y_train = train_df["duration_seconds"].to_numpy(dtype=float)
    X_test = test_df[ALLOWED_DURATION_FEATURES]
    y_test = test_df["duration_seconds"].to_numpy(dtype=float)

    train_tp = pd.to_numeric(train_df["early_throughput_bps_mean"], errors="coerce").dropna()
    fallback_tp = float(train_tp.median()) if not train_tp.empty else 10_000_000.0

    baseline_pred = naive_baseline_duration_seconds(test_df, fallback_tp)
    metrics_table: dict[str, dict[str, float]] = {
        "naive_baseline": _regression_metrics(y_test, baseline_pred)
    }

    candidates = {
        "linear_regression": LinearRegression(),
        "random_forest": RandomForestRegressor(
            n_estimators=100,
            max_depth=6,
            random_state=random_state,
        ),
        "gradient_boosting": GradientBoostingRegressor(
            n_estimators=100,
            max_depth=3,
            random_state=random_state,
        ),
    }

    fitted_models: dict[str, Pipeline] = {}
    for name, estimator in candidates.items():
        pipe = Pipeline(
            [
                ("preprocessor", _build_duration_preprocessor()),
                ("regressor", estimator),
            ]
        )
        pipe.fit(X_train, y_train)
        preds = np.maximum(0.01, pipe.predict(X_test))
        metrics_table[name] = _regression_metrics(y_test, preds)
        fitted_models[name] = pipe

    best_ml_name = min(
        candidates.keys(),
        key=lambda n: metrics_table[n]["mae_seconds"],
    )
    best_ml_mae = metrics_table[best_ml_name]["mae_seconds"]
    baseline_mae = metrics_table["naive_baseline"]["mae_seconds"]
    beats_baseline = bool(best_ml_mae < baseline_mae)

    contains_synthetic = bool(
        "is_synthetic" in df.columns and df["is_synthetic"].astype(bool).any()
    )

    card: dict[str, Any] = {
        "model_name": "transfer_duration_predictor",
        "model_version": model_version,
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "selected_algorithm": best_ml_name,
        "features": ALLOWED_DURATION_FEATURES,
        "split_strategy": "GroupShuffleSplit(group_col='experiment_id')",
        "train_rows": int(len(train_df)),
        "test_rows": int(len(test_df)),
        "train_groups": sorted(train_df["experiment_id"].astype(str).unique().tolist()),
        "test_groups": sorted(test_df["experiment_id"].astype(str).unique().tolist()),
        "contains_synthetic_data": contains_synthetic,
        "beats_baseline": beats_baseline,
        "fallback_throughput_bps": fallback_tp,
        "metrics": metrics_table,
        "trained_at": datetime.now(timezone.utc).isoformat(),
    }

    if model_dir is not None:
        model_dir.mkdir(parents=True, exist_ok=True)
        artifact_path = model_dir / "duration_predictor_v1.joblib"
        joblib.dump(
            {
                "pipeline": fitted_models[best_ml_name],
                "card": card,
            },
            artifact_path,
        )
        (model_dir / "duration_model_card.json").write_text(
            json.dumps(card, indent=2),
            encoding="utf-8",
        )
        card["artifact_uri"] = str(artifact_path)

    return card


def detect_rolling_rule_anomalies(
    samples_df: pd.DataFrame,
    drop_ratio: float = 0.55,
    min_prior_samples: int = 2,
) -> np.ndarray:
    """
    Transparent statistical rule baseline: flags an interval as anomalous when
    throughput falls below drop_ratio * prior rolling mean for that transfer.
    """
    df = samples_df.copy()
    flags = np.zeros(len(df), dtype=bool)
    for _, grp in df.groupby("anon_transfer_id", sort=False):
        history: list[float] = []
        for idx in grp.index:
            tp = pd.to_numeric(df.loc[idx, "throughput_bps"], errors="coerce")
            if pd.isna(tp):
                continue
            if len(history) >= min_prior_samples:
                prior_mean = float(np.mean(history[-5:]))
                if prior_mean > 0 and float(tp) < drop_ratio * prior_mean:
                    flags[df.index.get_loc(idx)] = True
            history.append(float(tp))
    return flags


def train_and_evaluate_anomaly_models(
    samples_df: pd.DataFrame,
    model_dir: Path | None = None,
    model_version: str = "v1.0.0",
    random_state: int = 42,
) -> dict[str, Any]:
    """
    Train Isolation Forest on normal intervals (group-split by experiment_id) and
    evaluate both the rolling rule baseline and Isolation Forest on held-out intervals.
    """
    df = samples_df.copy()
    if "is_anomaly" not in df.columns:
        raise ValueError("samples_df must contain 'is_anomaly' boolean labels for evaluation")
    df["is_anomaly"] = df["is_anomaly"].astype(bool)

    train_df, test_df = group_train_test_split(
        df,
        group_col="experiment_id",
        test_size=0.25,
        random_state=random_state,
    )
    # Guarantee test split includes at least one anomaly if dataset has anomalies across groups
    if not test_df["is_anomaly"].any() and df["is_anomaly"].any():
        anomaly_groups = df.loc[df["is_anomaly"], "experiment_id"].unique()
        chosen_test_group = anomaly_groups[-1]
        test_df = df.loc[df["experiment_id"] == chosen_test_group].copy()
        train_df = df.loc[df["experiment_id"] != chosen_test_group].copy()

    normal_train = train_df.loc[~train_df["is_anomaly"]].copy()
    if normal_train.empty:
        normal_train = train_df.copy()

    iso_pipe = Pipeline(
        [
            ("imputer", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
            ("iforest", IsolationForest(contamination=0.1, random_state=random_state)),
        ]
    )
    iso_pipe.fit(normal_train[ANOMALY_FEATURES])

    y_true = test_df["is_anomaly"].to_numpy(dtype=bool)
    iso_preds = iso_pipe.predict(test_df[ANOMALY_FEATURES]) == -1
    rule_preds = detect_rolling_rule_anomalies(test_df)

    def _cls_metrics(preds: np.ndarray) -> dict[str, float]:
        p, r, f1, _ = precision_recall_fscore_support(
            y_true,
            preds,
            average="binary",
            zero_division=0,
        )
        negatives = int(np.sum(~y_true))
        fp = int(np.sum(preds & (~y_true)))
        fpr = (fp / negatives) if negatives > 0 else 0.0
        return {
            "precision": round(float(p), 4),
            "recall": round(float(r), 4),
            "f1": round(float(f1), 4),
            "false_alarm_rate": round(float(fpr), 4),
        }

    contains_synthetic = bool(
        "is_synthetic" in df.columns and df["is_synthetic"].astype(bool).any()
    )

    card: dict[str, Any] = {
        "model_name": "network_anomaly_detector",
        "model_version": model_version,
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "algorithm": "IsolationForest + RollingRuleBaseline",
        "features": ANOMALY_FEATURES,
        "split_strategy": "GroupSplit(group_col='experiment_id')",
        "train_normal_rows": int(len(normal_train)),
        "test_rows": int(len(test_df)),
        "contains_synthetic_data": contains_synthetic,
        "metrics": {
            "rolling_rule_baseline": _cls_metrics(rule_preds),
            "isolation_forest": _cls_metrics(iso_preds),
        },
        "advisory_disclaimer": "Outputs indicate unusual network conditions as advisory alerts only, not confirmed root-cause diagnosis.",
        "trained_at": datetime.now(timezone.utc).isoformat(),
    }

    if model_dir is not None:
        model_dir.mkdir(parents=True, exist_ok=True)
        artifact_path = model_dir / "anomaly_detector_v1.joblib"
        joblib.dump(
            {
                "pipeline": iso_pipe,
                "card": card,
            },
            artifact_path,
        )
        (model_dir / "anomaly_model_card.json").write_text(
            json.dumps(card, indent=2),
            encoding="utf-8",
        )
        card["artifact_uri"] = str(artifact_path)

    return card
