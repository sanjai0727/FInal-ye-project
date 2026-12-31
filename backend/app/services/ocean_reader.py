"""Lazy Xarray/Dask oceanographic data reader for ARGO, Copernicus, NOAA, and future NASA files."""

from __future__ import annotations

import bisect
import json
import math
import re
import threading
from functools import lru_cache
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import xarray as xr

from app.core.config import settings
from app.core.logging_config import get_logger

logger = get_logger("oceanmind.reader")

# Canonical parameter mapping per source
SOURCE_PARAM_MAP = {
    "noaa": {
        "sst": "sst",
        "temperature": "sst",
        "sst_anomaly": "anom",
        "anom": "anom",
        "err": "err",
        "ice": "ice",
    },
    "copernicus": {
        "temperature": "thetao",
        "thetao": "thetao",
        "sst": "thetao",
        "salinity": "so",
        "so": "so",
        "ssh": "zos",
        "zos": "zos",
        "currents": "currents",
        "uo": "uo",
        "vo": "vo",
    },
    "argo": {
        "temperature": "TEMP",
        "TEMP": "TEMP",
        "salinity": "PSAL",
        "PSAL": "PSAL",
        "pressure": "PRES",
        "PRES": "PRES",
    },
    "nasa": {
        "chlorophyll": "chlor_a",
        "chlor_a": "chlor_a",
    },
}


def _extract_year_month(filename: str) -> tuple[int, int] | None:
    m = re.search(r"(20\d{2})[_-](\d{2})", filename)
    if m:
        return int(m.group(1)), int(m.group(2))
    m_yr = re.search(r"_(20\d{2})\.nc$", filename)
    if m_yr:
        return int(m_yr.group(1)), 0
    return None


def select_matching_files(
    source: str,
    start_date: str,
    end_date: str,
    var_hint: str | None = None,
) -> list[Path]:
    """Discover only the NetCDF files overlapping [start_date, end_date] without loading everything."""
    src_dir = settings.oceanmind_raw_root / source
    if not src_dir.exists():
        return []

    s_dt = pd.Timestamp(start_date)
    e_dt = pd.Timestamp(end_date)
    files = sorted(src_dir.glob("*.nc"))
    selected: list[Path] = []

    for f in files:
        if source == "copernicus" and var_hint and var_hint != "currents":
            if f"_{var_hint}_" not in f.name:
                continue
        ym = _extract_year_month(f.name)
        if ym is None:
            selected.append(f)
            continue
        yr, mo = ym
        if mo == 0:
            if s_dt.year <= yr <= e_dt.year:
                selected.append(f)
        else:
            f_start = pd.Timestamp(year=yr, month=mo, day=1)
            f_end = f_start + pd.offsets.MonthEnd(1)
            if f_end >= s_dt and f_start <= e_dt:
                selected.append(f)

    return selected


def _downsample_grid_2d(
    lats: np.ndarray,
    lons: np.ndarray,
    grid: np.ndarray,
    max_dim: int = 180,
) -> tuple[list[float], list[float], list[list[float | None]]]:
    """Stride-downsample 2D grid cleanly without interpolation so payloads stay fast."""
    step_lat = max(1, len(lats) // max_dim)
    step_lon = max(1, len(lons) // max_dim)
    lat_sub = lats[::step_lat]
    lon_sub = lons[::step_lon]
    g_sub = grid[::step_lat, ::step_lon]
    z_list = [
        [None if np.isnan(val) else round(float(val), 4) for val in row]
        for row in g_sub
    ]
    return (
        [round(float(x), 4) for x in lat_sub],
        [round(float(x), 4) for x in lon_sub],
        z_list,
    )


def get_spatial_map(
    source: str,
    parameter: str,
    start_date: str,
    end_date: str,
    lon_min: float,
    lon_max: float,
    lat_min: float,
    lat_max: float,
    depth_m: float = 0.5,
    qc_filter: bool = True,
) -> dict[str, Any]:
    """Return spatial heatmap/vector/scatter data for the requested Indian Ocean slice."""
    param_mapped = SOURCE_PARAM_MAP.get(source, {}).get(parameter)
    if not param_mapped:
        raise ValueError(f"Parameter '{parameter}' is not supported for source '{source}'.")

    if source in ("noaa", "copernicus"):
        if source == "copernicus" and param_mapped == "currents":
            u_files = select_matching_files("copernicus", start_date, end_date, "uo")
            v_files = select_matching_files("copernicus", start_date, end_date, "vo")
            if not u_files or not v_files:
                raise FileNotFoundError("No Copernicus uo/vo files found for selected period.")
            with (
                xr.open_mfdataset(u_files, combine="by_coords", chunks={"time": 6}) as ds_u,
                xr.open_mfdataset(v_files, combine="by_coords", chunks={"time": 6}) as ds_v,
            ):
                u_sub = ds_u["uo"].sel(
                    time=slice(start_date, end_date),
                    latitude=slice(lat_min, lat_max),
                    longitude=slice(lon_min, lon_max),
                ).sel(depth=depth_m, method="nearest")
                v_sub = ds_v["vo"].sel(
                    time=slice(start_date, end_date),
                    latitude=slice(lat_min, lat_max),
                    longitude=slice(lon_min, lon_max),
                ).sel(depth=depth_m, method="nearest")
                u_mean = u_sub.mean(dim="time", skipna=True).compute()
                v_mean = v_sub.mean(dim="time", skipna=True).compute()
                speed = np.sqrt(u_mean.values ** 2 + v_mean.values ** 2)
                lats, lons, z = _downsample_grid_2d(u_mean["latitude"].values, u_mean["longitude"].values, speed, max_dim=140)
                # Sparse vector arrows (every ~25 points)
                v_step_lat = max(1, len(u_mean["latitude"]) // 22)
                v_step_lon = max(1, len(u_mean["longitude"]) // 24)
                vectors = []
                for i in range(0, len(u_mean["latitude"]), v_step_lat):
                    for j in range(0, len(u_mean["longitude"]), v_step_lon):
                        uv = float(u_mean.values[i, j])
                        vv = float(v_mean.values[i, j])
                        if not (np.isnan(uv) or np.isnan(vv)):
                            vectors.append({
                                "lat": round(float(u_mean["latitude"].values[i]), 3),
                                "lon": round(float(u_mean["longitude"].values[j]), 3),
                                "u": round(uv, 4),
                                "v": round(vv, 4),
                                "speed": round(float(np.hypot(uv, vv)), 4),
                            })
                return {
                    "kind": "grid_vectors",
                    "source": source,
                    "parameter": "currents (speed + vectors)",
                    "units": "m s-1",
                    "depth_m": float(u_mean["depth"].values) if "depth" in u_mean.coords else depth_m,
                    "lat": lats,
                    "lon": lons,
                    "z": z,
                    "vectors": vectors,
                    "stats": _grid_stats(speed),
                }

        files = select_matching_files(source, start_date, end_date, param_mapped if source == "copernicus" else None)
        if not files:
            raise FileNotFoundError(f"No {source} files found for {start_date} to {end_date}.")

        with xr.open_mfdataset(files, combine="by_coords", chunks={"time": 12}) as ds:
            da = ds[param_mapped].sel(
                time=slice(start_date, end_date),
                latitude=slice(lat_min, lat_max),
                longitude=slice(lon_min, lon_max),
            )
            actual_depth = None
            if "depth" in da.dims or "depth" in da.coords:
                if "depth" in da.dims:
                    da = da.sel(depth=depth_m, method="nearest")
                    actual_depth = float(da["depth"].values)
                elif da["depth"].size == 1:
                    da = da.isel(depth=0)
                    actual_depth = float(da["depth"].values)
            mean_2d = da.mean(dim="time", skipna=True).compute()
            lats, lons, z = _downsample_grid_2d(mean_2d["latitude"].values, mean_2d["longitude"].values, mean_2d.values)
            return {
                "kind": "grid",
                "source": source,
                "parameter": param_mapped,
                "units": str(ds[param_mapped].attrs.get("units", "")),
                "depth_m": actual_depth,
                "lat": lats,
                "lon": lons,
                "z": z,
                "stats": _grid_stats(mean_2d.values),
            }

    if source == "argo":
        files = select_matching_files("argo", start_date, end_date)
        if not files:
            raise FileNotFoundError(f"No ARGO files found for {start_date} to {end_date}.")
        points: list[dict[str, Any]] = []
        vals_all: list[float] = []
        for f in files[:6]:  # Bound interactive map scan to <=6 months for fast response
            with xr.open_dataset(f) as ds:
                lat = ds["LATITUDE"].values
                lon = ds["LONGITUDE"].values
                pres = ds["PRES"].values
                val = ds[param_mapped].values
                tm = pd.to_datetime(ds["TIME"].values)
                mask = (
                    (lat >= lat_min)
                    & (lat <= lat_max)
                    & (lon >= lon_min)
                    & (lon <= lon_max)
                    & (pres >= max(0.0, depth_m - 25.0))
                    & (pres <= depth_m + 25.0)
                    & (~np.isnan(val))
                    & (tm >= pd.Timestamp(start_date))
                    & (tm <= pd.Timestamp(end_date) + pd.Timedelta(days=1))
                )
                if qc_filter:
                    qc_col = f"{param_mapped}_QC"
                    if qc_col in ds:
                        mask = mask & np.isin(ds[qc_col].values, [1, 2])
                idx = np.where(mask)[0]
                step = max(1, len(idx) // 350)
                for i in idx[::step]:
                    v_f = float(val[i])
                    vals_all.append(v_f)
                    points.append({
                        "lat": round(float(lat[i]), 4),
                        "lon": round(float(lon[i]), 4),
                        "value": round(v_f, 4),
                        "pres_dbar": round(float(pres[i]), 1),
                        "time": tm[i].strftime("%Y-%m-%dT%H:%M:%S"),
                        "platform": int(ds["PLATFORM_NUMBER"].values[i]) if "PLATFORM_NUMBER" in ds else None,
                    })
                    if len(points) >= 1500:
                        break
            if len(points) >= 1500:
                break

        arr = np.array(vals_all, dtype=float) if vals_all else np.array([], dtype=float)
        return {
            "kind": "points",
            "source": "argo",
            "parameter": param_mapped,
            "units": "degree_Celsius" if param_mapped == "TEMP" else ("psu" if param_mapped == "PSAL" else "decibar"),
            "depth_m": depth_m,
            "qc_filtered": qc_filter,
            "points": points,
            "stats": _grid_stats(arr),
        }

    raise ValueError(f"Unsupported source '{source}'.")


def get_timeseries(
    source: str,
    parameter: str,
    start_date: str,
    end_date: str,
    lon_min: float,
    lon_max: float,
    lat_min: float,
    lat_max: float,
    depth_m: float = 0.5,
    qc_filter: bool = True,
) -> dict[str, Any]:
    """Compute area-averaged time series for the selected region, period, and depth."""
    param_mapped = SOURCE_PARAM_MAP.get(source, {}).get(parameter)
    if not param_mapped:
        raise ValueError(f"Parameter '{parameter}' not supported for source '{source}'.")

    if source in ("noaa", "copernicus"):
        if source == "copernicus" and param_mapped == "currents":
            u_files = select_matching_files("copernicus", start_date, end_date, "uo")
            v_files = select_matching_files("copernicus", start_date, end_date, "vo")
            with (
                xr.open_mfdataset(u_files, combine="by_coords", chunks={"time": 12}) as ds_u,
                xr.open_mfdataset(v_files, combine="by_coords", chunks={"time": 12}) as ds_v,
            ):
                u_sub = ds_u["uo"].sel(
                    time=slice(start_date, end_date),
                    latitude=slice(lat_min, lat_max),
                    longitude=slice(lon_min, lon_max),
                ).sel(depth=depth_m, method="nearest")
                v_sub = ds_v["vo"].sel(
                    time=slice(start_date, end_date),
                    latitude=slice(lat_min, lat_max),
                    longitude=slice(lon_min, lon_max),
                ).sel(depth=depth_m, method="nearest")
                spd = np.sqrt(u_sub ** 2 + v_sub ** 2)
                mean_ts = spd.mean(dim=("latitude", "longitude"), skipna=True).compute()
                series = [
                    {
                        "date": pd.Timestamp(t).strftime("%Y-%m-%d"),
                        "value": None if np.isnan(v) else round(float(v), 4),
                    }
                    for t, v in zip(mean_ts["time"].values, mean_ts.values)
                ]
                return {"source": source, "parameter": "current_speed", "units": "m s-1", "series": series}

        files = select_matching_files(source, start_date, end_date, param_mapped if source == "copernicus" else None)
        if not files:
            raise FileNotFoundError(f"No {source} files found for {start_date} to {end_date}.")
        with xr.open_mfdataset(files, combine="by_coords", chunks={"time": 12}) as ds:
            da = ds[param_mapped].sel(
                time=slice(start_date, end_date),
                latitude=slice(lat_min, lat_max),
                longitude=slice(lon_min, lon_max),
            )
            if "depth" in da.dims:
                da = da.sel(depth=depth_m, method="nearest")
            elif "depth" in da.coords and da["depth"].size == 1:
                da = da.isel(depth=0)
            mean_ts = da.mean(dim=("latitude", "longitude"), skipna=True).compute()
            min_ts = da.min(dim=("latitude", "longitude"), skipna=True).compute()
            max_ts = da.max(dim=("latitude", "longitude"), skipna=True).compute()
            series = []
            for t, m, mn, mx in zip(mean_ts["time"].values, mean_ts.values, min_ts.values, max_ts.values):
                series.append({
                    "date": pd.Timestamp(t).strftime("%Y-%m-%d"),
                    "value": None if np.isnan(m) else round(float(m), 4),
                    "min": None if np.isnan(mn) else round(float(mn), 4),
                    "max": None if np.isnan(mx) else round(float(mx), 4),
                })
            return {
                "source": source,
                "parameter": param_mapped,
                "units": str(ds[param_mapped].attrs.get("units", "")),
                "series": series,
            }

    if source == "argo":
        files = select_matching_files("argo", start_date, end_date)
        if not files:
            raise FileNotFoundError(f"No ARGO files found for {start_date} to {end_date}.")
        daily_frames = []
        for f in files:
            with xr.open_dataset(f) as ds:
                lat = ds["LATITUDE"].values
                lon = ds["LONGITUDE"].values
                pres = ds["PRES"].values
                val = ds[param_mapped].values
                tm = pd.to_datetime(ds["TIME"].values)
                mask = (
                    (lat >= lat_min)
                    & (lat <= lat_max)
                    & (lon >= lon_min)
                    & (lon <= lon_max)
                    & (pres >= max(0.0, depth_m - 25.0))
                    & (pres <= depth_m + 25.0)
                    & (~np.isnan(val))
                    & (tm >= pd.Timestamp(start_date))
                    & (tm <= pd.Timestamp(end_date) + pd.Timedelta(days=1))
                )
                if qc_filter and f"{param_mapped}_QC" in ds:
                    mask = mask & np.isin(ds[f"{param_mapped}_QC"].values, [1, 2])
                if np.any(mask):
                    daily_frames.append(pd.DataFrame({"date": tm[mask].strftime("%Y-%m-%d"), "value": val[mask]}))
        if not daily_frames:
            return {"source": "argo", "parameter": param_mapped, "units": "", "series": []}
        df = pd.concat(daily_frames, ignore_index=True).groupby("date")["value"].agg(["mean", "min", "max"]).reset_index()
        series = [
            {"date": r["date"], "value": round(float(r["mean"]), 4), "min": round(float(r["min"]), 4), "max": round(float(r["max"]), 4)}
            for _, r in df.sort_values("date").iterrows()
        ]
        return {"source": "argo", "parameter": param_mapped, "units": "degree_Celsius" if param_mapped == "TEMP" else "psu", "series": series}

    raise ValueError(f"Unsupported source '{source}'.")


def get_depth_profile(
    source: str,
    parameter: str,
    start_date: str,
    end_date: str,
    lon_min: float,
    lon_max: float,
    lat_min: float,
    lat_max: float,
    qc_filter: bool = True,
) -> dict[str, Any]:
    """Compute vertical depth profile for ARGO (binned pressure) or Copernicus (50 depth levels)."""
    param_mapped = SOURCE_PARAM_MAP.get(source, {}).get(parameter)
    if not param_mapped:
        raise ValueError(f"Parameter '{parameter}' not supported for source '{source}'.")

    if source == "copernicus":
        if param_mapped in ("zos", "currents"):
            raise ValueError("Depth profiles require a 3D Copernicus variable (thetao, so, uo, vo).")
        files = select_matching_files("copernicus", start_date, end_date, param_mapped)
        if not files:
            raise FileNotFoundError(f"No Copernicus files found for {start_date} to {end_date}.")
        with xr.open_mfdataset(files, combine="by_coords", chunks={"time": 12}) as ds:
            da = ds[param_mapped].sel(
                time=slice(start_date, end_date),
                latitude=slice(lat_min, lat_max),
                longitude=slice(lon_min, lon_max),
            )
            prof = da.mean(dim=("time", "latitude", "longitude"), skipna=True).compute()
            depths = prof["depth"].values
            vals = prof.values
            profile = [
                {"depth": round(float(d), 2), "value": None if np.isnan(v) else round(float(v), 4)}
                for d, v in zip(depths, vals)
            ]
            return {"source": "copernicus", "parameter": param_mapped, "units": str(ds[param_mapped].attrs.get("units", "")), "depth_units": "m", "profile": profile}

    if source == "argo":
        files = select_matching_files("argo", start_date, end_date)
        if not files:
            raise FileNotFoundError(f"No ARGO files found for {start_date} to {end_date}.")
        frames = []
        for f in files[:6]:
            with xr.open_dataset(f) as ds:
                lat = ds["LATITUDE"].values
                lon = ds["LONGITUDE"].values
                pres = ds["PRES"].values
                val = ds[param_mapped].values
                mask = (
                    (lat >= lat_min) & (lat <= lat_max)
                    & (lon >= lon_min) & (lon <= lon_max)
                    & (~np.isnan(pres)) & (~np.isnan(val))
                )
                if qc_filter and f"{param_mapped}_QC" in ds:
                    mask = mask & np.isin(ds[f"{param_mapped}_QC"].values, [1, 2])
                if np.any(mask):
                    frames.append(pd.DataFrame({"pres": pres[mask], "val": val[mask]}))
        if not frames:
            return {"source": "argo", "parameter": param_mapped, "units": "", "depth_units": "decibar", "profile": []}
        df = pd.concat(frames, ignore_index=True)
        bins = [0, 10, 25, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 6000]
        df["bin"] = pd.cut(df["pres"], bins=bins, include_lowest=True)
        grouped = df.groupby("bin", observed=True).agg(depth=("pres", "mean"), value=("val", "mean"), count=("val", "count")).reset_index()
        profile = [
            {"depth": round(float(r["depth"]), 1), "value": round(float(r["value"]), 4), "count": int(r["count"])}
            for _, r in grouped.dropna().iterrows()
        ]
        return {"source": "argo", "parameter": param_mapped, "units": "degree_Celsius" if param_mapped == "TEMP" else "psu", "depth_units": "decibar", "profile": profile}

    raise ValueError(f"Depth profiles not applicable for source '{source}'.")


def compute_quick_ocean_overview() -> dict[str, Any]:
    """Compute real summary temperature & salinity stats from recent 2024 Indian Ocean slices."""
    overview: dict[str, Any] = {}
    try:
        noaa_2024_12 = settings.oceanmind_raw_root / "noaa" / "noaa_oisst_v21_indian_ocean_2024_12.nc"
        if noaa_2024_12.exists():
            with xr.open_dataset(noaa_2024_12) as ds:
                sst_vals = ds["sst"].values
                anom_vals = ds["anom"].values
                overview["mean_sst_c"] = round(float(np.nanmean(sst_vals)), 2)
                overview["max_sst_c"] = round(float(np.nanmax(sst_vals)), 2)
                overview["mean_sst_anomaly_c"] = round(float(np.nanmean(anom_vals)), 3)
                overview["reference_period"] = "2024-12 (NOAA OISST v2.1)"
    except Exception as exc:
        logger.warning("Failed quick NOAA overview: %r", exc)

    try:
        cmems_so_2024 = settings.oceanmind_raw_root / "copernicus" / "cmems_mod_glo_phy_my_0.083deg_P1M-m_so_2024.nc"
        if cmems_so_2024.exists():
            with xr.open_dataset(cmems_so_2024) as ds:
                surf_so = ds["so"].isel(time=-1, depth=0).values
                overview["mean_surface_salinity_psu"] = round(float(np.nanmean(surf_so)), 2)
                overview["salinity_reference"] = "2024-12 Surface (Copernicus P1M-m)"
    except Exception as exc:
        logger.warning("Failed quick Copernicus salinity overview: %r", exc)

    return overview


def _grid_stats(arr: np.ndarray) -> dict[str, Any]:
    valid = arr[~np.isnan(arr)] if arr.size else arr
    if valid.size == 0:
        return {"count": 0, "mean": None, "min": None, "max": None, "std": None}
    return {
        "count": int(valid.size),
        "mean": round(float(np.mean(valid)), 4),
        "min": round(float(np.min(valid)), 4),
        "max": round(float(np.max(valid)), 4),
        "std": round(float(np.std(valid)), 4),
    }


# ---------------------------------------------------------------------------
# Explorer support: real time steps, point values and region summaries
# ---------------------------------------------------------------------------

MAX_SNAP_DEG = 0.5  # reject point samples whose nearest grid cell is farther than this


def _dates_variable(source: str, parameter: str) -> str | None:
    """Return the file-level variable key used to enumerate time steps for a source/parameter."""
    mapped = SOURCE_PARAM_MAP.get(source, {}).get(parameter)
    if mapped is None:
        return None
    if source == "copernicus" and mapped == "currents":
        return "uo"
    return mapped


_UNIT_SECONDS = {
    "second": 1, "seconds": 1, "minute": 60, "minutes": 60,
    "hour": 3600, "hours": 3600, "day": 86400, "days": 86400,
}


def _to_days(values: np.ndarray, units: str) -> np.ndarray:
    """CF time values -> numpy datetime64[D] (vectorised; handles 'days since 1950-01-01' etc.)."""
    m = re.match(r"\s*(\w+)\s+since\s+(.+)$", units.strip())
    if not m or m.group(1).lower() not in _UNIT_SECONDS:
        raise ValueError(f"Unsupported time units: {units}")
    ref = np.datetime64(pd.Timestamp(m.group(2).strip().replace("Z", "")).to_datetime64(), "s")
    sec = np.asarray(values, dtype="float64") * _UNIT_SECONDS[m.group(1).lower()]
    ok = np.isfinite(sec)
    out = np.full(sec.shape, np.datetime64("NaT"), dtype="datetime64[s]")
    out[ok] = ref + np.round(sec[ok]).astype("int64").astype("timedelta64[s]")
    return out.astype("datetime64[D]")


def _read_time_days(path: Path, var_name: str) -> np.ndarray:
    """Read only the time coordinate of a NetCDF file with the light netCDF4 API."""
    import netCDF4

    with netCDF4.Dataset(path) as nc:
        v = nc.variables[var_name]
        raw = np.ma.filled(v[:].astype("float64"), np.nan)
        units = getattr(v, "units", "")
    return _to_days(raw, units)


_INDEX_LOCK = threading.Lock()


def _index_path() -> Path:
    return settings.oceanmind_raw_root.parent / "metadata" / "time_index.json"


def _signature(files: list[Path]) -> list[list]:
    return [[f.name, f.stat().st_size, int(f.stat().st_mtime)] for f in files]


@lru_cache(maxsize=32)
def _scan_dates(source: str, var: str) -> tuple[tuple[str, ...], tuple[int, ...]]:
    """Time steps (and observation counts) per source/variable. Cached in memory and on disk."""
    src_dir = settings.oceanmind_raw_root / source
    if not src_dir.exists():
        return (), ()
    pattern = f"*_{var}_*.nc" if source == "copernicus" else "*.nc"
    files = sorted(src_dir.glob(pattern))
    key = f"{source}:{var}"
    sig = _signature(files)

    with _INDEX_LOCK:
        try:
            disk = json.loads(_index_path().read_text(encoding="utf-8"))
        except Exception:
            disk = {}
    hit = disk.get(key)
    if hit and hit.get("signature") == sig:
        return tuple(hit["dates"]), tuple(hit["counts"])

    time_var = "TIME" if source == "argo" else "time"
    merged: dict[str, int] = {}
    for f in files:
        try:
            days = _read_time_days(f, time_var)
        except Exception as exc:  # pragma: no cover - defensive for unreadable files
            logger.warning("Could not read time axis of %s: %r", f.name, exc)
            continue
        days = days[~np.isnat(days)]
        if source == "argo":
            uniq, cnt = np.unique(days, return_counts=True)
        else:
            uniq, cnt = np.unique(days), None
        for i, d in enumerate(uniq):
            k = str(d)
            merged[k] = merged.get(k, 0) + (int(cnt[i]) if cnt is not None else 1)
    keys = sorted(merged)
    dates, counts = tuple(keys), tuple(merged[k] for k in keys)

    with _INDEX_LOCK:
        try:
            disk[key] = {"signature": sig, "dates": list(dates), "counts": list(counts)}
            _index_path().parent.mkdir(parents=True, exist_ok=True)
            _index_path().write_text(json.dumps(disk), encoding="utf-8")
        except Exception as exc:  # pragma: no cover
            logger.warning("Could not persist time index: %r", exc)
    return dates, counts


def warm_time_index() -> None:
    """Pre-compute every time axis (run once in the background at start-up)."""
    for source, var in [("noaa", "sst"), ("copernicus", "thetao"), ("copernicus", "so"), ("copernicus", "zos"),
                        ("copernicus", "uo"), ("copernicus", "vo"), ("argo", "TEMP")]:
        try:
            _scan_dates(source, var)
        except Exception as exc:  # pragma: no cover
            logger.warning("Time index warm-up failed for %s/%s: %r", source, var, exc)



def get_available_dates(source: str, parameter: str) -> dict[str, Any]:
    """Actual time steps present in the archive for a source/parameter (no invented dates)."""
    var = _dates_variable(source, parameter)
    if var is None:
        raise ValueError(f"Parameter '{parameter}' is not supported for source '{source}'.")
    dates, counts = _scan_dates(source, var)
    if not dates:
        raise FileNotFoundError(f"No time steps found for {source}/{parameter}.")
    if source == "noaa":
        resolution = "daily"
    elif source == "copernicus":
        resolution = "monthly"
    else:
        resolution = "irregular (profile observation days)"
    out: dict[str, Any] = {
        "source": source,
        "parameter": parameter,
        "resolution": resolution,
        "start": dates[0],
        "end": dates[-1],
        "count": len(dates),
        "dates": list(dates),
    }
    if source == "argo":
        out["observation_counts"] = list(counts)
    return out


def snap_to_available(source: str, parameter: str, date: str) -> tuple[str, int]:
    """Nearest real time step to `date`. Returns (date, distance_in_days)."""
    var = _dates_variable(source, parameter)
    dates, _ = _scan_dates(source, var) if var else ((), ())
    if not dates:
        return date, 0
    target = pd.Timestamp(date)
    stamps = [pd.Timestamp(d) for d in dates]
    i = bisect.bisect_left(stamps, target)
    candidates = [stamps[j] for j in (i - 1, i) if 0 <= j < len(stamps)]
    best = min(candidates, key=lambda s: abs((s - target).days))
    return best.strftime("%Y-%m-%d"), abs((best - target).days)


def _reduce_extra_dims(da: xr.DataArray, depth_m: float) -> xr.DataArray:
    for dim in list(da.dims):
        if dim in ("time", "latitude", "longitude"):
            continue
        if dim == "depth":
            da = da.sel(depth=depth_m, method="nearest")
        else:
            da = da.isel({dim: 0})
    return da


def _sample_point(
    source: str,
    var: str,
    lat: float,
    lon: float,
    date: str,
    depth_m: float,
    tol_days: int,
) -> dict[str, Any]:
    """Nearest-cell value of one variable at one time. Never fabricates: returns status + reason."""
    hint = var if source == "copernicus" else None
    files = select_matching_files(source, date, date, hint)
    if not files:
        return {"status": "no_data", "value": None, "note": f"No {source} file covers {date}."}
    target = pd.Timestamp(date)
    for f in files:
        with xr.open_dataset(f) as ds:
            if var not in ds:
                continue
            da = ds[var]
            times = pd.to_datetime(ds["time"].values)
            if len(times) == 0:
                continue
            idx = int(np.argmin(np.abs(times - target)))
            actual = times[idx]
            if abs((actual - target).days) > tol_days:
                continue
            da = _reduce_extra_dims(da.isel(time=idx), depth_m)
            cell = da.sel(latitude=lat, longitude=lon, method="nearest")
            c_lat = float(cell["latitude"].values)
            c_lon = float(cell["longitude"].values)
            if abs(c_lat - lat) > MAX_SNAP_DEG or abs(c_lon - lon) > MAX_SNAP_DEG:
                return {"status": "out_of_range", "value": None, "note": "Location is outside the dataset grid."}
            val = float(cell.values)
            units = str(ds[var].attrs.get("units", ""))
            depth_used = float(cell["depth"].values) if "depth" in cell.coords else None
            if math.isnan(val):
                return {
                    "status": "no_data",
                    "value": None,
                    "units": units,
                    "date": actual.strftime("%Y-%m-%d"),
                    "note": "No value at this cell (land, sea ice or masked).",
                }
            return {
                "status": "ok",
                "value": round(val, 4),
                "units": units,
                "date": actual.strftime("%Y-%m-%d"),
                "depth_m": depth_used,
                "cell": {"lat": round(c_lat, 3), "lon": round(c_lon, 3)},
            }
    return {"status": "no_data", "value": None, "note": f"No {source} time step within {tol_days} days of {date}."}


def get_point_values(
    lat: float,
    lon: float,
    date: str,
    source: str = "noaa",
    depth_m: float = 0.5,
) -> dict[str, Any]:
    """Measurements at one coordinate, each tagged with the dataset and time step that supplied it."""
    measurements: dict[str, Any] = {}

    def add(key: str, label: str, src: str, var: str, tol: int, depth: float = 0.5, **extra: Any) -> None:
        r = _sample_point(src, var, lat, lon, date, depth, tol)
        measurements[key] = {"label": label, "source": src, "variable": var, **extra, **r}

    if source == "copernicus":
        add("sst", "Sea surface temperature", "copernicus", "thetao", 20)
    else:
        add("sst", "Sea surface temperature", "noaa", "sst", 1)
    add("sst_anomaly", "SST anomaly", "noaa", "anom", 1)
    add("salinity", "Salinity", "copernicus", "so", 20)
    add("ssh", "Sea surface height", "copernicus", "zos", 20)

    u = _sample_point("copernicus", "uo", lat, lon, date, 0.5, 20)
    v = _sample_point("copernicus", "vo", lat, lon, date, 0.5, 20)
    if u["status"] == "ok" and v["status"] == "ok":
        uu, vv = float(u["value"]), float(v["value"])
        speed = math.hypot(uu, vv)
        direction = (math.degrees(math.atan2(uu, vv)) + 360.0) % 360.0
        measurements["current_speed"] = {
            "label": "Current speed",
            "source": "copernicus",
            "variable": "uo/vo",
            "status": "ok",
            "value": round(speed, 4),
            "units": "m s-1",
            "date": u.get("date"),
            "depth_m": u.get("depth_m"),
            "u": round(uu, 4),
            "v": round(vv, 4),
            "direction_to_deg": round(direction, 1),
        }
    else:
        measurements["current_speed"] = {
            "label": "Current speed",
            "source": "copernicus",
            "variable": "uo/vo",
            "status": u["status"] if u["status"] != "ok" else v["status"],
            "value": None,
            "note": u.get("note") or v.get("note"),
        }

    result: dict[str, Any] = {
        "lat": round(lat, 4),
        "lon": round(lon, 4),
        "requested_date": date,
        "dataset": source,
        "measurements": measurements,
    }
    if source == "argo":
        result["argo_nearby"] = _argo_nearby(lat, lon, date)
    return result


def _argo_nearby(lat: float, lon: float, date: str, radius_deg: float = 2.0, window_days: int = 15) -> dict[str, Any]:
    """Real ARGO observations around a point and date (no interpolation)."""
    start = pd.Timestamp(date) - pd.Timedelta(days=window_days)
    end = pd.Timestamp(date) + pd.Timedelta(days=window_days)
    files = select_matching_files("argo", start.strftime("%Y-%m-%d"), end.strftime("%Y-%m-%d"))
    temps: list[float] = []
    sals: list[float] = []
    platforms: set[int] = set()
    days: set[str] = set()
    for f in files[:3]:
        with xr.open_dataset(f) as ds:
            la, lo, pr = ds["LATITUDE"].values, ds["LONGITUDE"].values, ds["PRES"].values
            tm = pd.to_datetime(ds["TIME"].values)
            base = (
                (np.abs(la - lat) <= radius_deg)
                & (np.abs(lo - lon) <= radius_deg)
                & (pr <= 25.0)
                & (tm >= start)
                & (tm <= end)
            )
            for name, bucket in (("TEMP", temps), ("PSAL", sals)):
                if name not in ds:
                    continue
                vals = ds[name].values
                m = base & ~np.isnan(vals)
                if f"{name}_QC" in ds:
                    m = m & np.isin(ds[f"{name}_QC"].values, [1, 2])
                bucket.extend(float(x) for x in vals[m][:500])
            idx = np.where(base)[0]
            if "PLATFORM_NUMBER" in ds:
                platforms.update(int(p) for p in ds["PLATFORM_NUMBER"].values[idx][:200])
            days.update(tm[idx].strftime("%Y-%m-%d")[:200])
    return {
        "radius_deg": radius_deg,
        "window_days": window_days,
        "observation_days": sorted(days),
        "platform_count": len(platforms),
        "near_surface_temperature_c": round(float(np.mean(temps)), 3) if temps else None,
        "near_surface_salinity_psu": round(float(np.mean(sals)), 3) if sals else None,
        "sample_count": len(temps),
    }


def _histogram(z: list[list[float | None]], bins: int = 16) -> dict[str, Any] | None:
    flat = np.array([v for row in z for v in row if v is not None], dtype=float)
    if flat.size < 2:
        return None
    counts, edges = np.histogram(flat, bins=bins)
    return {"edges": [round(float(e), 4) for e in edges], "counts": [int(c) for c in counts]}


def _compass(deg: float) -> str:
    names = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
    return names[int(((deg % 360) + 22.5) // 45) % 8]


def get_region_summary(
    date: str,
    lon_min: float,
    lon_max: float,
    lat_min: float,
    lat_max: float,
) -> dict[str, Any]:
    """Real statistics for each supported parameter inside a bounding box at the nearest time step."""
    plan = [
        ("sst", "Sea surface temperature", "noaa", "sst"),
        ("sst_anomaly", "SST anomaly", "noaa", "sst_anomaly"),
        ("sst_copernicus", "Sea surface temperature (reanalysis)", "copernicus", "sst"),
        ("salinity", "Salinity", "copernicus", "salinity"),
        ("currents", "Current speed", "copernicus", "currents"),
        ("ssh", "Sea surface height", "copernicus", "ssh"),
    ]
    out: dict[str, Any] = {}
    for key, label, src, prm in plan:
        try:
            snapped, gap = snap_to_available(src, prm, date)
            m = get_spatial_map(src, prm, snapped, snapped, lon_min, lon_max, lat_min, lat_max, 0.5, True)
            stats = m.get("stats", {})
            if not stats or stats.get("count", 0) == 0:
                out[key] = {"label": label, "source": src, "available": False, "reason": "No valid ocean cells in this region."}
                continue
            entry: dict[str, Any] = {
                "label": label,
                "source": src,
                "available": True,
                "units": m.get("units", ""),
                "data_date": snapped,
                "days_from_requested": gap,
                "stats": stats,
                "histogram": _histogram(m.get("z", [])),
            }
            if m.get("vectors"):
                mu = float(np.mean([v["u"] for v in m["vectors"]]))
                mv = float(np.mean([v["v"] for v in m["vectors"]]))
                direction = (math.degrees(math.atan2(mu, mv)) + 360.0) % 360.0
                entry["mean_direction_to_deg"] = round(direction, 1)
                entry["mean_direction_to"] = _compass(direction)
            out[key] = entry
        except Exception as exc:
            out[key] = {"label": label, "source": src, "available": False, "reason": str(exc)}
    return {
        "requested_date": date,
        "bbox": {"lon_min": lon_min, "lon_max": lon_max, "lat_min": lat_min, "lat_max": lat_max},
        "parameters": out,
    }
