"""Dataset discovery and metadata synchronization service."""

from __future__ import annotations

import csv
import json
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.logging_config import get_logger
from app.models.db_models import AnomalyRun, DatasetRecord, ForecastRun

logger = get_logger("oceanmind.discovery")


def _parse_size_bytes(raw_size: str) -> int:
    try:
        token = str(raw_size).strip().split()[0]
        return int(token)
    except Exception:
        return 0


def sync_datasets_to_db(db: Session) -> int:
    """Sync dataset_catalog.csv and validation_report.csv into the SQL datasets table."""
    catalog_path = settings.oceanmind_metadata_root / "dataset_catalog.csv"
    val_path = settings.oceanmind_metadata_root / "validation_report.csv"

    val_map: dict[str, str] = {}
    if val_path.exists():
        with open(val_path, "r", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                val_map[row["file_path"]] = row["validation_status"]

    if not catalog_path.exists():
        logger.warning("Catalog file not found at %s", catalog_path)
        return 0

    existing_paths = {row[0] for row in db.query(DatasetRecord.file_path).all()}
    inserted = 0
    with open(catalog_path, "r", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            fpath = row.get("File path", "")
            if not fpath or fpath in existing_paths or row.get("Original filename") == "NONE":
                continue
            src = row.get("Source", "").lower()
            ds_id = row.get("Dataset ID", "UNKNOWN")
            # Guard against legacy catalog precedence bug for ARGO 2020-02
            if src == "argo" and "oisst" in ds_id.lower():
                ds_id = "ArgoFloats"
            rec = DatasetRecord(
                source=src,
                dataset_id=ds_id,
                product_name=row.get("Dataset/product name", ""),
                filename=row.get("Original filename", ""),
                file_path=fpath,
                file_size_bytes=_parse_size_bytes(row.get("File size", "0")),
                start_date=row.get("Start date", ""),
                end_date=row.get("End date", ""),
                variables=row.get("Variables", ""),
                units=row.get("Units", ""),
                spatial_coverage=row.get("Spatial coverage", ""),
                spatial_resolution=row.get("Spatial resolution", ""),
                vertical_coverage=row.get("Vertical coverage", ""),
                validation_status=val_map.get(fpath, "UNKNOWN"),
                source_url=row.get("Source URL", ""),
                product_version=row.get("Product version", ""),
            )
            db.add(rec)
            existing_paths.add(fpath)
            inserted += 1

    if inserted:
        db.commit()
        logger.info("Synced %d dataset file records into database.", inserted)
    return inserted


def get_source_summaries(db: Session) -> list[dict[str, Any]]:
    """Aggregate real file counts, storage, dates, and variables per data source."""
    sync_datasets_to_db(db)
    records = db.query(DatasetRecord).all()

    by_source: dict[str, list[DatasetRecord]] = {}
    for rec in records:
        if Path(rec.file_path).suffix.lower() != ".nc":
            continue
        by_source.setdefault(rec.source, []).append(rec)

    summaries: list[dict[str, Any]] = []
    source_meta = {
        "argo": ("Argo GDAC Profiles", "In-situ vertical float profiles"),
        "copernicus": ("Copernicus Marine GLOBAL_MULTIYEAR_PHY_001_030", "Monthly 3D/2D ocean physics reanalysis"),
        "noaa": ("NOAA Daily OISST v2.1", "Daily 0.25-deg SST & anomaly grid"),
        "nasa": ("NASA Aqua MODIS L3m CHL", "Monthly satellite ocean-color chlorophyll-a"),
    }

    for src in ("argo", "copernicus", "noaa", "nasa"):
        recs = by_source.get(src, [])
        title, desc = source_meta[src]
        total_bytes = sum(r.file_size_bytes or 0 for r in recs)
        start_dates = sorted(r.start_date for r in recs if r.start_date and r.start_date != "UNKNOWN")
        end_dates = sorted(r.end_date for r in recs if r.end_date and r.end_date != "UNKNOWN")
        passed = sum(1 for r in recs if r.validation_status == "PASS")
        vars_set: set[str] = set()
        for r in recs[:1]:
            for v in (r.variables or "").split(";"):
                if v.strip():
                    vars_set.add(v.strip())

        summaries.append({
            "id": src,
            "name": title,
            "description": desc,
            "status": "READY" if recs else ("PENDING_MANUAL_DOWNLOAD" if src == "nasa" else "NOT_DOWNLOADED"),
            "file_count": len(recs),
            "validated_pass_count": passed,
            "total_size_bytes": total_bytes,
            "total_size_gb": round(total_bytes / (1024 ** 3), 2),
            "start_date": start_dates[0] if start_dates else None,
            "end_date": end_dates[-1] if end_dates else None,
            "variables": sorted(vars_set),
            "spatial_resolution": recs[0].spatial_resolution if recs else ("4 km (planned)" if src == "nasa" else "N/A"),
            "vertical_coverage": recs[0].vertical_coverage if recs else "N/A",
            "product_version": recs[0].product_version if recs else "2022.0",
        })
    return summaries


def get_dashboard_summary(db: Session, quick_ocean_stats: dict[str, Any] | None = None) -> dict[str, Any]:
    """Build real dashboard overview metrics from DB records, validation report, and latest analytics."""
    sources = get_source_summaries(db)
    ready_sources = [s for s in sources if s["status"] == "READY"]
    total_files = sum(s["file_count"] for s in sources)
    total_gb = round(sum(s["total_size_bytes"] for s in sources) / (1024 ** 3), 2)
    latest_dates = [s["end_date"] for s in ready_sources if s["end_date"]]

    latest_anomaly = db.query(AnomalyRun).order_by(AnomalyRun.id.desc()).first()
    latest_forecast = db.query(ForecastRun).order_by(ForecastRun.id.desc()).first()

    return {
        "project_name": settings.app_name,
        "region": {
            "name": "Indian Ocean",
            "lon_min": settings.lon_min,
            "lon_max": settings.lon_max,
            "lat_min": settings.lat_min,
            "lat_max": settings.lat_max,
        },
        "total_datasets": total_files,
        "active_sources": len(ready_sources),
        "configured_sources": len(sources),
        "total_storage_gb": total_gb,
        "latest_observation_date": max(latest_dates) if latest_dates else None,
        "sources": sources,
        "ocean_overview": quick_ocean_stats or {},
        "latest_anomaly_summary": (
            {
                "run_id": latest_anomaly.id,
                "source": latest_anomaly.source,
                "parameter": latest_anomaly.parameter,
                "anomaly_count": latest_anomaly.anomaly_count,
                "total_samples": latest_anomaly.total_samples,
                "created_at": latest_anomaly.created_at.isoformat() if latest_anomaly.created_at else None,
            }
            if latest_anomaly
            else None
        ),
        "latest_forecast_summary": (
            {
                "run_id": latest_forecast.id,
                "source": latest_forecast.source,
                "parameter": latest_forecast.parameter,
                "model_type": latest_forecast.model_type,
                "mae": latest_forecast.mae,
                "rmse": latest_forecast.rmse,
                "horizon_days": latest_forecast.horizon_days,
                "created_at": latest_forecast.created_at.isoformat() if latest_forecast.created_at else None,
            }
            if latest_forecast
            else None
        ),
    }
