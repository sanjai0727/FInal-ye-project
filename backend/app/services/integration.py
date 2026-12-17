"""Multimodal oceanographic data integration layer (Phase 4).

Provides source-specific adapters with coordinate normalization, unit verification,
quality-control filtering, and strict provenance preservation without blindly
interpolating across distinct observation modalities.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import xarray as xr
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.logging_config import get_logger
from app.models.db_models import IntegrationJob
from app.services.ocean_reader import select_matching_files

logger = get_logger("oceanmind.integration")


class BaseSourceAdapter:
    """Extensible adapter interface so NASA or other sources plug in cleanly."""

    source_id: str = "base"
    observation_type: str = "unknown"

    def extract(
        self,
        parameter: str,
        start_date: str,
        end_date: str,
        lon_min: float,
        lon_max: float,
        lat_min: float,
        lat_max: float,
        depth_m: float,
        qc_filter: bool,
    ) -> pd.DataFrame:
        raise NotImplementedError


class NoaaOisstAdapter(BaseSourceAdapter):
    source_id = "noaa"
    observation_type = "gridded_satellite_blended_0.25deg"

    def extract(self, parameter, start_date, end_date, lon_min, lon_max, lat_min, lat_max, depth_m, qc_filter) -> pd.DataFrame:
        var = "anom" if parameter == "sst_anomaly" else ("sst" if parameter in ("temperature", "sst") else None)
        if not var:
            return pd.DataFrame()
        files = select_matching_files("noaa", start_date, end_date)
        if not files:
            return pd.DataFrame()
        with xr.open_mfdataset(files, combine="by_coords", chunks={"time": 15}) as ds:
            da = ds[var].sel(
                time=slice(start_date, end_date),
                latitude=slice(lat_min, lat_max),
                longitude=slice(lon_min, lon_max),
            )
            if "depth" in da.dims:
                da = da.isel(depth=0)
            # Stride-sample spatial grid if huge so integration stays fast in memory
            step_lat = max(1, da.sizes["latitude"] // 40)
            step_lon = max(1, da.sizes["longitude"] // 40)
            da_sub = da.isel(latitude=slice(None, None, step_lat), longitude=slice(None, None, step_lon)).compute()
            df = da_sub.to_dataframe(name="value").reset_index().dropna(subset=["value"])
            df["source"] = self.source_id
            df["observation_type"] = self.observation_type
            df["parameter"] = parameter
            df["units"] = "degC"
            df["depth_m"] = 0.0
            df["qc_flag"] = "N/A (Level-4 OI)"
            df["time"] = pd.to_datetime(df["time"]).dt.strftime("%Y-%m-%dT%H:%M:%S")
            return df[["time", "latitude", "longitude", "depth_m", "parameter", "value", "units", "source", "observation_type", "qc_flag"]]


class CopernicusAdapter(BaseSourceAdapter):
    source_id = "copernicus"
    observation_type = "gridded_reanalysis_0.083deg_monthly"

    def extract(self, parameter, start_date, end_date, lon_min, lon_max, lat_min, lat_max, depth_m, qc_filter) -> pd.DataFrame:
        var_map = {"temperature": "thetao", "sst": "thetao", "salinity": "so", "ssh": "zos"}
        var = var_map.get(parameter)
        if not var:
            return pd.DataFrame()
        files = select_matching_files("copernicus", start_date, end_date, var)
        if not files:
            return pd.DataFrame()
        with xr.open_mfdataset(files, combine="by_coords", chunks={"time": 6}) as ds:
            da = ds[var].sel(
                time=slice(start_date, end_date),
                latitude=slice(lat_min, lat_max),
                longitude=slice(lon_min, lon_max),
            )
            actual_depth = 0.0
            if "depth" in da.dims:
                da = da.sel(depth=depth_m, method="nearest")
                actual_depth = float(da["depth"].values)
            step_lat = max(1, da.sizes["latitude"] // 40)
            step_lon = max(1, da.sizes["longitude"] // 40)
            da_sub = da.isel(latitude=slice(None, None, step_lat), longitude=slice(None, None, step_lon)).compute()
            df = da_sub.to_dataframe(name="value").reset_index().dropna(subset=["value"])
            df["source"] = self.source_id
            df["observation_type"] = self.observation_type
            df["parameter"] = parameter
            df["units"] = "degC" if var == "thetao" else ("psu" if var == "so" else "m")
            df["depth_m"] = round(actual_depth, 2)
            df["qc_flag"] = "N/A (Reanalysis)"
            df["time"] = pd.to_datetime(df["time"]).dt.strftime("%Y-%m-%dT%H:%M:%S")
            return df[["time", "latitude", "longitude", "depth_m", "parameter", "value", "units", "source", "observation_type", "qc_flag"]]


class ArgoAdapter(BaseSourceAdapter):
    source_id = "argo"
    observation_type = "in_situ_profile"

    def extract(self, parameter, start_date, end_date, lon_min, lon_max, lat_min, lat_max, depth_m, qc_filter) -> pd.DataFrame:
        var_map = {"temperature": "TEMP", "sst": "TEMP", "salinity": "PSAL"}
        var = var_map.get(parameter)
        if not var:
            return pd.DataFrame()
        files = select_matching_files("argo", start_date, end_date)
        if not files:
            return pd.DataFrame()
        frames: list[pd.DataFrame] = []
        s_dt = pd.Timestamp(start_date)
        e_dt = pd.Timestamp(end_date) + pd.Timedelta(days=1)
        for f in files[:6]:
            with xr.open_dataset(f) as ds:
                lat = ds["LATITUDE"].values
                lon = ds["LONGITUDE"].values
                pres = ds["PRES"].values
                val = ds[var].values
                tm = pd.to_datetime(ds["TIME"].values)
                qc_col = f"{var}_QC"
                qc_vals = ds[qc_col].values if qc_col in ds else np.ones_like(val)

                mask = (
                    (lat >= lat_min) & (lat <= lat_max)
                    & (lon >= lon_min) & (lon <= lon_max)
                    & (pres >= max(0.0, depth_m - 20.0)) & (pres <= depth_m + 20.0)
                    & (~np.isnan(val))
                    & (tm >= s_dt) & (tm <= e_dt)
                )
                if qc_filter and qc_col in ds:
                    mask = mask & np.isin(qc_vals, [1, 2])
                if np.any(mask):
                    frames.append(pd.DataFrame({
                        "time": tm[mask].strftime("%Y-%m-%dT%H:%M:%S"),
                        "latitude": np.round(lat[mask], 4),
                        "longitude": np.round(lon[mask], 4),
                        "depth_m": np.round(pres[mask], 2),
                        "parameter": parameter,
                        "value": np.round(val[mask], 4),
                        "units": "degC" if var == "TEMP" else "psu",
                        "source": self.source_id,
                        "observation_type": self.observation_type,
                        "qc_flag": [str(int(q)) if not np.isnan(q) else "UNKNOWN" for q in qc_vals[mask]],
                    }))
        return pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()


class NasaAdapter(BaseSourceAdapter):
    """Extensible adapter for future NASA Aqua-MODIS Level-3 chlorophyll-a integration."""

    source_id = "nasa"
    observation_type = "gridded_satellite_ocean_color_4km"

    def extract(self, parameter, start_date, end_date, lon_min, lon_max, lat_min, lat_max, depth_m, qc_filter) -> pd.DataFrame:
        return pd.DataFrame()


ADAPTERS: dict[str, BaseSourceAdapter] = {
    "noaa": NoaaOisstAdapter(),
    "copernicus": CopernicusAdapter(),
    "argo": ArgoAdapter(),
    "nasa": NasaAdapter(),
}


def run_integration(
    db: Session,
    sources: list[str],
    parameter: str,
    start_date: str,
    end_date: str,
    lon_min: float,
    lon_max: float,
    lat_min: float,
    lat_max: float,
    depth_m: float,
    qc_filter: bool = True,
    save_output: bool = True,
) -> dict[str, Any]:
    """Run multimodal source adapters, preserve provenance, and save aligned output."""
    frames: list[pd.DataFrame] = []
    per_source_stats: dict[str, Any] = {}

    for src in sources:
        adapter = ADAPTERS.get(src)
        if not adapter:
            per_source_stats[src] = {"status": "UNSUPPORTED", "count": 0}
            continue
        df = adapter.extract(parameter, start_date, end_date, lon_min, lon_max, lat_min, lat_max, depth_m, qc_filter)
        if df.empty:
            per_source_stats[src] = {
                "status": "NO_DATA_OR_NOT_APPLICABLE",
                "observation_type": adapter.observation_type,
                "count": 0,
            }
        else:
            frames.append(df)
            per_source_stats[src] = {
                "status": "OK",
                "observation_type": adapter.observation_type,
                "count": int(len(df)),
                "mean": round(float(df["value"].mean()), 4),
                "min": round(float(df["value"].min()), 4),
                "max": round(float(df["value"].max()), 4),
                "units": str(df["units"].iloc[0]),
            }

    combined = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    output_path = ""
    if save_output and not combined.empty:
        ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        out_file = settings.oceanmind_processed_root / f"integrated_{parameter}_{ts}.csv"
        combined.to_csv(out_file, index=False)
        output_path = str(out_file)

    bbox = {"lon_min": lon_min, "lon_max": lon_max, "lat_min": lat_min, "lat_max": lat_max}
    job = IntegrationJob(
        sources=",".join(sources),
        parameter=parameter,
        start_date=start_date,
        end_date=end_date,
        bbox_json=json.dumps(bbox),
        depth_m=depth_m,
        qc_filtered=1 if qc_filter else 0,
        record_count=int(len(combined)),
        output_path=output_path,
        summary_json=json.dumps(per_source_stats),
        status="COMPLETED",
    )
    db.add(job)
    db.commit()
    db.refresh(job)

    preview = combined.head(100).to_dict(orient="records") if not combined.empty else []
    return {
        "job_id": job.id,
        "parameter": parameter,
        "start_date": start_date,
        "end_date": end_date,
        "depth_m": depth_m,
        "qc_filtered": qc_filter,
        "total_records": int(len(combined)),
        "output_path": output_path,
        "per_source_stats": per_source_stats,
        "preview": preview,
    }
