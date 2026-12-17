"""Lazy Xarray/Dask oceanographic data reader for ARGO, Copernicus, NOAA, and future NASA files."""

from __future__ import annotations

import re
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
