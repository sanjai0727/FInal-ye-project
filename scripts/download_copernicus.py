"""Automated Copernicus Marine metadata inspection, size estimation, and download.

Target product: GLOBAL_MULTIYEAR_PHY_001_030
Variables: thetao, so, uo, vo, zos
Region: Indian Ocean (20E-120E, 60S-30N), 2020-01-01 to 2024-12-31.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import shutil
import sys
import time
from pathlib import Path

_ca_bundle = os.environ.get("CURL_CA_BUNDLE")
if _ca_bundle and not os.path.exists(_ca_bundle):
    os.environ.pop("CURL_CA_BUNDLE", None)

import copernicusmarine as cm
import xarray as xr
from tqdm import tqdm

PROJECT_ROOT = Path(r"C:\projects\final yr project")
RAW_CMEMS_DIR = PROJECT_ROOT / "datasets" / "raw" / "copernicus"
METADATA_DIR = PROJECT_ROOT / "datasets" / "metadata"
LOG_FILE = PROJECT_ROOT / "logs" / "dataset_download.log"

PRODUCT_ID = "GLOBAL_MULTIYEAR_PHY_001_030"
DEFAULT_DATASET_ID = "cmems_mod_glo_phy_my_0.083deg_P1D-m"
MONTHLY_DATASET_ID = "cmems_mod_glo_phy_my_0.083deg_P1M-m"
REQUIRED_VARIABLES = ["thetao", "so", "uo", "vo", "zos"]
DEFAULT_YEARS = [2020, 2021, 2022, 2023, 2024]

LON_MIN, LON_MAX = 20.0, 120.0
LAT_MIN, LAT_MAX = -60.0, 30.0


def setup_logger() -> logging.Logger:
    """Configure file and console logging for Copernicus Marine acquisition."""
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger("oceanmind.copernicus")
    logger.setLevel(logging.INFO)
    if not logger.handlers:
        fmt = logging.Formatter(
            "%(asctime)s | %(levelname)s | %(name)s | %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S",
        )
        fh = logging.FileHandler(LOG_FILE, encoding="utf-8")
        fh.setFormatter(fmt)
        sh = logging.StreamHandler(sys.stdout)
        sh.setFormatter(fmt)
        logger.addHandler(fh)
        logger.addHandler(sh)
    return logger


def inspect_product_metadata(logger: logging.Logger) -> dict:
    """Inspect GLOBAL_MULTIYEAR_PHY_001_030 via copernicusmarine.describe."""
    logger.info("Inspecting Copernicus Marine product metadata for %s...", PRODUCT_ID)
    cat = cm.describe(product_id=PRODUCT_ID)
    summary: dict = {"product_id": PRODUCT_ID, "datasets": {}}

    for prod in cat.products:
        summary["title"] = prod.title
        for ds in prod.datasets:
            ds_info = {"dataset_name": ds.dataset_name, "versions": {}}
            for ver in ds.versions:
                ver_vars = {}
                for part in ver.parts:
                    for svc in part.services:
                        if svc.service_short_name in ("geoseries", "arco-geo-series"):
                            for v in svc.variables:
                                coords = {}
                                for c in v.coordinates:
                                    vals = getattr(c, "values", None)
                                    coords[c.coordinate_id] = {
                                        "min": c.minimum_value,
                                        "max": c.maximum_value,
                                        "step": c.step,
                                        "n_values": len(vals) if vals else None,
                                        "units": c.coordinate_unit,
                                    }
                                ver_vars[v.short_name] = {
                                    "standard_name": v.standard_name,
                                    "units": v.units,
                                    "coordinates": coords,
                                }
                if ver_vars:
                    ds_info["versions"][ver.label] = ver_vars
            summary["datasets"][ds.dataset_id] = ds_info
    return summary


def estimate_subset_size_gb(dataset_id: str, metadata: dict, years: list[int]) -> dict:
    """Estimate raw uncompressed and compressed NetCDF size for Indian Ocean 2020-2024."""
    ds_info = metadata["datasets"].get(dataset_id)
    if not ds_info or not ds_info["versions"]:
        raise ValueError(f"Dataset {dataset_id} metadata not found in {PRODUCT_ID}")

    latest_ver = sorted(ds_info["versions"].keys())[-1]
    vars_meta = ds_info["versions"][latest_ver]

    # Grid spacing from thetao metadata (0.083333 deg = 1/12 deg)
    ref_coords = vars_meta["thetao"]["coordinates"]
    dlat = float(ref_coords["latitude"]["step"])
    dlon = float(ref_coords["longitude"]["step"])
    n_lat = int(round((LAT_MAX - LAT_MIN) / dlat)) + 1
    n_lon = int(round((LON_MAX - LON_MIN) / dlon)) + 1
    n_depth = int(ref_coords["depth"]["n_values"] or 50)

    is_daily = "P1D" in dataset_id
    n_times = sum(366 if (y % 4 == 0 and (y % 100 != 0 or y % 400 == 0)) else 365 for y in years) if is_daily else 12 * len(years)

    per_var_gb = {}
    total_raw_gb = 0.0
    for var in REQUIRED_VARIABLES:
        if var not in vars_meta:
            continue
        has_depth = "depth" in vars_meta[var]["coordinates"]
        nz = n_depth if has_depth else 1
        # float32 payload estimate (4 bytes per grid cell)
        raw_bytes = n_times * nz * n_lat * n_lon * 4
        raw_gb = raw_bytes / (1024 ** 3)
        per_var_gb[var] = {
            "dimensions": f"{n_times} x {nz} x {n_lat} x {n_lon}" if has_depth else f"{n_times} x {n_lat} x {n_lon}",
            "raw_float32_gb": round(raw_gb, 2),
            "est_compressed_netcdf_gb_range": [round(raw_gb * 0.25, 2), round(raw_gb * 0.50, 2)],
        }
        total_raw_gb += raw_gb

    return {
        "dataset_id": dataset_id,
        "version": latest_ver,
        "temporal_resolution": "daily (P1D-m)" if is_daily else "monthly (P1M-m)",
        "spatial_resolution_deg": round(dlat, 6),
        "grid_shape_lat_lon_depth": [n_lat, n_lon, n_depth],
        "time_steps": n_times,
        "per_variable": per_var_gb,
        "total_raw_float32_gb": round(total_raw_gb, 2),
        "est_total_compressed_gb_range": [round(total_raw_gb * 0.25, 2), round(total_raw_gb * 0.50, 2)],
    }


def check_credentials(logger: logging.Logger) -> bool:
    """Check whether valid Copernicus Marine credentials are configured."""
    try:
        return bool(cm.login(check_credentials_valid=True))
    except Exception as exc:
        logger.warning("Copernicus Marine credential check failed: %r", exc)
        return False


def is_valid_existing_netcdf(path: Path, expected_var: str) -> bool:
    """Check that an existing NetCDF file is non-empty and readable."""
    if not path.exists() or path.stat().st_size == 0:
        return False
    try:
        with xr.open_dataset(path) as ds:
            return expected_var in ds.data_vars and ds.sizes.get("time", 0) > 0
    except Exception:
        return False


def download_slice(
    dataset_id: str,
    year: int,
    variable: str,
    max_retries: int,
    compression_level: int,
    logger: logging.Logger,
) -> dict:
    """Download one (year, variable) Indian Ocean subset via copernicusmarine.subset."""
    out_name = f"{dataset_id}_{variable}_{year:04d}.nc"
    final_path = RAW_CMEMS_DIR / out_name
    tmp_name = f"{dataset_id}_{variable}_{year:04d}.tmp.nc"
    tmp_path = RAW_CMEMS_DIR / tmp_name

    if is_valid_existing_netcdf(final_path, variable):
        size_mb = final_path.stat().st_size / (1024 * 1024)
        logger.info("SKIP existing valid Copernicus file: %s (%.2f MB)", final_path.name, size_mb)
        return {"year": year, "variable": variable, "status": "skipped", "path": str(final_path), "size_bytes": final_path.stat().st_size}

    if tmp_path.exists():
        tmp_path.unlink(missing_ok=True)

    start_dt = f"{year:04d}-01-01T00:00:00"
    end_dt = f"{year:04d}-12-31T23:59:59"
    last_err: Exception | None = None

    for attempt in range(1, max_retries + 1):
        t0 = time.time()
        try:
            logger.info(
                "Downloading Copernicus %s | var=%s | year=%04d (attempt %d/%d)...",
                dataset_id,
                variable,
                year,
                attempt,
                max_retries,
            )
            cm.subset(
                dataset_id=dataset_id,
                variables=[variable],
                minimum_longitude=LON_MIN,
                maximum_longitude=LON_MAX,
                minimum_latitude=LAT_MIN,
                maximum_latitude=LAT_MAX,
                start_datetime=start_dt,
                end_datetime=end_dt,
                output_directory=str(RAW_CMEMS_DIR),
                output_filename=tmp_name,
                overwrite=True,
                netcdf_compression_level=compression_level,
                disable_progress_bar=True,
            )
            if not is_valid_existing_netcdf(tmp_path, variable):
                raise ValueError(f"Downloaded file failed xarray check: {tmp_path}")

            os.replace(tmp_path, final_path)
            size_bytes = final_path.stat().st_size
            logger.info(
                "SAVED %s | size=%.2f MB | elapsed=%.1fs",
                final_path.name,
                size_bytes / (1024 * 1024),
                time.time() - t0,
            )
            return {
                "year": year,
                "variable": variable,
                "status": "downloaded",
                "path": str(final_path),
                "size_bytes": size_bytes,
            }
        except Exception as exc:
            last_err = exc
            tmp_path.unlink(missing_ok=True)
            logger.warning("FAILED Copernicus %s %s %04d attempt %d/%d: %r", dataset_id, variable, year, attempt, max_retries, exc)
            if attempt < max_retries:
                time.sleep(min(60, 10 * (2 ** (attempt - 1))))

    logger.error("EXHAUSTED retries for Copernicus %s %s %04d: %r", dataset_id, variable, year, last_err)
    return {"year": year, "variable": variable, "status": "failed", "error": repr(last_err), "path": str(final_path)}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Inspect and download Copernicus Marine GLOBAL_MULTIYEAR_PHY_001_030.")
    parser.add_argument("--dataset-id", default=DEFAULT_DATASET_ID, help="Copernicus dataset ID.")
    parser.add_argument("--years", type=int, nargs="+", default=DEFAULT_YEARS, help="Years to estimate/download.")
    parser.add_argument("--variables", nargs="+", default=REQUIRED_VARIABLES, help="Variables to download.")
    parser.add_argument("--estimate-only", action="store_true", help="Inspect metadata and estimate size without downloading.")
    parser.add_argument("--max-raw-gb", type=float, default=250.0, help="Safety cap (raw GB) before requiring explicit override.")
    parser.add_argument("--allow-large", action="store_true", help="Proceed even if raw estimate exceeds --max-raw-gb.")
    parser.add_argument("--compression-level", type=int, default=4, help="NetCDF zlib compression level (0-9).")
    parser.add_argument("--retries", type=int, default=3, help="Max retries per slice.")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    RAW_CMEMS_DIR.mkdir(parents=True, exist_ok=True)
    METADATA_DIR.mkdir(parents=True, exist_ok=True)
    logger = setup_logger()

    meta = inspect_product_metadata(logger)
    daily_est = estimate_subset_size_gb(DEFAULT_DATASET_ID, meta, args.years)
    monthly_est = estimate_subset_size_gb(MONTHLY_DATASET_ID, meta, args.years)
    selected_est = estimate_subset_size_gb(args.dataset_id, meta, args.years)

    free_gb = shutil.disk_usage(PROJECT_ROOT).free / (1024 ** 3)
    report = {
        "product_id": PRODUCT_ID,
        "selected_dataset_id": args.dataset_id,
        "disk_free_gb": round(free_gb, 2),
        "daily_estimate": daily_est,
        "monthly_estimate": monthly_est,
    }
    report_path = METADATA_DIR / "copernicus_metadata_estimate.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    logger.info("Saved Copernicus metadata & size estimate to %s", report_path)
    logger.info(
        "Estimated raw size for %s: %.2f GB (compressed est %.2f-%.2f GB); free disk=%.2f GB",
        args.dataset_id,
        selected_est["total_raw_float32_gb"],
        selected_est["est_total_compressed_gb_range"][0],
        selected_est["est_total_compressed_gb_range"][1],
        free_gb,
    )

    if args.estimate_only:
        print(json.dumps(report, indent=2))
        return 0

    if selected_est["total_raw_float32_gb"] > args.max_raw_gb and not args.allow_large:
        logger.warning(
            "Selected dataset %s estimated raw size (%.2f GB) exceeds safety cap (%.2f GB). "
            "Stopping before download; pass --allow-large or switch to monthly (%s, est %.2f GB raw).",
            args.dataset_id,
            selected_est["total_raw_float32_gb"],
            args.max_raw_gb,
            MONTHLY_DATASET_ID,
            monthly_est["total_raw_float32_gb"],
        )
        return 2

    if not check_credentials(logger):
        logger.error(
            "Copernicus Marine credentials not found or invalid. "
            "Run `copernicusmarine login` or set COPERNICUSMARINE_SERVICE_USERNAME and COPERNICUSMARINE_SERVICE_PASSWORD."
        )
        return 3

    tasks = [(yr, var) for yr in args.years for var in args.variables]
    results = []
    for yr, var in tqdm(tasks, desc="Copernicus slices"):
        results.append(download_slice(args.dataset_id, yr, var, args.retries, args.compression_level, logger))

    failed = [r for r in results if r["status"] == "failed"]
    if failed:
        logger.error("Copernicus finished with %d failed slices.", len(failed))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
