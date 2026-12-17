"""Automated ARGO profile dataset acquisition for OceanMind AI.

Fetches Indian Ocean ARGO float profiles (2020-2024) using argopy in expert mode
to preserve original scientific variable names and quality-control (QC) flags.
Downloads are split into monthly NetCDF files per year with safe retries,
atomic temporary files, resume/skip support, and structured logging.
"""

from __future__ import annotations

import argparse
import calendar
import json
import logging
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Iterable

# Clear stale TLS CA path if it points to a missing file before importing network libs
_ca_bundle = os.environ.get("CURL_CA_BUNDLE")
if _ca_bundle and not os.path.exists(_ca_bundle):
    os.environ.pop("CURL_CA_BUNDLE", None)

import argopy
import xarray as xr
from tqdm import tqdm

PROJECT_ROOT = Path(r"C:\projects\final yr project")
RAW_ARGO_DIR = PROJECT_ROOT / "datasets" / "raw" / "argo"
LOG_FILE = PROJECT_ROOT / "logs" / "dataset_download.log"

# Indian Ocean bounding box: 20E to 120E, 60S to 30N, 0 to 6000 dbar
LON_MIN, LON_MAX = 20.0, 120.0
LAT_MIN, LAT_MAX = -60.0, 30.0
PRES_MIN, PRES_MAX = 0.0, 6000.0

DEFAULT_YEARS = [2020, 2021, 2022, 2023, 2024]
REQUIRED_ARGO_VARS = {"TEMP", "PSAL", "PRES", "LATITUDE", "LONGITUDE", "TIME"}
REQUIRED_QC_VARS = {"TEMP_QC", "PSAL_QC", "PRES_QC", "POSITION_QC", "TIME_QC"}


def setup_logger() -> logging.Logger:
    """Configure file and console logging for ARGO acquisition."""
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger("oceanmind.argo")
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


def is_valid_existing_netcdf(path: Path) -> bool:
    """Return True if an existing NetCDF file is non-empty and readable by xarray."""
    if not path.exists() or path.stat().st_size == 0:
        return False
    try:
        with xr.open_dataset(path) as ds:
            has_points = ds.sizes.get("N_POINTS", 0) > 0
            all_names = set(ds.data_vars) | set(ds.coords)
            return has_points and REQUIRED_ARGO_VARS.issubset(all_names)
    except Exception:
        return False


def sanitize_dataset_attrs(ds: xr.Dataset) -> xr.Dataset:
    """Convert non-NetCDF-serializable dataset attributes (e.g., dicts) to JSON strings."""
    cleaned = ds.copy()
    for key, val in list(cleaned.attrs.items()):
        if isinstance(val, dict):
            cleaned.attrs[key] = json.dumps(val)
    return cleaned


def count_unique_profiles(ds: xr.Dataset) -> int:
    """Count unique (PLATFORM_NUMBER, CYCLE_NUMBER) profiles in an argopy dataset."""
    if "PLATFORM_NUMBER" in ds and "CYCLE_NUMBER" in ds:
        platforms = ds["PLATFORM_NUMBER"].values.tolist()
        cycles = ds["CYCLE_NUMBER"].values.tolist()
        return len(set(zip(platforms, cycles)))
    return 0


def build_month_tasks(years: Iterable[int], months: Iterable[int] | None) -> list[tuple[int, int]]:
    """Build ordered (year, month) pairs to fetch."""
    month_list = list(months) if months else list(range(1, 13))
    return [(y, m) for y in years for m in month_list]


def download_month(
    year: int,
    month: int,
    src: str,
    max_retries: int,
    api_timeout: int,
    logger: logging.Logger,
) -> dict:
    """Download one month of Indian Ocean ARGO profiles with retries and atomic write."""
    last_day = calendar.monthrange(year, month)[1]
    final_path = RAW_ARGO_DIR / f"argo_indian_ocean_{year:04d}_{month:02d}.nc"
    tmp_path = RAW_ARGO_DIR / f"argo_indian_ocean_{year:04d}_{month:02d}.nc.tmp"

    if is_valid_existing_netcdf(final_path):
        size_mb = final_path.stat().st_size / (1024 * 1024)
        logger.info("SKIP existing valid ARGO file: %s (%.2f MB)", final_path.name, size_mb)
        return {"year": year, "month": month, "status": "skipped", "path": str(final_path), "size_bytes": final_path.stat().st_size}

    if tmp_path.exists():
        tmp_path.unlink(missing_ok=True)

    # Try full-month query first (1 ERDDAP scan); fall back to 3 ~10-day sub-slices on retry
    full_month_slice = [(1, last_day)]
    split_slices = [(1, 10), (11, 20), (21, last_day)]
    last_err: Exception | None = None

    for attempt in range(1, max_retries + 1):
        t0 = time.time()
        slices = full_month_slice if attempt == 1 else split_slices
        try:
            logger.info(
                "Fetching ARGO %04d-%02d in %d slice(s) (src=%s, attempt %d/%d)...",
                year,
                month,
                len(slices),
                src,
                attempt,
                max_retries,
            )
            sub_datasets: list[xr.Dataset] = []
            argopy.set_options(api_timeout=api_timeout)
            for d0, d1 in slices:
                s_ts = f"{year:04d}-{month:02d}-{d0:02d}T00:00:00"
                e_ts = f"{year:04d}-{month:02d}-{d1:02d}T23:59:59"
                box = [LON_MIN, LON_MAX, LAT_MIN, LAT_MAX, PRES_MIN, PRES_MAX, s_ts, e_ts]
                sub_ds = argopy.DataFetcher(src=src, mode="expert").region(box).to_xarray()
                sub_datasets.append(sub_ds)

            ds = sub_datasets[0] if len(sub_datasets) == 1 else xr.concat(sub_datasets, dim="N_POINTS")
            ds = ds.assign_coords({"N_POINTS": list(range(ds.sizes["N_POINTS"]))})
            ds = sanitize_dataset_attrs(ds)
            n_points = int(ds.sizes.get("N_POINTS", 0))
            n_profiles = count_unique_profiles(ds)

            if n_points == 0:
                raise ValueError(f"Empty dataset returned for {year:04d}-{month:02d}")

            encoding = {
                var: {"zlib": True, "complevel": 4}
                for var in ds.data_vars
                if ds[var].dtype.kind in ("f", "i", "u")
            }
            ds.to_netcdf(tmp_path, encoding=encoding)
            ds.close()

            # Verify temporary file before promoting
            with xr.open_dataset(tmp_path) as check_ds:
                all_names = set(check_ds.data_vars) | set(check_ds.coords)
                missing = (REQUIRED_ARGO_VARS | REQUIRED_QC_VARS) - all_names
                if missing:
                    raise ValueError(f"Missing expected ARGO variables/QC in {tmp_path.name}: {sorted(missing)}")

            os.replace(tmp_path, final_path)
            size_bytes = final_path.stat().st_size
            elapsed = time.time() - t0
            logger.info(
                "SAVED %s | profiles=%d | points=%d | size=%.2f MB | elapsed=%.1fs",
                final_path.name,
                n_profiles,
                n_points,
                size_bytes / (1024 * 1024),
                elapsed,
            )
            return {
                "year": year,
                "month": month,
                "status": "downloaded",
                "path": str(final_path),
                "profiles": n_profiles,
                "points": n_points,
                "size_bytes": size_bytes,
            }

        except Exception as exc:
            last_err = exc
            tmp_path.unlink(missing_ok=True)
            logger.warning(
                "FAILED ARGO %04d-%02d attempt %d/%d: %r",
                year,
                month,
                attempt,
                max_retries,
                exc,
            )
            if attempt < max_retries:
                backoff = min(60, 10 * (2 ** (attempt - 1)))
                time.sleep(backoff)

    logger.error("EXHAUSTED retries for ARGO %04d-%02d: %r", year, month, last_err)
    return {
        "year": year,
        "month": month,
        "status": "failed",
        "error": repr(last_err),
        "path": str(final_path),
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Download Indian Ocean ARGO profiles via argopy.")
    parser.add_argument("--years", type=int, nargs="+", default=DEFAULT_YEARS, help="Years to download.")
    parser.add_argument("--months", type=int, nargs="+", default=None, help="Specific months (1-12) to download.")
    parser.add_argument("--src", choices=["erddap", "gdac"], default="erddap", help="argopy GDAC data source.")
    parser.add_argument("--workers", type=int, default=1, help="Concurrent monthly requests (1 recommended for argopy).")
    parser.add_argument("--retries", type=int, default=3, help="Max retries per monthly request.")
    parser.add_argument("--timeout", type=int, default=300, help="argopy API timeout in seconds.")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    RAW_ARGO_DIR.mkdir(parents=True, exist_ok=True)
    logger = setup_logger()
    tasks = build_month_tasks(args.years, args.months)
    logger.info(
        "Starting ARGO acquisition: years=%s, total_months=%d, src=%s, workers=%d",
        args.years,
        len(tasks),
        args.src,
        args.workers,
    )

    results = []
    if args.workers <= 1:
        for yr, mo in tqdm(tasks, desc="ARGO months"):
            results.append(download_month(yr, mo, args.src, args.retries, args.timeout, logger))
    else:
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futs = {
                pool.submit(download_month, yr, mo, args.src, args.retries, args.timeout, logger): (yr, mo)
                for yr, mo in tasks
            }
            for fut in tqdm(as_completed(futs), total=len(futs), desc="ARGO months"):
                results.append(fut.result())

    downloaded = [r for r in results if r["status"] == "downloaded"]
    skipped = [r for r in results if r["status"] == "skipped"]
    failed = [r for r in results if r["status"] == "failed"]

    total_bytes = sum(r.get("size_bytes", 0) for r in downloaded + skipped)
    logger.info(
        "ARGO summary: downloaded=%d, skipped=%d, failed=%d, total_size=%.2f GB",
        len(downloaded),
        len(skipped),
        len(failed),
        total_bytes / (1024 ** 3),
    )
    if failed:
        for f in failed:
            logger.error("ARGO failed slice %04d-%02d: %s", f["year"], f["month"], f.get("error"))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
