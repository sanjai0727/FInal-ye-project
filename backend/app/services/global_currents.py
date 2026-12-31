"""Global surface ocean current service backed by Copernicus Marine GLOBAL_ANALYSISFORECAST_PHY_001_024."""

from __future__ import annotations

import json
import math
import os
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import numpy as np
import xarray as xr

from app.core.config import settings
from app.core.logging_config import get_logger

logger = get_logger("oceanmind.global_currents")

# Windows PostgreSQL installs sometimes set CURL_CA_BUNDLE to a missing path.
_ca_bundle = os.environ.get("CURL_CA_BUNDLE")
if _ca_bundle and not os.path.exists(_ca_bundle):
    os.environ.pop("CURL_CA_BUNDLE", None)

PRODUCT_ID = "GLOBAL_ANALYSISFORECAST_PHY_001_024"
DATASET_ID = os.environ.get("CMEMS_GLOBAL_CURRENTS_DATASET_ID", "cmems_mod_glo_phy_anfc_0.083deg_PT1H-m")
NATIVE_RESOLUTION_DEG = 1.0 / 12.0  # 0.0833 deg
DEFAULT_STRIDE = 6  # ~0.5 deg global grid (341 x 720)
SURFACE_DEPTH_M = 0.494025
COVERAGE_START = "2022-06-01T00:00:00Z"

COMPASS_16 = [
    ("N", "Northward"),
    ("NNE", "North-Northeastward"),
    ("NE", "Northeastward"),
    ("ENE", "East-Northeastward"),
    ("E", "Eastward"),
    ("ESE", "East-Southeastward"),
    ("SE", "Southeastward"),
    ("SSE", "South-Southeastward"),
    ("S", "Southward"),
    ("SSW", "South-Southwestward"),
    ("SW", "Southwestward"),
    ("WSW", "West-Southwestward"),
    ("W", "Westward"),
    ("WNW", "West-Northwestward"),
    ("NW", "Northwestward"),
    ("NNW", "North-Northwestward"),
]

_CACHE_LOCK = threading.Lock()
_MEM_CACHE: dict[str, dict[str, Any]] = {}
_MEM_CACHE_MAX = 12


def _cache_dir() -> Path:
    d = settings.oceanmind_processed_root / "global_currents"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _normalize_iso_hour(ts: str) -> str:
    """Normalize an ISO timestamp string to 'YYYY-MM-DDTHH:00:00Z'."""
    raw = ts.strip().replace(" ", "T")
    if raw.endswith("Z"):
        raw = raw[:-1]
    if "+" in raw:
        raw = raw.split("+", 1)[0]
    if len(raw) == 10:
        raw = f"{raw}T12:00:00"
    dt = datetime.fromisoformat(raw).replace(tzinfo=timezone.utc)
    dt = dt.replace(minute=0, second=0, microsecond=0)
    return dt.strftime("%Y-%m-%dT%H:00:00Z")


def compute_speed_and_direction(uo: float, vo: float) -> tuple[float, float, str, str]:
    """Compute current speed (m/s) and flow-TOWARD compass bearing from (uo, vo).

    Convention:
    - uo > 0 means eastward flow (+x)
    - vo > 0 means northward flow (+y)
    - Bearing = (degrees(atan2(uo, vo)) + 360) % 360 (0=N, 90=E, 180=S, 270=W)
    """
    speed = math.hypot(uo, vo)
    bearing = (math.degrees(math.atan2(uo, vo)) + 360.0) % 360.0
    if bearing >= 360.0:
        bearing = 0.0
    idx = int((bearing + 11.25) // 22.5) % 16
    compass, label = COMPASS_16[idx]
    return speed, bearing, compass, label


def _credentials_present() -> bool:
    if os.environ.get("COPERNICUSMARINE_SERVICE_USERNAME") and os.environ.get("COPERNICUSMARINE_SERVICE_PASSWORD"):
        return True
    cred_file = Path.home() / ".copernicusmarine" / ".copernicusmarine-credentials"
    return cred_file.exists() and cred_file.stat().st_size > 0


def _cache_file(ts_iso: str, stride: int) -> Path:
    safe = ts_iso.replace(":", "").replace("-", "")
    return _cache_dir() / f"{DATASET_ID}_{safe}_s{stride}.npz"


def _list_cached_timestamps(stride: int = DEFAULT_STRIDE) -> list[str]:
    suffix = f"_s{stride}.npz"
    out: list[str] = []
    prefix = f"{DATASET_ID}_"
    for p in sorted(_cache_dir().glob(f"{prefix}*{suffix}")):
        token = p.name[len(prefix) : -len(suffix)]
        if len(token) == 16 and token[8] == "T" and token.endswith("Z"):
            try:
                dt = datetime.strptime(token, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
                out.append(dt.strftime("%Y-%m-%dT%H:00:00Z"))
            except ValueError:
                continue
    return sorted(set(out))


def _meta_cache_path() -> Path:
    return _cache_dir() / f"{DATASET_ID}_metadata.json"


def _fetch_remote_time_bounds() -> dict[str, str]:
    """Read actual dataset time bounds from Copernicus Marine (cached 6h on disk)."""
    mp = _meta_cache_path()
    if mp.exists():
        try:
            cached = json.loads(mp.read_text(encoding="utf-8"))
            if time.time() - cached.get("fetched_at_epoch", 0) < 6 * 3600:
                return cached
        except Exception:
            pass

    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    fallback = {
        "coverage_start": COVERAGE_START,
        "coverage_end": (now + timedelta(days=9)).strftime("%Y-%m-%dT%H:00:00Z"),
        "latest_analysis_time": now.strftime("%Y-%m-%dT00:00:00Z"),
        "fetched_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "fetched_at_epoch": time.time(),
        "source_status": "cached_estimate",
    }

    if not _credentials_present():
        return fallback

    try:
        import copernicusmarine as cm

        ds = cm.open_dataset(dataset_id=DATASET_ID, variables=["uo"])
        try:
            tvals = ds["time"].values
            t_start = str(np.datetime_as_string(tvals[0], unit="s")) + "Z"
            t_end = str(np.datetime_as_string(tvals[-1], unit="s")) + "Z"
            # Copernicus operational PHY analysis/forecast runs ~9-10 days into the future.
            t_end_dt = datetime.fromisoformat(t_end[:-1]).replace(tzinfo=timezone.utc)
            analysis_ref = min(now, t_end_dt - timedelta(days=9))
            analysis_ref = analysis_ref.replace(hour=0, minute=0, second=0, microsecond=0)
            info = {
                "coverage_start": t_start,
                "coverage_end": t_end,
                "latest_analysis_time": analysis_ref.strftime("%Y-%m-%dT%H:00:00Z"),
                "fetched_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "fetched_at_epoch": time.time(),
                "source_status": "verified_live_catalogue",
            }
            mp.write_text(json.dumps(info, indent=2), encoding="utf-8")
            return info
        finally:
            ds.close()
    except Exception as exc:
        logger.warning("Could not fetch live Copernicus bounds for %s: %r", DATASET_ID, exc)
        return fallback


def classify_timestamp(ts_iso: str, latest_analysis_iso: str) -> str:
    """Distinguish historical analysis, latest available analysis, and forecast."""
    ts = datetime.fromisoformat(ts_iso.replace("Z", "+00:00"))
    ref = datetime.fromisoformat(latest_analysis_iso.replace("Z", "+00:00"))
    if ts > ref:
        return "forecast"
    if ts == ref:
        return "latest_analysis"
    return "historical_analysis"


def _build_timeline_steps(latest_analysis_iso: str, coverage_end_iso: str) -> list[dict[str, str]]:
    """Build representative timeline steps from cached + recent analysis + forecast window."""
    ref = datetime.fromisoformat(latest_analysis_iso.replace("Z", "+00:00"))
    end = datetime.fromisoformat(coverage_end_iso.replace("Z", "+00:00"))
    steps: dict[str, str] = {}

    # Include any already-cached timestamps so offline/demo replay always works.
    for ts in _list_cached_timestamps():
        steps[ts] = classify_timestamp(ts, latest_analysis_iso)

    # Recent 72h historical analysis at 6-hour steps
    for h in range(-72, 1, 6):
        dt = ref + timedelta(hours=h)
        iso = dt.strftime("%Y-%m-%dT%H:00:00Z")
        steps[iso] = classify_timestamp(iso, latest_analysis_iso)

    # Forecast window (up to +5 days at 6-hour steps, capped at dataset end)
    horizon_end = min(end, ref + timedelta(days=5))
    cur = ref + timedelta(hours=6)
    while cur <= horizon_end:
        iso = cur.strftime("%Y-%m-%dT%H:00:00Z")
        steps[iso] = "forecast"
        cur += timedelta(hours=6)

    return [{"timestamp": k, "data_type": steps[k]} for k in sorted(steps)]


def get_currents_metadata() -> dict[str, Any]:
    bounds = _fetch_remote_time_bounds()
    cached = _list_cached_timestamps()
    latest_analysis = bounds["latest_analysis_time"]
    default_ts = latest_analysis
    if cached and latest_analysis not in cached:
        # Prefer a cached timestamp closest to latest_analysis if available for instant startup.
        default_ts = max(cached)

    return {
        "product_id": PRODUCT_ID,
        "dataset_id": DATASET_ID,
        "variables": ["uo", "vo"],
        "units": "m s-1",
        "depth_m": SURFACE_DEPTH_M,
        "temporal_resolution": "hourly (PT1H-m)",
        "native_spatial_resolution_deg": round(NATIVE_RESOLUTION_DEG, 4),
        "served_spatial_resolution_deg": round(NATIVE_RESOLUTION_DEG * DEFAULT_STRIDE, 4),
        "coverage_start": bounds["coverage_start"],
        "coverage_end": bounds["coverage_end"],
        "latest_analysis_time": latest_analysis,
        "default_timestamp": default_ts,
        "freshness_timestamp": bounds["fetched_at"],
        "source_status": bounds["source_status"],
        "auth_configured": _credentials_present(),
        "cached_timestamps": cached,
        "timeline": _build_timeline_steps(latest_analysis, bounds["coverage_end"]),
        "data_nature": "Model analysis and forecast (not direct in-situ observations)",
    }


def _grid_stats(u: np.ndarray, v: np.ndarray) -> dict[str, Any]:
    valid = np.isfinite(u) & np.isfinite(v)
    if not np.any(valid):
        return {"count": 0, "mean_speed": None, "max_speed": None, "min_speed": None}
    spd = np.hypot(u[valid], v[valid])
    return {
        "count": int(spd.size),
        "mean_speed": round(float(np.mean(spd)), 4),
        "min_speed": round(float(np.min(spd)), 4),
        "max_speed": round(float(np.max(spd)), 4),
    }


def _serialize_grid(
    ts_iso: str,
    stride: int,
    lat: np.ndarray,
    lon: np.ndarray,
    u: np.ndarray,
    v: np.ndarray,
    depth_m: float,
    cached: bool,
) -> dict[str, Any]:
    bounds = _fetch_remote_time_bounds()
    dtype = classify_timestamp(ts_iso, bounds["latest_analysis_time"])
    # Encode NaN as null in flat row-major arrays (lat ascending, lon ascending).
    u_flat = [None if not np.isfinite(x) else round(float(x), 3) for x in u.ravel()]
    v_flat = [None if not np.isfinite(x) else round(float(x), 3) for x in v.ravel()]
    return {
        "product_id": PRODUCT_ID,
        "dataset_id": DATASET_ID,
        "timestamp": ts_iso,
        "data_type": dtype,
        "is_forecast": dtype == "forecast",
        "freshness_timestamp": bounds["fetched_at"],
        "depth_m": round(float(depth_m), 3),
        "units": "m s-1",
        "stride": stride,
        "resolution_deg": round(NATIVE_RESOLUTION_DEG * stride, 4),
        "ny": int(lat.size),
        "nx": int(lon.size),
        "lat": [round(float(x), 4) for x in lat],
        "lon": [round(float(x), 4) for x in lon],
        "u": u_flat,
        "v": v_flat,
        "stats": _grid_stats(u, v),
        "cached": cached,
        "data_nature": "Copernicus Marine model analysis/forecast (not a direct live observation)",
    }


def _load_or_fetch_raw_arrays(
    ts_iso: str,
    stride: int = DEFAULT_STRIDE,
    force_refresh: bool = False,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, float, bool]:
    """Return (lat, lon, u, v, depth_m, from_cache) for a global surface current timestep."""
    npz_path = _cache_file(ts_iso, stride)
    if not force_refresh and npz_path.exists() and npz_path.stat().st_size > 0:
        with np.load(npz_path) as data:
            return (
                data["lat"],
                data["lon"],
                data["u"],
                data["v"],
                float(data["depth_m"]),
                True,
            )

    if not _credentials_present():
        raise RuntimeError(
            "Copernicus Marine credentials are not configured on the backend. "
            "Run `copernicusmarine login` or set COPERNICUSMARINE_SERVICE_USERNAME / PASSWORD."
        )

    import copernicusmarine as cm

    tmp_name = f"_tmp_{os.getpid()}_{int(time.time() * 1000)}.nc"
    tmp_path = _cache_dir() / tmp_name
    req_dt = ts_iso.rstrip("Z")
    t0 = time.time()
    logger.info("Fetching global surface currents %s at %s (stride=%d)...", DATASET_ID, ts_iso, stride)
    try:
        cm.subset(
            dataset_id=DATASET_ID,
            variables=["uo", "vo"],
            start_datetime=req_dt,
            end_datetime=req_dt,
            output_directory=str(_cache_dir()),
            output_filename=tmp_name,
            overwrite=True,
            netcdf_compression_level=0,
            disable_progress_bar=True,
        )
        if not tmp_path.exists() or tmp_path.stat().st_size == 0:
            raise RuntimeError("Copernicus subset returned an empty file.")

        with xr.open_dataset(tmp_path) as ds:
            uo_da = ds["uo"].isel(time=0)
            vo_da = ds["vo"].isel(time=0)
            depth_m = SURFACE_DEPTH_M
            if "depth" in uo_da.dims:
                uo_da = uo_da.isel(depth=0)
                vo_da = vo_da.isel(depth=0)
                depth_m = float(ds["depth"].values[0])
            elif "depth" in ds.coords:
                depth_m = float(np.atleast_1d(ds["depth"].values)[0])

            lat_full = uo_da["latitude"].values.astype("float32")
            lon_full = uo_da["longitude"].values.astype("float32")
            u_full = uo_da.values.astype("float32")
            v_full = vo_da.values.astype("float32")

        # Ensure ascending lat/lon order
        if lat_full.size > 1 and lat_full[0] > lat_full[-1]:
            lat_full = lat_full[::-1]
            u_full = u_full[::-1, :]
            v_full = v_full[::-1, :]
        if lon_full.size > 1 and lon_full[0] > lon_full[-1]:
            lon_full = lon_full[::-1]
            u_full = u_full[:, ::-1]
            v_full = v_full[:, ::-1]

        # Stride-downsample cleanly while preserving exact land masks (NaN).
        lat = lat_full[::stride]
        lon = lon_full[::stride]
        u = u_full[::stride, ::stride]
        v = v_full[::stride, ::stride]

        np.savez_compressed(
            npz_path,
            lat=lat,
            lon=lon,
            u=u,
            v=v,
            depth_m=np.array(depth_m, dtype="float32"),
        )
        logger.info(
            "Cached global currents %s (%dx%d) in %.1fs -> %s (%.2f MB)",
            ts_iso,
            lat.size,
            lon.size,
            time.time() - t0,
            npz_path.name,
            npz_path.stat().st_size / (1024 * 1024),
        )
        return lat, lon, u, v, depth_m, False
    finally:
        tmp_path.unlink(missing_ok=True)


def get_global_currents_grid(
    timestamp: str | None = None,
    stride: int = DEFAULT_STRIDE,
    force_refresh: bool = False,
) -> dict[str, Any]:
    stride = max(2, min(12, int(stride)))
    bounds = _fetch_remote_time_bounds()
    if timestamp:
        ts_iso = _normalize_iso_hour(timestamp)
    else:
        cached = _list_cached_timestamps(stride)
        ts_iso = max(cached) if cached else bounds["latest_analysis_time"]

    mem_key = f"{ts_iso}|s{stride}"
    if not force_refresh:
        with _CACHE_LOCK:
            hit = _MEM_CACHE.get(mem_key)
            if hit is not None:
                return hit

    lat, lon, u, v, depth_m, from_cache = _load_or_fetch_raw_arrays(ts_iso, stride, force_refresh=force_refresh)
    payload = _serialize_grid(ts_iso, stride, lat, lon, u, v, depth_m, from_cache)

    with _CACHE_LOCK:
        if len(_MEM_CACHE) >= _MEM_CACHE_MAX:
            _MEM_CACHE.pop(next(iter(_MEM_CACHE)))
        _MEM_CACHE[mem_key] = payload
    return payload


def get_global_current_point(
    lat: float,
    lon: float,
    timestamp: str | None = None,
    stride: int = DEFAULT_STRIDE,
) -> dict[str, Any]:
    """Query exact uo, vo, speed, and flow-toward compass direction at (lat, lon)."""
    # Wrap longitude into [-180, 180)
    lon_w = ((lon + 180.0) % 360.0) - 180.0
    bounds = _fetch_remote_time_bounds()
    if timestamp:
        ts_iso = _normalize_iso_hour(timestamp)
    else:
        cached = _list_cached_timestamps(stride)
        ts_iso = max(cached) if cached else bounds["latest_analysis_time"]

    dtype = classify_timestamp(ts_iso, bounds["latest_analysis_time"])
    lat_arr, lon_arr, u_arr, v_arr, depth_m, _ = _load_or_fetch_raw_arrays(ts_iso, stride)

    if lat < float(lat_arr[0]) - 0.5 or lat > float(lat_arr[-1]) + 0.5:
        return {
            "status": "out_of_range",
            "lat": round(lat, 4),
            "lon": round(lon_w, 4),
            "timestamp": ts_iso,
            "data_type": dtype,
            "product_id": PRODUCT_ID,
            "dataset_id": DATASET_ID,
            "note": "Latitude is outside the global ocean model grid (-80° to +90°).",
        }

    iy = int(np.argmin(np.abs(lat_arr - lat)))
    ix = int(np.argmin(np.abs(lon_arr - lon_w)))
    uv = float(u_arr[iy, ix])
    vv = float(v_arr[iy, ix])
    if not (np.isfinite(uv) and np.isfinite(vv)):
        return {
            "status": "no_data",
            "lat": round(lat, 4),
            "lon": round(lon_w, 4),
            "timestamp": ts_iso,
            "data_type": dtype,
            "product_id": PRODUCT_ID,
            "dataset_id": DATASET_ID,
            "note": "No valid surface current value at this location (land, sea ice, or masked).",
        }

    speed, bearing, compass, label = compute_speed_and_direction(uv, vv)
    return {
        "status": "ok",
        "lat": round(lat, 4),
        "lon": round(lon_w, 4),
        "cell": {"lat": round(float(lat_arr[iy]), 3), "lon": round(float(lon_arr[ix]), 3)},
        "uo": round(uv, 4),
        "vo": round(vv, 4),
        "speed": round(speed, 4),
        "direction_deg": round(bearing, 1),
        "compass": compass,
        "direction_label": label,
        "units": "m s-1",
        "depth_m": round(float(depth_m), 3),
        "timestamp": ts_iso,
        "data_type": dtype,
        "is_forecast": dtype == "forecast",
        "freshness_timestamp": bounds["fetched_at"],
        "product_id": PRODUCT_ID,
        "dataset_id": DATASET_ID,
        "data_nature": "Copernicus Marine model analysis/forecast (not a direct live observation)",
    }
