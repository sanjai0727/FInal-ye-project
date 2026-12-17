"""Pydantic request and response schemas for OceanMind AI API."""

from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


class BoundingBox(BaseModel):
    lon_min: float = Field(20.0, ge=20.0, le=120.0)
    lon_max: float = Field(120.0, ge=20.0, le=120.0)
    lat_min: float = Field(-60.0, ge=-60.0, le=30.0)
    lat_max: float = Field(30.0, ge=-60.0, le=30.0)


class IntegrationRequest(BaseModel):
    sources: list[Literal["argo", "copernicus", "noaa", "nasa"]] = Field(
        default=["argo", "copernicus", "noaa"]
    )
    parameter: Literal["temperature", "salinity", "sst", "sst_anomaly", "ssh", "currents"] = "temperature"
    start_date: str = "2023-01-01"
    end_date: str = "2023-03-31"
    bbox: BoundingBox = Field(default_factory=BoundingBox)
    depth_m: float = Field(5.0, ge=0.0, le=6000.0)
    qc_filter: bool = True
    save_output: bool = True


class AnomalyDetectRequest(BaseModel):
    source: Literal["noaa", "copernicus", "argo"] = "noaa"
    parameter: Literal["sst", "sst_anomaly", "temperature", "salinity", "currents", "ssh"] = "sst_anomaly"
    start_date: str = "2023-01-01"
    end_date: str = "2023-12-31"
    bbox: BoundingBox = Field(default_factory=lambda: BoundingBox(lon_min=50.0, lon_max=80.0, lat_min=0.0, lat_max=25.0))
    depth_m: float = Field(0.5, ge=0.0, le=6000.0)
    contamination: float = Field(0.03, gt=0.001, le=0.2)
    qc_filter: bool = True


class ForecastTrainRequest(BaseModel):
    source: Literal["noaa", "copernicus"] = "noaa"
    parameter: Literal["sst", "sst_anomaly", "temperature", "salinity", "ssh"] = "sst"
    model_type: Literal["lstm", "gru"] = "gru"
    bbox: BoundingBox = Field(default_factory=lambda: BoundingBox(lon_min=55.0, lon_max=75.0, lat_min=8.0, lat_max=22.0))
    start_date: str = "2020-01-01"
    end_date: str = "2024-12-31"
    lookback_days: int = Field(30, ge=7, le=90)
    horizon_days: int = Field(14, ge=1, le=60)
    epochs: int = Field(15, ge=3, le=60)


class ForecastPredictRequest(BaseModel):
    run_id: int | None = None
    horizon_days: int = Field(14, ge=1, le=60)


class AssistantChatRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=1500)
    bbox: BoundingBox | None = None
    start_date: str | None = None
    end_date: str | None = None
    depth_m: float | None = None


class ReportGenerateRequest(BaseModel):
    title: str = "Indian Ocean Multimodal Analysis Report"
    region_name: str = "Arabian Sea"
    bbox: BoundingBox = Field(default_factory=lambda: BoundingBox(lon_min=50.0, lon_max=78.0, lat_min=5.0, lat_max=25.0))
    start_date: str = "2023-01-01"
    end_date: str = "2023-12-31"
    sources: list[str] = Field(default=["noaa", "copernicus", "argo"])
    format: Literal["pdf", "markdown"] = "pdf"
    include_anomaly_run_id: int | None = None
    include_forecast_run_id: int | None = None


class ApiMessage(BaseModel):
    status: str
    data: Any
