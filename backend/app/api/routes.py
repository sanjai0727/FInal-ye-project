"""FastAPI route definitions for OceanMind AI."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.models.db_models import AnomalyRun, DatasetRecord, ForecastRun, IntegrationJob, ReportRecord
from app.schemas.api_schemas import (
    AnomalyDetectRequest,
    AssistantChatRequest,
    ForecastPredictRequest,
    ForecastTrainRequest,
    IntegrationRequest,
    ReportGenerateRequest,
)
from app.services.anomaly import run_isolation_forest
from app.services.assistant import answer_ocean_question
from app.services.dataset_discovery import get_dashboard_summary, get_source_summaries
from app.services.forecasting import predict_with_saved_model, train_and_evaluate_forecast
from app.services.global_currents import (
    DEFAULT_STRIDE as CURRENTS_DEFAULT_STRIDE,
    get_currents_metadata,
    get_global_current_point,
    get_global_currents_grid,
)
from app.services.integration import run_integration
from app.services.ocean_reader import (
    compute_quick_ocean_overview,
    get_available_dates,
    get_depth_profile,
    get_point_values,
    get_region_summary,
    get_spatial_map,
    get_timeseries,
)
from app.services.reports import generate_report

router = APIRouter(prefix="/api", tags=["OceanMind AI"])

_MAP_CACHE: dict[tuple, dict] = {}
_MAP_CACHE_MAX = 48


@router.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok", "app": settings.app_name, "version": settings.app_version}


@router.get("/dashboard/summary")
def dashboard_summary(db: Session = Depends(get_db)) -> dict:
    overview = compute_quick_ocean_overview()
    return get_dashboard_summary(db, quick_ocean_stats=overview)


@router.get("/datasets")
def list_datasets(db: Session = Depends(get_db)) -> dict:
    sources = get_source_summaries(db)
    files = db.query(DatasetRecord).order_by(DatasetRecord.source, DatasetRecord.filename).limit(200).all()
    return {
        "sources": sources,
        "files": [
            {
                "id": f.id,
                "source": f.source,
                "dataset_id": f.dataset_id,
                "filename": f.filename,
                "file_size_bytes": f.file_size_bytes,
                "start_date": f.start_date,
                "end_date": f.end_date,
                "validation_status": f.validation_status,
            }
            for f in files
        ],
    }


@router.get("/datasets/{dataset_id}/metadata")
def dataset_metadata(dataset_id: str, db: Session = Depends(get_db)) -> dict:
    sources = {s["id"]: s for s in get_source_summaries(db)}
    if dataset_id.lower() in sources:
        src_id = dataset_id.lower()
        files = db.query(DatasetRecord).filter(DatasetRecord.source == src_id).all()
        return {
            "source": sources[src_id],
            "file_count": len(files),
            "sample_files": [
                {
                    "filename": f.filename,
                    "start_date": f.start_date,
                    "end_date": f.end_date,
                    "variables": f.variables,
                    "units": f.units,
                    "spatial_coverage": f.spatial_coverage,
                    "vertical_coverage": f.vertical_coverage,
                    "validation_status": f.validation_status,
                }
                for f in files[:15]
            ],
        }
    if dataset_id.isdigit():
        rec = db.query(DatasetRecord).filter(DatasetRecord.id == int(dataset_id)).first()
        if rec:
            return {
                "id": rec.id,
                "source": rec.source,
                "dataset_id": rec.dataset_id,
                "filename": rec.filename,
                "file_path": rec.file_path,
                "file_size_bytes": rec.file_size_bytes,
                "start_date": rec.start_date,
                "end_date": rec.end_date,
                "variables": rec.variables,
                "units": rec.units,
                "spatial_coverage": rec.spatial_coverage,
                "spatial_resolution": rec.spatial_resolution,
                "vertical_coverage": rec.vertical_coverage,
                "validation_status": rec.validation_status,
                "source_url": rec.source_url,
                "product_version": rec.product_version,
            }
    raise HTTPException(status_code=404, detail=f"Dataset '{dataset_id}' not found.")


@router.get("/ocean/map")
def ocean_map(
    source: str = Query("noaa"),
    parameter: str = Query("sst"),
    start_date: str = Query("2024-01-01"),
    end_date: str = Query("2024-01-31"),
    lon_min: float = Query(20.0, ge=20.0, le=120.0),
    lon_max: float = Query(120.0, ge=20.0, le=120.0),
    lat_min: float = Query(-60.0, ge=-60.0, le=30.0),
    lat_max: float = Query(30.0, ge=-60.0, le=30.0),
    depth_m: float = Query(0.5, ge=0.0, le=6000.0),
    qc_filter: bool = Query(True),
) -> dict:
    key = (source, parameter, start_date, end_date, lon_min, lon_max, lat_min, lat_max, depth_m, qc_filter)
    if key in _MAP_CACHE:
        return _MAP_CACHE[key]
    try:
        result = get_spatial_map(source, parameter, start_date, end_date, lon_min, lon_max, lat_min, lat_max, depth_m, qc_filter)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if len(_MAP_CACHE) >= _MAP_CACHE_MAX:
        _MAP_CACHE.pop(next(iter(_MAP_CACHE)))
    _MAP_CACHE[key] = result
    return result


@router.get("/ocean/dates")
def ocean_dates(
    source: str = Query("noaa"),
    parameter: str = Query("sst"),
) -> dict:
    """Actual time steps available in the archive for a source/parameter."""
    try:
        return get_available_dates(source, parameter)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/ocean/point")
def ocean_point(
    lat: float = Query(..., ge=-60.0, le=30.0),
    lon: float = Query(..., ge=20.0, le=120.0),
    date: str = Query(...),
    source: str = Query("noaa"),
    depth_m: float = Query(0.5, ge=0.0, le=6000.0),
) -> dict:
    """Measurements at one coordinate from the nearest grid cell / time step."""
    try:
        return get_point_values(lat, lon, date, source, depth_m)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/ocean/region-summary")
def ocean_region_summary(
    date: str = Query(...),
    lon_min: float = Query(..., ge=20.0, le=120.0),
    lon_max: float = Query(..., ge=20.0, le=120.0),
    lat_min: float = Query(..., ge=-60.0, le=30.0),
    lat_max: float = Query(..., ge=-60.0, le=30.0),
) -> dict:
    """Per-parameter statistics for a bounding box, computed from the real archives."""
    if lon_min >= lon_max or lat_min >= lat_max:
        raise HTTPException(status_code=400, detail="Bounding box must have min < max.")
    return get_region_summary(date, lon_min, lon_max, lat_min, lat_max)


@router.get("/currents/metadata")
def global_currents_metadata() -> dict:
    """Metadata, temporal coverage, and timeline steps for Copernicus global hourly surface currents."""
    try:
        return get_currents_metadata()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/currents/grid")
def global_currents_grid(
    time: str | None = Query(None, description="ISO UTC timestamp (YYYY-MM-DDTHH:00:00Z)"),
    stride: int = Query(CURRENTS_DEFAULT_STRIDE, ge=2, le=12),
    refresh: bool = Query(False, description="Bypass local cache and re-fetch from Copernicus Marine"),
) -> dict:
    """Global surface current velocity grid (uo, vo in m/s) cached from GLOBAL_ANALYSISFORECAST_PHY_001_024."""
    try:
        return get_global_currents_grid(timestamp=time, stride=stride, force_refresh=refresh)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Global currents fetch failed: {exc}") from exc


@router.get("/currents/point")
def global_currents_point(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lon: float = Query(..., ge=-180.0, le=180.0),
    time: str | None = Query(None, description="ISO UTC timestamp (YYYY-MM-DDTHH:00:00Z)"),
    stride: int = Query(CURRENTS_DEFAULT_STRIDE, ge=2, le=12),
) -> dict:
    """Surface current uo, vo, speed, and flow-toward compass direction at a global ocean coordinate."""
    try:
        return get_global_current_point(lat=lat, lon=lon, timestamp=time, stride=stride)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Global current point query failed: {exc}") from exc


@router.get("/ocean/timeseries")
def ocean_timeseries(
    source: str = Query("noaa"),
    parameter: str = Query("sst"),
    start_date: str = Query("2023-01-01"),
    end_date: str = Query("2024-12-31"),
    lon_min: float = Query(50.0, ge=20.0, le=120.0),
    lon_max: float = Query(78.0, ge=20.0, le=120.0),
    lat_min: float = Query(5.0, ge=-60.0, le=30.0),
    lat_max: float = Query(25.0, ge=-60.0, le=30.0),
    depth_m: float = Query(0.5, ge=0.0, le=6000.0),
    qc_filter: bool = Query(True),
) -> dict:
    try:
        return get_timeseries(source, parameter, start_date, end_date, lon_min, lon_max, lat_min, lat_max, depth_m, qc_filter)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/ocean/profile")
def ocean_profile(
    source: str = Query("copernicus"),
    parameter: str = Query("temperature"),
    start_date: str = Query("2024-01-01"),
    end_date: str = Query("2024-03-31"),
    lon_min: float = Query(55.0, ge=20.0, le=120.0),
    lon_max: float = Query(75.0, ge=20.0, le=120.0),
    lat_min: float = Query(5.0, ge=-60.0, le=30.0),
    lat_max: float = Query(20.0, ge=-60.0, le=30.0),
    qc_filter: bool = Query(True),
) -> dict:
    try:
        return get_depth_profile(source, parameter, start_date, end_date, lon_min, lon_max, lat_min, lat_max, qc_filter)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/integration/process")
def integration_process(req: IntegrationRequest, db: Session = Depends(get_db)) -> dict:
    try:
        return run_integration(
            db=db,
            sources=req.sources,
            parameter=req.parameter,
            start_date=req.start_date,
            end_date=req.end_date,
            lon_min=req.bbox.lon_min,
            lon_max=req.bbox.lon_max,
            lat_min=req.bbox.lat_min,
            lat_max=req.bbox.lat_max,
            depth_m=req.depth_m,
            qc_filter=req.qc_filter,
            save_output=req.save_output,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/integration/jobs")
def integration_jobs(db: Session = Depends(get_db)) -> list[dict]:
    jobs = db.query(IntegrationJob).order_by(IntegrationJob.id.desc()).limit(20).all()
    return [
        {
            "id": j.id,
            "sources": j.sources,
            "parameter": j.parameter,
            "start_date": j.start_date,
            "end_date": j.end_date,
            "record_count": j.record_count,
            "output_path": j.output_path,
            "summary": json.loads(j.summary_json),
            "created_at": j.created_at.isoformat() if j.created_at else None,
        }
        for j in jobs
    ]


@router.post("/anomaly/detect")
def anomaly_detect(req: AnomalyDetectRequest, db: Session = Depends(get_db)) -> dict:
    try:
        return run_isolation_forest(
            db=db,
            source=req.source,
            parameter=req.parameter,
            start_date=req.start_date,
            end_date=req.end_date,
            lon_min=req.bbox.lon_min,
            lon_max=req.bbox.lon_max,
            lat_min=req.bbox.lat_min,
            lat_max=req.bbox.lat_max,
            depth_m=req.depth_m,
            contamination=req.contamination,
            qc_filter=req.qc_filter,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/anomaly/results")
def anomaly_results(db: Session = Depends(get_db)) -> list[dict]:
    runs = db.query(AnomalyRun).order_by(AnomalyRun.id.desc()).limit(20).all()
    return [
        {
            "run_id": r.id,
            "source": r.source,
            "parameter": r.parameter,
            "start_date": r.start_date,
            "end_date": r.end_date,
            "bbox": json.loads(r.bbox_json),
            "contamination": r.contamination,
            "total_samples": r.total_samples,
            "anomaly_count": r.anomaly_count,
            "model_metadata": json.loads(r.model_metadata_json),
            "anomalies": json.loads(r.anomalies_json),
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in runs
    ]


@router.post("/forecast/train")
def forecast_train(req: ForecastTrainRequest, db: Session = Depends(get_db)) -> dict:
    try:
        return train_and_evaluate_forecast(
            db=db,
            source=req.source,
            parameter=req.parameter,
            model_type=req.model_type,
            lon_min=req.bbox.lon_min,
            lon_max=req.bbox.lon_max,
            lat_min=req.bbox.lat_min,
            lat_max=req.bbox.lat_max,
            start_date=req.start_date,
            end_date=req.end_date,
            lookback_days=req.lookback_days,
            horizon_days=req.horizon_days,
            epochs=req.epochs,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/forecast/predict")
def forecast_predict(req: ForecastPredictRequest, db: Session = Depends(get_db)) -> dict:
    try:
        return predict_with_saved_model(db=db, run_id=req.run_id, horizon_days=req.horizon_days)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/forecast/results")
def forecast_results(db: Session = Depends(get_db)) -> list[dict]:
    runs = db.query(ForecastRun).order_by(ForecastRun.id.desc()).limit(20).all()
    out = []
    for r in runs:
        payload = json.loads(r.forecast_json)
        out.append({
            "run_id": r.id,
            "source": r.source,
            "parameter": r.parameter,
            "model_type": r.model_type,
            "bbox": json.loads(r.bbox_json),
            "lookback_days": r.lookback_days,
            "horizon_days": r.horizon_days,
            "metrics": {"mae": r.mae, "rmse": r.rmse},
            "splits": {"train": r.train_samples, "val": r.val_samples, "test": r.test_samples},
            "test_comparison": payload.get("test_comparison", []),
            "future_forecast": payload.get("future_forecast", []),
            "created_at": r.created_at.isoformat() if r.created_at else None,
        })
    return out


@router.post("/assistant/chat")
def assistant_chat(req: AssistantChatRequest, db: Session = Depends(get_db)) -> dict:
    try:
        bbox_dict = req.bbox.model_dump() if req.bbox else None
        return answer_ocean_question(
            db=db,
            question=req.question,
            bbox_override=bbox_dict,
            start_date=req.start_date,
            end_date=req.end_date,
            depth_m=req.depth_m,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/reports/generate")
def reports_generate(req: ReportGenerateRequest, db: Session = Depends(get_db)) -> dict:
    try:
        return generate_report(
            db=db,
            title=req.title,
            region_name=req.region_name,
            lon_min=req.bbox.lon_min,
            lon_max=req.bbox.lon_max,
            lat_min=req.bbox.lat_min,
            lat_max=req.bbox.lat_max,
            start_date=req.start_date,
            end_date=req.end_date,
            sources=req.sources,
            fmt=req.format,
            include_anomaly_run_id=req.include_anomaly_run_id,
            include_forecast_run_id=req.include_forecast_run_id,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/reports")
def list_reports(db: Session = Depends(get_db)) -> list[dict]:
    recs = db.query(ReportRecord).order_by(ReportRecord.id.desc()).limit(20).all()
    return [
        {
            "report_id": r.id,
            "title": r.title,
            "region_name": r.region_name,
            "start_date": r.start_date,
            "end_date": r.end_date,
            "sources": r.sources,
            "format": r.format,
            "download_url": f"/api/reports/{r.id}/download",
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in recs
    ]


@router.get("/reports/{report_id}/download")
def download_report(report_id: int, db: Session = Depends(get_db)):
    rec = db.query(ReportRecord).filter(ReportRecord.id == report_id).first()
    if not rec or not Path(rec.file_path).exists():
        raise HTTPException(status_code=404, detail="Report file not found.")
    media = "application/pdf" if rec.format == "pdf" else "text/markdown"
    return FileResponse(rec.file_path, media_type=media, filename=Path(rec.file_path).name)
