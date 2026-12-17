"""Automated NOAA Daily OISST v2.1 dataset acquisition for OceanMind AI.

Primary endpoint (2020-03 through 2024-12):
    Official NOAA NCEI ERDDAP:
    https://www.ncei.noaa.gov/erddap/griddap/ncdc_oisst_v2_avhrr_by_time_zlev_lat_lon

Fallback for 2020-01 and 2020-02 (NCEI ERDDAP starts at 2020-02-28T12:00:00Z):
    Official NOAA NCEI OISST v2.1 NetCDF archive:
    https://www.ncei.noaa.gov/data/sea-surface-temperature-optimum-interpolation/v2.1/access/avhrr/
"""

from __future__ import annotations

import argparse
import calendar
from concurrent.futures import ThreadPoolExecutor
import io
import logging
import os
import sys
import time
from pathlib import Path
from typing import Iterable

_ca_bundle = os.environ.get("CURL_CA_BUNDLE")
if _ca_bundle and not os.path.exists(_ca_bundle):
    os.environ.pop("CURL_CA_BUNDLE", None)

import requests
import xarray as xr
from tqdm import tqdm

PROJECT_ROOT = Path(r"C:\projects\final yr project")
RAW_NOAA_DIR = PROJECT_ROOT / "datasets" / "raw" / "noaa"
LOG_FILE = PROJECT_ROOT / "logs" / "dataset_download.log"

ERDDAP_BASE = "https://www.ncei.noaa.gov/erddap/griddap/ncdc_oisst_v2_avhrr_by_time_zlev_lat_lon"
NCEI_ARCHIVE_BASE = "https://www.ncei.noaa.gov/data/sea-surface-temperature-optimum-interpolation/v2.1/access/avhrr"

VARIABLES = ["sst", "anom", "err", "ice"]
LON_MIN, LON_MAX = 20.0, 120.0
LAT_MIN, LAT_MAX = -60.0, 30.0
DEFAULT_YEARS = [2020, 2021, 2022, 2023, 2024]


def setup_logger() -> logging.Logger:
    """Configure file and console logging for NOAA OISST acquisition."""
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger("oceanmind.noaa")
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
    """Return True if an existing NOAA OISST NetCDF file is non-empty and valid."""
    if not path.exists() or path.stat().st_size == 0:
        return False
    try:
        with xr.open_dataset(path) as ds:
            has_vars = {"sst", "anom"}.issubset(set(ds.data_vars))
            has_time = ds.sizes.get("time", 0) >= 28
            return has_vars and has_time
    except Exception:
        return False


def build_erddap_url(year: int, month: int, day_start: int, day_end: int) -> str:
    """Build official NCEI ERDDAP griddap NetCDF subset URL for a day range."""
    t0 = f"{year:04d}-{month:02d}-{day_start:02d}T12:00:00Z"
    t1 = f"{year:04d}-{month:02d}-{day_end:02d}T12:00:00Z"
    query_parts = [
        f"{var}[({t0}):1:({t1})][(0.0):1:(0.0)][({LAT_MIN}):1:({LAT_MAX})][({LON_MIN}):1:({LON_MAX})]"
        for var in VARIABLES
    ]
    return f"{ERDDAP_BASE}.nc?" + ",".join(query_parts)


def download_month_erddap(
    session: requests.Session,
    year: int,
    month: int,
    tmp_path: Path,
    timeout: int,
) -> None:
    """Download one month of NOAA OISST v2.1 via NCEI ERDDAP in two half-month slices."""
    last_day = calendar.monthrange(year, month)[1]
    halves = [(1, 15), (16, last_day)]
    parts: list[xr.Dataset] = []
    for d0, d1 in halves:
        part_path = tmp_path.with_suffix(f".part_{d0}_{d1}.nc")
        part_path.unlink(missing_ok=True)
        url = build_erddap_url(year, month, d0, d1)
        with session.get(url, stream=True, timeout=timeout) as resp:
            resp.raise_for_status()
            with open(part_path, "wb") as fh:
                for chunk in resp.iter_content(chunk_size=1024 * 1024):
                    if chunk:
                        fh.write(chunk)
        with xr.open_dataset(part_path) as ds:
            parts.append(ds.load())
        part_path.unlink(missing_ok=True)

    combined = xr.concat(parts, dim="time")
    encoding = {v: {"zlib": True, "complevel": 4, "dtype": "float32"} for v in VARIABLES}
    combined.to_netcdf(tmp_path, encoding=encoding)
    combined.close()


def _fetch_one_archive_day(
    year: int,
    month: int,
    day: int,
    timeout: int,
) -> tuple[int, xr.Dataset]:
    """Fetch and subset one daily NCEI v2.1 NetCDF file with retries."""
    ymd = f"{year:04d}{month:02d}{day:02d}"
    ym = f"{year:04d}{month:02d}"
    url = f"{NCEI_ARCHIVE_BASE}/{ym}/oisst-avhrr-v02r01.{ymd}.nc"
    last_exc: Exception | None = None
    for d_try in range(1, 4):
        try:
            with requests.Session() as sess:
                resp = sess.get(url, timeout=timeout)
                resp.raise_for_status()
            with xr.open_dataset(io.BytesIO(resp.content)) as ds:
                sub = ds[VARIABLES].sel(
                    lat=slice(LAT_MIN, LAT_MAX),
                    lon=slice(LON_MIN, LON_MAX),
                ).rename({"zlev": "depth", "lat": "latitude", "lon": "longitude"}).load()
                return day, sub
        except Exception as exc:
            last_exc = exc
            time.sleep(3 * d_try)
    raise last_exc  # type: ignore[misc]


def download_month_archive(
    session: requests.Session,
    year: int,
    month: int,
    tmp_path: Path,
    timeout: int,
) -> None:
    """Download daily NCEI v2.1 NetCDF files with 4-worker concurrency and subset to Indian Ocean."""
    last_day = calendar.monthrange(year, month)[1]
    days = list(range(1, last_day + 1))
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda d: _fetch_one_archive_day(year, month, d, timeout), days))
    results.sort(key=lambda item: item[0])
    daily_subsets = [sub for _, sub in results]

    combined = xr.concat(daily_subsets, dim="time")
    combined.attrs["sourceUrl"] = f"{NCEI_ARCHIVE_BASE}/{year:04d}{month:02d}/"
    combined.attrs["product_version"] = "Version v02r01"
    combined.attrs["title"] = "NOAA Daily OISST v2.1 (NCEI Archive subset to Indian Ocean)"
    encoding = {v: {"zlib": True, "complevel": 4, "dtype": "float32"} for v in VARIABLES}
    combined.to_netcdf(tmp_path, encoding=encoding)
    combined.close()


def download_month(
    session: requests.Session,
    year: int,
    month: int,
    max_retries: int,
    timeout: int,
    logger: logging.Logger,
) -> dict:
    """Download one month of NOAA OISST v2.1 with retries and atomic verification."""
    final_path = RAW_NOAA_DIR / f"noaa_oisst_v21_indian_ocean_{year:04d}_{month:02d}.nc"
    tmp_path = RAW_NOAA_DIR / f"noaa_oisst_v21_indian_ocean_{year:04d}_{month:02d}.nc.tmp"

    if is_valid_existing_netcdf(final_path):
        size_mb = final_path.stat().st_size / (1024 * 1024)
        logger.info("SKIP existing valid NOAA file: %s (%.2f MB)", final_path.name, size_mb)
        return {"year": year, "month": month, "status": "skipped", "path": str(final_path), "size_bytes": final_path.stat().st_size}

    if tmp_path.exists():
        tmp_path.unlink(missing_ok=True)

    # NCEI ERDDAP coverage starts 2020-02-28T12:00:00Z; use official NCEI v2.1 archive for 2020-01 and 2020-02
    use_archive = (year == 2020 and month in (1, 2))
    source_mode = "ncei_v21_archive" if use_archive else "ncei_erddap"
    last_err: Exception | None = None

    for attempt in range(1, max_retries + 1):
        t0 = time.time()
        try:
            logger.info(
                "Fetching NOAA OISST v2.1 %04d-%02d (%s, attempt %d/%d)...",
                year,
                month,
                source_mode,
                attempt,
                max_retries,
            )
            if use_archive:
                download_month_archive(session, year, month, tmp_path, timeout)
            else:
                try:
                    download_month_erddap(session, year, month, tmp_path, timeout)
                except requests.HTTPError as erddap_http_exc:
                    if erddap_http_exc.response is not None and erddap_http_exc.response.status_code == 404:
                        logger.warning(
                            "NOAA %04d-%02d ERDDAP returned 404; immediately falling back to NCEI v2.1 archive...",
                            year,
                            month,
                        )
                        download_month_archive(session, year, month, tmp_path, timeout)
                    elif attempt == max_retries:
                        logger.warning(
                            "NOAA %04d-%02d ERDDAP failed on final attempt (%r); falling back to NCEI v2.1 archive...",
                            year,
                            month,
                            erddap_http_exc,
                        )
                        download_month_archive(session, year, month, tmp_path, timeout)
                    else:
                        raise
                except Exception as erddap_exc:
                    if attempt == max_retries:
                        logger.warning(
                            "NOAA %04d-%02d ERDDAP failed on final attempt (%r); falling back to NCEI v2.1 archive...",
                            year,
                            month,
                            erddap_exc,
                        )
                        download_month_archive(session, year, month, tmp_path, timeout)
                    else:
                        raise

            with xr.open_dataset(tmp_path) as check_ds:
                missing_vars = set(VARIABLES) - set(check_ds.data_vars)
                if missing_vars:
                    raise ValueError(f"Missing variables {sorted(missing_vars)} in {tmp_path.name}")
                n_times = int(check_ds.sizes.get("time", 0))
                if n_times < 28:
                    raise ValueError(f"Unexpected time steps ({n_times}) in {tmp_path.name}")

            os.replace(tmp_path, final_path)
            size_bytes = final_path.stat().st_size
            logger.info(
                "SAVED %s | days=%d | size=%.2f MB | elapsed=%.1fs",
                final_path.name,
                n_times,
                size_bytes / (1024 * 1024),
                time.time() - t0,
            )
            return {
                "year": year,
                "month": month,
                "status": "downloaded",
                "path": str(final_path),
                "days": n_times,
                "size_bytes": size_bytes,
            }
        except Exception as exc:
            last_err = exc
            tmp_path.unlink(missing_ok=True)
            logger.warning("FAILED NOAA %04d-%02d attempt %d/%d: %r", year, month, attempt, max_retries, exc)
            if attempt < max_retries:
                time.sleep(min(60, 10 * (2 ** (attempt - 1))))

    logger.error("EXHAUSTED retries for NOAA %04d-%02d: %r", year, month, last_err)
    return {"year": year, "month": month, "status": "failed", "error": repr(last_err), "path": str(final_path)}


def build_month_tasks(years: Iterable[int], months: Iterable[int] | None) -> list[tuple[int, int]]:
    month_list = list(months) if months else list(range(1, 13))
    return [(y, m) for y in years for m in month_list]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Download NOAA Daily OISST v2.1 for Indian Ocean.")
    parser.add_argument("--years", type=int, nargs="+", default=DEFAULT_YEARS, help="Years to download.")
    parser.add_argument("--months", type=int, nargs="+", default=None, help="Months (1-12) to download.")
    parser.add_argument("--retries", type=int, default=3, help="Max retries per month.")
    parser.add_argument("--timeout", type=int, default=120, help="HTTP request timeout in seconds.")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    RAW_NOAA_DIR.mkdir(parents=True, exist_ok=True)
    logger = setup_logger()
    tasks = build_month_tasks(args.years, args.months)
    logger.info("Starting NOAA OISST v2.1 acquisition: years=%s, total_months=%d", args.years, len(tasks))

    results = []
    with requests.Session() as session:
        for yr, mo in tqdm(tasks, desc="NOAA OISST months"):
            results.append(download_month(session, yr, mo, args.retries, args.timeout, logger))

    downloaded = [r for r in results if r["status"] == "downloaded"]
    skipped = [r for r in results if r["status"] == "skipped"]
    failed = [r for r in results if r["status"] == "failed"]
    total_bytes = sum(r.get("size_bytes", 0) for r in downloaded + skipped)
    logger.info(
        "NOAA summary: downloaded=%d, skipped=%d, failed=%d, total_size=%.2f GB",
        len(downloaded),
        len(skipped),
        len(failed),
        total_bytes / (1024 ** 3),
    )
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
