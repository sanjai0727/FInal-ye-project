"""Generate datasets/metadata/dataset_catalog.csv from downloaded raw files and verified metadata."""

from __future__ import annotations

import csv
import json
import logging
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import xarray as xr

PROJECT_ROOT = Path(r"C:\projects\final yr project")
RAW_ROOT = PROJECT_ROOT / "datasets" / "raw"
CATALOG_PATH = PROJECT_ROOT / "datasets" / "metadata" / "dataset_catalog.csv"
VALIDATION_PATH = PROJECT_ROOT / "datasets" / "metadata" / "validation_report.csv"
LOG_FILE = PROJECT_ROOT / "logs" / "dataset_download.log"


def setup_logger() -> logging.Logger:
    LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger("oceanmind.catalog")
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


def load_validation_map() -> dict[str, str]:
    if not VALIDATION_PATH.exists():
        return {}
    with open(VALIDATION_PATH, "r", encoding="utf-8") as fh:
        return {row["file_path"]: row["validation_status"] for row in csv.DictReader(fh)}


def inspect_file_record(source: str, path: Path, val_status: str) -> dict:
    stat = path.stat()
    mtime_utc = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    defaults = {
        "argo": {
            "product_name": "Argo Global Data Assembly Centre (GDAC) Profiles",
            "dataset_id": "ArgoFloats",
            "spatial_res": "Discrete profiling floats (point/profile observations)",
            "source_url": "https://erddap.ifremer.fr/erddap/tabledap/ArgoFloats",
            "product_version": "Argo-3.1 (DOI 10.17882/42182)",
        },
        "copernicus": {
            "product_name": "Global Ocean Physics Reanalysis (GLOBAL_MULTIYEAR_PHY_001_030)",
            "dataset_id": "UNKNOWN",
            "spatial_res": "0.083333 deg (~1/12 deg)",
            "source_url": "https://data.marine.copernicus.eu/product/GLOBAL_MULTIYEAR_PHY_001_030",
            "product_version": "202311",
        },
        "noaa": {
            "product_name": "NOAA Daily Optimum Interpolation SST (OISST) v2.1",
            "dataset_id": "ncdc_oisst_v2_avhrr_by_time_zlev_lat_lon",
            "spatial_res": "0.25 deg",
            "source_url": "https://www.ncei.noaa.gov/erddap/griddap/ncdc_oisst_v2_avhrr_by_time_zlev_lat_lon",
            "product_version": "Version v02r01",
        },
        "nasa": {
            "product_name": "Aqua MODIS Level-3 Global Mapped Chlorophyll (CHL)",
            "dataset_id": "MODISA_L3m_CHL",
            "spatial_res": "UNKNOWN",
            "source_url": "https://oceandata.sci.gsfc.nasa.gov/",
            "product_version": "2022.0",
        },
    }[source]

    record = {
        "Source": source.upper(),
        "Dataset/product name": defaults["product_name"],
        "Dataset ID": defaults["dataset_id"],
        "Original filename": path.name,
        "File path": str(path),
        "File size": f"{stat.st_size} bytes ({stat.st_size / (1024 * 1024):.2f} MB)",
        "Start date": "UNKNOWN",
        "End date": "UNKNOWN",
        "Variables": "UNKNOWN",
        "Units": "UNKNOWN",
        "Spatial coverage": "UNKNOWN",
        "Spatial resolution": defaults["spatial_res"],
        "Vertical coverage": "N/A",
        "Download status": f"DOWNLOADED ({val_status})" if val_status else "DOWNLOADED",
        "Download timestamp": mtime_utc,
        "Source URL": defaults["source_url"],
        "Product version": defaults["product_version"],
    }

    try:
        with xr.open_dataset(path) as ds:
            vars_list = sorted(list(ds.data_vars))
            record["Variables"] = "; ".join(vars_list) if vars_list else "UNKNOWN"

            units_pairs = []
            for v in vars_list:
                u = ds[v].attrs.get("units")
                if u is not None:
                    units_pairs.append(f"{v}={u}")
            record["Units"] = "; ".join(units_pairs) if units_pairs else "UNKNOWN"

            # Time coverage
            for tcol in ("TIME", "time"):
                if tcol in ds and ds[tcol].size > 0 and np.issubdtype(ds[tcol].dtype, np.datetime64):
                    record["Start date"] = str(ds[tcol].values.min().astype("datetime64[s]"))
                    record["End date"] = str(ds[tcol].values.max().astype("datetime64[s]"))
                    break
            else:
                if "time_coverage_start" in ds.attrs:
                    record["Start date"] = str(ds.attrs["time_coverage_start"])
                if "time_coverage_end" in ds.attrs:
                    record["End date"] = str(ds.attrs["time_coverage_end"])

            # Spatial coverage
            lat_col = next((c for c in ("LATITUDE", "latitude", "lat") if c in ds), None)
            lon_col = next((c for c in ("LONGITUDE", "longitude", "lon") if c in ds), None)
            if lat_col and lon_col:
                lat_min = float(np.nanmin(ds[lat_col].values))
                lat_max = float(np.nanmax(ds[lat_col].values))
                lon_min = float(np.nanmin(ds[lon_col].values))
                lon_max = float(np.nanmax(ds[lon_col].values))
                record["Spatial coverage"] = f"lat: [{lat_min:.3f}, {lat_max:.3f}], lon: [{lon_min:.3f}, {lon_max:.3f}]"

            # Vertical coverage
            if "PRES" in ds:
                pmin = float(np.nanmin(ds["PRES"].values))
                pmax = float(np.nanmax(ds["PRES"].values))
                record["Vertical coverage"] = f"{pmin:.1f} to {pmax:.1f} decibar"
            elif "depth" in ds:
                dmin = float(np.nanmin(ds["depth"].values))
                dmax = float(np.nanmax(ds["depth"].values))
                record["Vertical coverage"] = f"{dmin:.2f} to {dmax:.2f} m ({ds['depth'].size} levels)"

            # Source URL / version overrides from file attrs
            if "sourceUrl" in ds.attrs:
                record["Source URL"] = str(ds.attrs["sourceUrl"])
            elif "Fetched_from" in ds.attrs:
                record["Source URL"] = str(ds.attrs["Fetched_from"])
            if "product_version" in ds.attrs:
                record["Product version"] = str(ds.attrs["product_version"])
            elif "processing_version" in ds.attrs:
                record["Product version"] = str(ds.attrs["processing_version"])

            if source == "noaa" and ("2020_01" in path.name or "2020_02" in path.name):
                record["Dataset ID"] = "oisst-avhrr-v02r01 (NCEI v2.1 archive)"
            if source == "copernicus":
                for cid in ("cmems_mod_glo_phy_my_0.083deg_P1D-m", "cmems_mod_glo_phy_my_0.083deg_P1M-m"):
                    if cid in path.name:
                        record["Dataset ID"] = cid
                        break
            if source == "nasa" and "spatial_resolution" in ds.attrs:
                record["Spatial resolution"] = str(ds.attrs["spatial_resolution"])
    except Exception as exc:
        record["Download status"] = f"ERROR_READING ({exc!r})"

    return record


def main() -> int:
    logger = setup_logger()
    CATALOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    val_map = load_validation_map()
    rows: list[dict] = []

    for source in ("argo", "copernicus", "noaa", "nasa"):
        src_dir = RAW_ROOT / source
        nc_files = sorted(src_dir.glob("*.nc")) if src_dir.exists() else []
        for nc_path in nc_files:
            rows.append(inspect_file_record(source, nc_path, val_map.get(str(nc_path), "UNVALIDATED")))

    # Add explicit pending entries for sources with 0 downloaded files
    if not any(r["Source"] == "COPERNICUS" for r in rows):
        cmems_meta_file = PROJECT_ROOT / "datasets" / "metadata" / "copernicus_metadata_estimate.json"
        cmems_notes = "Pending Copernicus Marine authentication & size confirmation"
        if cmems_meta_file.exists():
            meta = json.loads(cmems_meta_file.read_text(encoding="utf-8"))
            d_gb = meta.get("daily_estimate", {}).get("total_raw_float32_gb", "UNKNOWN")
            m_gb = meta.get("monthly_estimate", {}).get("total_raw_float32_gb", "UNKNOWN")
            cmems_notes = f"PENDING_CREDENTIALS_AND_SIZE_DECISION (P1D-m raw~{d_gb} GB; P1M-m raw~{m_gb} GB)"
        rows.append({
            "Source": "COPERNICUS",
            "Dataset/product name": "Global Ocean Physics Reanalysis (GLOBAL_MULTIYEAR_PHY_001_030)",
            "Dataset ID": "cmems_mod_glo_phy_my_0.083deg_P1D-m / cmems_mod_glo_phy_my_0.083deg_P1M-m",
            "Original filename": "NONE",
            "File path": str(RAW_ROOT / "copernicus"),
            "File size": "0 bytes",
            "Start date": "2020-01-01",
            "End date": "2024-12-31",
            "Variables": "thetao; so; uo; vo; zos",
            "Units": "thetao=degrees_C; so=1e-3; uo=m s-1; vo=m s-1; zos=m",
            "Spatial coverage": "lat: [-60.0, 30.0], lon: [20.0, 120.0]",
            "Spatial resolution": "0.083333 deg (~1/12 deg)",
            "Vertical coverage": "50 depth levels (0.49 m to 5727.9 m) for 3D vars; surface for zos",
            "Download status": cmems_notes,
            "Download timestamp": "N/A",
            "Source URL": "https://data.marine.copernicus.eu/product/GLOBAL_MULTIYEAR_PHY_001_030",
            "Product version": "202311",
        })

    if not any(r["Source"] == "NASA" for r in rows):
        rows.append({
            "Source": "NASA",
            "Dataset/product name": "Aqua MODIS Level-3 Global Mapped Chlorophyll (CHL)",
            "Dataset ID": "MODISA_L3m_CHL (C3380709133-OB_CLOUD)",
            "Original filename": "AQUA_MODIS.YYYYMMDD_YYYYMMDD.L3m.MO.CHL.chlor_a.4km.nc",
            "File path": str(RAW_ROOT / "nasa" / "README_NASA_DOWNLOAD.md"),
            "File size": "0 bytes (manual download pending)",
            "Start date": "2020-01-01",
            "End date": "2024-12-31",
            "Variables": "chlor_a",
            "Units": "chlor_a=mg m^-3",
            "Spatial coverage": "Global L3m SMI (target Indian Ocean subset: lat [-60, 30], lon [20, 120])",
            "Spatial resolution": "4 km (or 9 km optional)",
            "Vertical coverage": "Surface ocean color",
            "Download status": "MANUAL_DOWNLOAD_PENDING (guide prepared at README_NASA_DOWNLOAD.md)",
            "Download timestamp": "N/A",
            "Source URL": "https://oceandata.sci.gsfc.nasa.gov/",
            "Product version": "2022.0 (R2022.0)",
        })

    fieldnames = [
        "Source",
        "Dataset/product name",
        "Dataset ID",
        "Original filename",
        "File path",
        "File size",
        "Start date",
        "End date",
        "Variables",
        "Units",
        "Spatial coverage",
        "Spatial resolution",
        "Vertical coverage",
        "Download status",
        "Download timestamp",
        "Source URL",
        "Product version",
    ]
    with open(CATALOG_PATH, "w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)

    logger.info("Dataset catalog written to %s (%d entries)", CATALOG_PATH, len(rows))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
