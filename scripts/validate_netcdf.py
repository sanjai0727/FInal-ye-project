"""NetCDF validation suite for OceanMind AI raw datasets.

Inspects all NetCDF files under C:\\projects\\final yr project\\datasets\\raw\\{argo,copernicus,noaa,nasa}
and writes a detailed validation report to datasets/metadata/validation_report.csv.
"""

from __future__ import annotations

import csv
import logging
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import xarray as xr

PROJECT_ROOT = Path(r"C:\projects\final yr project")
RAW_ROOT = PROJECT_ROOT / "datasets" / "raw"
REPORT_PATH = PROJECT_ROOT / "datasets" / "metadata" / "validation_report.csv"
LOG_FILE = PROJECT_ROOT / "logs" / "dataset_download.log"

REQ_LON_MIN, REQ_LON_MAX = 20.0, 120.0
REQ_LAT_MIN, REQ_LAT_MAX = -60.0, 30.0
REQ_START = np.datetime64("2020-01-01T00:00:00")
REQ_END = np.datetime64("2024-12-31T23:59:59")

SOURCE_SPECS = {
    "argo": {
        "required_vars": {"TEMP", "PSAL", "PRES", "LATITUDE", "LONGITUDE", "TIME"},
        "qc_vars": {"TEMP_QC", "PSAL_QC", "PRES_QC", "POSITION_QC", "TIME_QC"},
        "lat_candidates": ["LATITUDE", "lat", "latitude"],
        "lon_candidates": ["LONGITUDE", "lon", "longitude"],
        "time_candidates": ["TIME", "JULD", "time"],
        "allow_global_bounds": False,
    },
    "copernicus": {
        "required_vars_any": {"thetao", "so", "uo", "vo", "zos"},
        "qc_vars": set(),
        "lat_candidates": ["latitude", "lat"],
        "lon_candidates": ["longitude", "lon"],
        "time_candidates": ["time"],
        "allow_global_bounds": False,
    },
    "noaa": {
        "required_vars": {"sst", "anom"},
        "qc_vars": set(),
        "lat_candidates": ["latitude", "lat"],
        "lon_candidates": ["longitude", "lon"],
        "time_candidates": ["time"],
        "allow_global_bounds": False,
    },
    "nasa": {
        "required_vars": {"chlor_a"},
        "qc_vars": set(),
        "lat_candidates": ["lat", "latitude"],
        "lon_candidates": ["lon", "longitude"],
        "time_candidates": ["time"],
        "allow_global_bounds": True,  # OB.DAAC L3m SMI files may be global or subsetted
    },
}


def setup_logger() -> logging.Logger:
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger("oceanmind.validate")
    logger.setLevel(logging.INFO)
    if not logger.handlers:
        fmt = logging.Formatter("%(asctime)s | %(levelname)s | %(name)s | %(message)s", "%Y-%m-%d %H:%M:%S")
        fh = logging.FileHandler(LOG_FILE, encoding="utf-8")
        fh.setFormatter(fmt)
        sh = logging.StreamHandler(sys.stdout)
        sh.setFormatter(fmt)
        logger.addHandler(fh)
        logger.addHandler(sh)
    return logger


def find_coord(ds: xr.Dataset, candidates: list[str]) -> str | None:
    all_names = set(ds.coords) | set(ds.data_vars)
    for name in candidates:
        if name in all_names:
            return name
    return None


def validate_file(source: str, path: Path) -> dict:
    spec = SOURCE_SPECS[source]
    size_bytes = path.stat().st_size if path.exists() else 0
    row = {
        "source": source,
        "filename": path.name,
        "file_path": str(path),
        "file_size_bytes": size_bytes,
        "non_zero_size": size_bytes > 0,
        "can_open_xarray": False,
        "has_dimensions": False,
        "dimensions": "",
        "expected_vars_present": False,
        "missing_vars": "",
        "qc_vars_present": "",
        "qc_preserved": False,
        "time_min": "",
        "time_max": "",
        "time_in_range": False,
        "lat_min": "",
        "lat_max": "",
        "lon_min": "",
        "lon_max": "",
        "spatial_in_range": False,
        "units_metadata_present": False,
        "validation_status": "FAIL",
        "notes": "",
        "checked_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }

    if size_bytes == 0:
        row["notes"] = "File is empty (0 bytes)"
        return row

    notes: list[str] = []
    try:
        with xr.open_dataset(path) as ds:
            row["can_open_xarray"] = True
            dims = {k: int(v) for k, v in ds.sizes.items()}
            row["dimensions"] = str(dims)
            row["has_dimensions"] = len(dims) > 0 and all(v > 0 for v in dims.values())

            all_vars = set(ds.data_vars) | set(ds.coords)
            if "required_vars" in spec:
                missing = sorted(spec["required_vars"] - all_vars)
                row["expected_vars_present"] = len(missing) == 0
                row["missing_vars"] = ",".join(missing)
                if missing:
                    notes.append(f"Missing vars: {missing}")
            else:
                present_any = sorted(spec["required_vars_any"] & set(ds.data_vars))
                row["expected_vars_present"] = len(present_any) > 0
                if not present_any:
                    notes.append("No expected Copernicus physics variable found")

            # QC check
            qc_found = sorted(v for v in all_vars if "QC" in v.upper())
            row["qc_vars_present"] = ",".join(qc_found)
            if spec["qc_vars"]:
                missing_qc = sorted(spec["qc_vars"] - all_vars)
                row["qc_preserved"] = len(missing_qc) == 0
                if missing_qc:
                    notes.append(f"Missing QC vars: {missing_qc}")
            else:
                row["qc_preserved"] = True if source != "argo" else False

            # Time check
            t_col = find_coord(ds, spec["time_candidates"])
            if t_col is not None:
                t_vals = ds[t_col].values
                if len(t_vals) > 0 and np.issubdtype(t_vals.dtype, np.datetime64):
                    tmin = t_vals.min().astype("datetime64[s]")
                    tmax = t_vals.max().astype("datetime64[s]")
                    row["time_min"] = str(tmin)
                    row["time_max"] = str(tmax)
                    row["time_in_range"] = bool(tmin >= REQ_START and tmax <= REQ_END)
                    if not row["time_in_range"]:
                        notes.append(f"Time outside 2020-2024: {tmin}..{tmax}")
                else:
                    notes.append(f"Time variable {t_col} not datetime64")
            elif source == "nasa":
                # NASA L3m SMI stores time_coverage_start/end in global attributes
                t0 = str(ds.attrs.get("time_coverage_start", ""))
                t1 = str(ds.attrs.get("time_coverage_end", ""))
                row["time_min"] = t0
                row["time_max"] = t1
                row["time_in_range"] = bool(t0[:4].isdigit() and 2020 <= int(t0[:4]) <= 2024)
            else:
                notes.append("No time coordinate found")

            # Spatial bounds check
            lat_col = find_coord(ds, spec["lat_candidates"])
            lon_col = find_coord(ds, spec["lon_candidates"])
            if lat_col and lon_col:
                lat_vals = ds[lat_col].values.astype(float)
                lon_vals = ds[lon_col].values.astype(float)
                lat_min = float(np.nanmin(lat_vals))
                lat_max = float(np.nanmax(lat_vals))
                lon_min = float(np.nanmin(lon_vals))
                lon_max = float(np.nanmax(lon_vals))
                row["lat_min"] = round(lat_min, 4)
                row["lat_max"] = round(lat_max, 4)
                row["lon_min"] = round(lon_min, 4)
                row["lon_max"] = round(lon_max, 4)

                if spec["allow_global_bounds"]:
                    covers_io = (lat_min <= REQ_LAT_MIN + 1.0 and lat_max >= REQ_LAT_MAX - 1.0 and lon_min <= REQ_LON_MIN + 1.0 and lon_max >= REQ_LON_MAX - 1.0)
                    within_io = (lat_min >= REQ_LAT_MIN - 1.0 and lat_max <= REQ_LAT_MAX + 1.0 and lon_min >= REQ_LON_MIN - 1.0 and lon_max <= REQ_LON_MAX + 1.0)
                    row["spatial_in_range"] = covers_io or within_io
                else:
                    row["spatial_in_range"] = (
                        lat_min >= REQ_LAT_MIN - 0.5
                        and lat_max <= REQ_LAT_MAX + 0.5
                        and lon_min >= REQ_LON_MIN - 0.5
                        and lon_max <= REQ_LON_MAX + 0.5
                    )
                if not row["spatial_in_range"]:
                    notes.append(f"Spatial out of bounds: lat=[{lat_min},{lat_max}], lon=[{lon_min},{lon_max}]")
            else:
                notes.append("Missing latitude/longitude coordinates")

            # Units & metadata check on primary data vars
            vars_with_units = [
                v for v in ds.data_vars
                if "units" in ds[v].attrs or "long_name" in ds[v].attrs or "standard_name" in ds[v].attrs
            ]
            row["units_metadata_present"] = len(vars_with_units) > 0 and len(ds.attrs) > 0
            if not row["units_metadata_present"]:
                notes.append("Missing variable units/metadata")

            passed = (
                row["non_zero_size"]
                and row["can_open_xarray"]
                and row["has_dimensions"]
                and row["expected_vars_present"]
                and row["qc_preserved"]
                and row["time_in_range"]
                and row["spatial_in_range"]
                and row["units_metadata_present"]
            )
            row["validation_status"] = "PASS" if passed else "FAIL"
            row["notes"] = "; ".join(notes) if notes else "OK"
    except Exception as exc:
        row["notes"] = f"Open/validation exception: {exc!r}"

    return row


def main() -> int:
    logger = setup_logger()
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    rows: list[dict] = []

    for source in ("argo", "copernicus", "noaa", "nasa"):
        src_dir = RAW_ROOT / source
        nc_files = sorted(src_dir.glob("*.nc")) if src_dir.exists() else []
        logger.info("Validating %d NetCDF files for source=%s...", len(nc_files), source)
        for nc_path in nc_files:
            rows.append(validate_file(source, nc_path))

    fieldnames = [
        "source",
        "filename",
        "file_path",
        "file_size_bytes",
        "non_zero_size",
        "can_open_xarray",
        "has_dimensions",
        "dimensions",
        "expected_vars_present",
        "missing_vars",
        "qc_vars_present",
        "qc_preserved",
        "time_min",
        "time_max",
        "time_in_range",
        "lat_min",
        "lat_max",
        "lon_min",
        "lon_max",
        "spatial_in_range",
        "units_metadata_present",
        "validation_status",
        "notes",
        "checked_at_utc",
    ]
    with open(REPORT_PATH, "w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)

    passed = sum(1 for r in rows if r["validation_status"] == "PASS")
    failed = sum(1 for r in rows if r["validation_status"] != "PASS")
    logger.info("Validation report written to %s | total=%d, PASS=%d, FAIL=%d", REPORT_PATH, len(rows), passed, failed)
    return 1 if failed > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())
