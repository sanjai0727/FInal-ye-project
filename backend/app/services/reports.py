"""Analytical report generation service (PDF & Markdown) for Phase 7."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.db_models import AnomalyRun, ForecastRun, ReportRecord
from app.services.dataset_discovery import get_source_summaries
from app.services.ocean_reader import get_timeseries


def generate_report(
    db: Session,
    title: str,
    region_name: str,
    lon_min: float,
    lon_max: float,
    lat_min: float,
    lat_max: float,
    start_date: str,
    end_date: str,
    sources: list[str],
    fmt: str = "pdf",
    include_anomaly_run_id: int | None = None,
    include_forecast_run_id: int | None = None,
) -> dict[str, Any]:
    """Compute real ocean summaries and export a downloadable PDF or Markdown report."""
    reports_dir = settings.oceanmind_processed_root / "reports"
    reports_dir.mkdir(parents=True, exist_ok=True)

    summary_stats: dict[str, Any] = {}
    if "noaa" in sources:
        ts_sst = get_timeseries("noaa", "sst", start_date, end_date, lon_min, lon_max, lat_min, lat_max)
        vals = [p["value"] for p in ts_sst["series"] if p["value"] is not None]
        if vals:
            summary_stats["noaa_sst_c"] = {
                "mean": round(float(np.mean(vals)), 2),
                "min": round(float(np.min(vals)), 2),
                "max": round(float(np.max(vals)), 2),
                "days": len(vals),
            }
    if "copernicus" in sources:
        ts_sal = get_timeseries("copernicus", "salinity", start_date, end_date, lon_min, lon_max, lat_min, lat_max, depth_m=5.0)
        vals = [p["value"] for p in ts_sal["series"] if p["value"] is not None]
        if vals:
            summary_stats["copernicus_surface_salinity_psu"] = {
                "mean": round(float(np.mean(vals)), 3),
                "min": round(float(np.min(vals)), 3),
                "max": round(float(np.max(vals)), 3),
                "months": len(vals),
            }

    anom_run = (
        db.query(AnomalyRun).filter(AnomalyRun.id == include_anomaly_run_id).first()
        if include_anomaly_run_id
        else db.query(AnomalyRun).order_by(AnomalyRun.id.desc()).first()
    )
    fc_run = (
        db.query(ForecastRun).filter(ForecastRun.id == include_forecast_run_id).first()
        if include_forecast_run_id
        else db.query(ForecastRun).order_by(ForecastRun.id.desc()).first()
    )

    ts_tag = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    ext = "pdf" if fmt == "pdf" else "md"
    out_path = reports_dir / f"oceanmind_report_{ts_tag}.{ext}"

    lines = [
        f"# {title}",
        f"- **Region**: {region_name} (Lon: {lon_min}E to {lon_max}E, Lat: {lat_min} to {lat_max})",
        f"- **Period**: {start_date} to {end_date}",
        f"- **Data Sources**: {', '.join(sources)}",
        f"- **Generated (UTC)**: {ts_tag}",
        "",
        "## Ocean Parameter Summaries",
    ]
    if "noaa_sst_c" in summary_stats:
        s = summary_stats["noaa_sst_c"]
        lines.append(f"- **NOAA Daily OISST v2.1**: Mean = {s['mean']} degC, Min = {s['min']} degC, Max = {s['max']} degC ({s['days']} days)")
    if "copernicus_surface_salinity_psu" in summary_stats:
        s = summary_stats["copernicus_surface_salinity_psu"]
        lines.append(f"- **Copernicus Surface Salinity**: Mean = {s['mean']} psu, Min = {s['min']} psu, Max = {s['max']} psu ({s['months']} months)")

    lines.append("")
    lines.append("## Anomaly Detection Summary")
    if anom_run:
        lines.append(
            f"- Run #{anom_run.id} ({anom_run.source} / {anom_run.parameter}): {anom_run.anomaly_count} potential anomalies "
            f"flagged out of {anom_run.total_samples} samples (contamination={anom_run.contamination})."
        )
    else:
        lines.append("- No anomaly detection run recorded yet.")

    lines.append("")
    lines.append("## Predictive Monitoring Summary")
    if fc_run:
        lines.append(
            f"- Run #{fc_run.id} ({fc_run.model_type.upper()} on {fc_run.source} / {fc_run.parameter}): "
            f"Held-out Test MAE = {fc_run.mae}, RMSE = {fc_run.rmse} (horizon={fc_run.horizon_days} steps)."
        )
    else:
        lines.append("- No forecast run recorded yet.")

    lines.append("")
    lines.append("## Scientific Provenance Note")
    lines.append("All metrics are computed directly from validated raw NetCDF archives without synthetic interpolation of missing raw observations.")

    if fmt == "markdown":
        out_path.write_text("\n".join(lines), encoding="utf-8")
    else:
        doc = SimpleDocTemplate(str(out_path), pagesize=letter)
        styles = getSampleStyleSheet()
        story = []
        for ln in lines:
            if ln.startswith("# "):
                story.append(Paragraph(ln[2:], styles["Title"]))
            elif ln.startswith("## "):
                story.append(Spacer(1, 8))
                story.append(Paragraph(ln[3:], styles["Heading2"]))
            elif ln.strip():
                story.append(Paragraph(ln.replace("**", ""), styles["Normal"]))
            story.append(Spacer(1, 4))
        doc.build(story)

    rec = ReportRecord(
        title=title,
        region_name=region_name,
        start_date=start_date,
        end_date=end_date,
        sources=",".join(sources),
        format=fmt,
        file_path=str(out_path),
        summary_json=json.dumps(summary_stats),
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)

    return {
        "report_id": rec.id,
        "title": title,
        "format": fmt,
        "file_path": str(out_path),
        "download_url": f"/api/reports/{rec.id}/download",
        "summary": summary_stats,
        "markdown_preview": "\n".join(lines),
    }
