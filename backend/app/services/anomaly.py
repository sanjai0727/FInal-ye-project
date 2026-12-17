"""Isolation Forest anomaly detection service using real ocean observations (Phase 5)."""

from __future__ import annotations

import json
from typing import Any

import numpy as np
import pandas as pd
import xarray as xr
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler
from sqlalchemy.orm import Session

from app.core.logging_config import get_logger
from app.models.db_models import AnomalyRun
from app.services.ocean_reader import SOURCE_PARAM_MAP, select_matching_files

logger = get_logger("oceanmind.anomaly")


def _extract_features_for_anomaly(
    source: str,
    parameter: str,
    start_date: str,
    end_date: str,
    lon_min: float,
    lon_max: float,
    lat_min: float,
    lat_max: float,
    depth_m: float,
    qc_filter: bool,
) -> tuple[pd.DataFrame, list[str]]:
    """Load real observations and build feature matrix without loading full archives."""
    mapped = SOURCE_PARAM_MAP.get(source, {}).get(parameter)
    if not mapped:
        raise ValueError(f"Parameter '{parameter}' not supported for source '{source}'.")

    if source == "noaa":
        files = select_matching_files("noaa", start_date, end_date)
        if not files:
            raise FileNotFoundError(f"No NOAA files found for {start_date}..{end_date}")
        with xr.open_mfdataset(files, combine="by_coords", chunks={"time": 15}) as ds:
            sub = ds[["sst", "anom", "err"]].sel(
                time=slice(start_date, end_date),
                latitude=slice(lat_min, lat_max),
                longitude=slice(lon_min, lon_max),
            )
            if "depth" in sub.dims:
                sub = sub.isel(depth=0)
            step_t = max(1, sub.sizes["time"] // 60)
            step_lat = max(1, sub.sizes["latitude"] // 30)
            step_lon = max(1, sub.sizes["longitude"] // 30)
            sub_s = sub.isel(
                time=slice(None, None, step_t),
                latitude=slice(None, None, step_lat),
                longitude=slice(None, None, step_lon),
            ).compute()
            df = sub_s.to_dataframe().reset_index().dropna(subset=["sst", "anom"])
            df["doy"] = pd.to_datetime(df["time"]).dt.dayofyear
            df["value"] = df[mapped]
            df["time_str"] = pd.to_datetime(df["time"]).dt.strftime("%Y-%m-%d")
            return df, ["sst", "anom", "latitude", "longitude", "doy"]

    if source == "copernicus":
        if mapped == "currents":
            u_files = select_matching_files("copernicus", start_date, end_date, "uo")
            v_files = select_matching_files("copernicus", start_date, end_date, "vo")
            with (
                xr.open_mfdataset(u_files, combine="by_coords", chunks={"time": 6}) as ds_u,
                xr.open_mfdataset(v_files, combine="by_coords", chunks={"time": 6}) as ds_v,
            ):
                u_s = ds_u["uo"].sel(time=slice(start_date, end_date), latitude=slice(lat_min, lat_max), longitude=slice(lon_min, lon_max)).sel(depth=depth_m, method="nearest")
                v_s = ds_v["vo"].sel(time=slice(start_date, end_date), latitude=slice(lat_min, lat_max), longitude=slice(lon_min, lon_max)).sel(depth=depth_m, method="nearest")
                step_lat = max(1, u_s.sizes["latitude"] // 35)
                step_lon = max(1, u_s.sizes["longitude"] // 35)
                u_c = u_s.isel(latitude=slice(None, None, step_lat), longitude=slice(None, None, step_lon)).compute()
                v_c = v_s.isel(latitude=slice(None, None, step_lat), longitude=slice(None, None, step_lon)).compute()
                df = u_c.to_dataframe(name="uo").reset_index()
                df["vo"] = v_c.values.ravel()
                df = df.dropna(subset=["uo", "vo"])
                df["speed"] = np.hypot(df["uo"], df["vo"])
                df["value"] = df["speed"]
                df["month"] = pd.to_datetime(df["time"]).dt.month
                df["time_str"] = pd.to_datetime(df["time"]).dt.strftime("%Y-%m-%d")
                return df, ["uo", "vo", "speed", "latitude", "longitude", "month"]

        files = select_matching_files("copernicus", start_date, end_date, mapped)
        if not files:
            raise FileNotFoundError(f"No Copernicus files found for {start_date}..{end_date}")
        with xr.open_mfdataset(files, combine="by_coords", chunks={"time": 6}) as ds:
            da = ds[mapped].sel(
                time=slice(start_date, end_date),
                latitude=slice(lat_min, lat_max),
                longitude=slice(lon_min, lon_max),
            )
            if "depth" in da.dims:
                da = da.sel(depth=depth_m, method="nearest")
            step_lat = max(1, da.sizes["latitude"] // 35)
            step_lon = max(1, da.sizes["longitude"] // 35)
            da_s = da.isel(latitude=slice(None, None, step_lat), longitude=slice(None, None, step_lon)).compute()
            df = da_s.to_dataframe(name="value").reset_index().dropna(subset=["value"])
            # Local temporal deviation as an anomaly feature
            df["spatial_mean"] = df.groupby(["latitude", "longitude"])["value"].transform("mean")
            df["deviation"] = df["value"] - df["spatial_mean"]
            df["month"] = pd.to_datetime(df["time"]).dt.month
            df["time_str"] = pd.to_datetime(df["time"]).dt.strftime("%Y-%m-%d")
            return df, ["value", "deviation", "latitude", "longitude", "month"]

    if source == "argo":
        files = select_matching_files("argo", start_date, end_date)
        if not files:
            raise FileNotFoundError(f"No ARGO files found for {start_date}..{end_date}")
        frames = []
        s_dt = pd.Timestamp(start_date)
        e_dt = pd.Timestamp(end_date) + pd.Timedelta(days=1)
        for f in files[:6]:
            with xr.open_dataset(f) as ds:
                lat = ds["LATITUDE"].values
                lon = ds["LONGITUDE"].values
                pres = ds["PRES"].values
                temp = ds["TEMP"].values
                psal = ds["PSAL"].values
                tm = pd.to_datetime(ds["TIME"].values)
                mask = (
                    (lat >= lat_min) & (lat <= lat_max)
                    & (lon >= lon_min) & (lon <= lon_max)
                    & (pres >= max(0.0, depth_m - 25.0)) & (pres <= depth_m + 25.0)
                    & (~np.isnan(temp)) & (~np.isnan(psal))
                    & (tm >= s_dt) & (tm <= e_dt)
                )
                if qc_filter and "TEMP_QC" in ds and "PSAL_QC" in ds:
                    mask = mask & np.isin(ds["TEMP_QC"].values, [1, 2]) & np.isin(ds["PSAL_QC"].values, [1, 2])
                if np.any(mask):
                    frames.append(pd.DataFrame({
                        "latitude": lat[mask],
                        "longitude": lon[mask],
                        "PRES": pres[mask],
                        "TEMP": temp[mask],
                        "PSAL": psal[mask],
                        "time_str": tm[mask].strftime("%Y-%m-%dT%H:%M:%S"),
                    }))
        df = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
        if not df.empty:
            df["value"] = df[mapped]
        return df, ["TEMP", "PSAL", "PRES", "latitude", "longitude"]

    raise ValueError(f"Unsupported anomaly source '{source}'.")


def run_isolation_forest(
    db: Session,
    source: str,
    parameter: str,
    start_date: str,
    end_date: str,
    lon_min: float,
    lon_max: float,
    lat_min: float,
    lat_max: float,
    depth_m: float = 0.5,
    contamination: float = 0.03,
    qc_filter: bool = True,
) -> dict[str, Any]:
    """Fit Isolation Forest on actual ocean features and persist detected potential anomalies."""
    df, feature_cols = _extract_features_for_anomaly(
        source, parameter, start_date, end_date, lon_min, lon_max, lat_min, lat_max, depth_m, qc_filter
    )
    if len(df) < 20:
        raise ValueError(f"Insufficient observations ({len(df)}) for Isolation Forest in selected slice.")

    X = df[feature_cols].to_numpy(dtype=float)
    scaler = StandardScaler()
    X_scaled = scaler.fit_transform(X)

    clf = IsolationForest(
        n_estimators=150,
        contamination=contamination,
        random_state=42,
        n_jobs=-1,
    )
    preds = clf.fit_predict(X_scaled)
    scores = clf.decision_function(X_scaled)  # Lower = more anomalous

    df["is_anomaly"] = preds == -1
    df["anomaly_score"] = np.round(-scores, 4)  # Higher positive score = stronger anomaly

    anom_df = df[df["is_anomaly"]].sort_values("anomaly_score", ascending=False).head(300)
    anomalies = []
    for _, r in anom_df.iterrows():
        anomalies.append({
            "time": r["time_str"],
            "lat": round(float(r["latitude"]), 4),
            "lon": round(float(r["longitude"]), 4),
            "value": round(float(r["value"]), 4),
            "anomaly_score": float(r["anomaly_score"]),
            "features": {c: round(float(r[c]), 4) for c in feature_cols},
        })

    bbox = {"lon_min": lon_min, "lon_max": lon_max, "lat_min": lat_min, "lat_max": lat_max}
    model_meta = {
        "algorithm": "IsolationForest",
        "n_estimators": 150,
        "contamination": contamination,
        "features": feature_cols,
        "depth_m": depth_m,
        "qc_filtered": qc_filter,
        "scientific_note": "Detected points represent statistical outliers relative to the selected region and period; scientific verification is required before classifying as an environmental event.",
    }

    run = AnomalyRun(
        source=source,
        parameter=parameter,
        start_date=start_date,
        end_date=end_date,
        bbox_json=json.dumps(bbox),
        contamination=contamination,
        total_samples=int(len(df)),
        anomaly_count=int(df["is_anomaly"].sum()),
        model_metadata_json=json.dumps(model_meta),
        anomalies_json=json.dumps(anomalies),
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    return {
        "run_id": run.id,
        "source": source,
        "parameter": parameter,
        "start_date": start_date,
        "end_date": end_date,
        "total_samples": run.total_samples,
        "anomaly_count": run.anomaly_count,
        "model_metadata": model_meta,
        "anomalies": anomalies,
    }
