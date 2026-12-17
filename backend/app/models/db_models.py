"""SQLAlchemy ORM models for OceanMind AI."""

from __future__ import annotations

from datetime import datetime, timezone
from sqlalchemy import Column, DateTime, Float, Integer, String, Text
from app.core.database import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class DatasetRecord(Base):
    """Metadata index for discovered oceanographic datasets and files."""

    __tablename__ = "datasets"

    id = Column(Integer, primary_key=True, index=True)
    source = Column(String(32), index=True, nullable=False)
    dataset_id = Column(String(128), index=True, nullable=False)
    product_name = Column(String(256), nullable=False)
    filename = Column(String(256), nullable=False)
    file_path = Column(String(512), unique=True, nullable=False)
    file_size_bytes = Column(Integer, default=0)
    start_date = Column(String(64), default="")
    end_date = Column(String(64), default="")
    variables = Column(Text, default="")
    units = Column(Text, default="")
    spatial_coverage = Column(String(256), default="")
    spatial_resolution = Column(String(128), default="")
    vertical_coverage = Column(String(128), default="")
    validation_status = Column(String(32), default="UNKNOWN")
    source_url = Column(String(512), default="")
    product_version = Column(String(128), default="")
    created_at = Column(DateTime(timezone=True), default=_utcnow)


class IntegrationJob(Base):
    """Tracks multimodal data integration runs and output NetCDF/Parquet artifacts."""

    __tablename__ = "integration_jobs"

    id = Column(Integer, primary_key=True, index=True)
    sources = Column(String(128), nullable=False)
    parameter = Column(String(64), nullable=False)
    start_date = Column(String(32), nullable=False)
    end_date = Column(String(32), nullable=False)
    bbox_json = Column(Text, nullable=False)
    depth_m = Column(Float, nullable=True)
    qc_filtered = Column(Integer, default=1)
    record_count = Column(Integer, default=0)
    output_path = Column(String(512), default="")
    summary_json = Column(Text, default="{}")
    status = Column(String(32), default="COMPLETED")
    created_at = Column(DateTime(timezone=True), default=_utcnow)


class AnomalyRun(Base):
    """Stores Isolation Forest anomaly detection runs, metrics, and detected anomalies."""

    __tablename__ = "anomaly_runs"

    id = Column(Integer, primary_key=True, index=True)
    source = Column(String(32), nullable=False)
    parameter = Column(String(64), nullable=False)
    start_date = Column(String(32), nullable=False)
    end_date = Column(String(32), nullable=False)
    bbox_json = Column(Text, nullable=False)
    contamination = Column(Float, nullable=False)
    total_samples = Column(Integer, default=0)
    anomaly_count = Column(Integer, default=0)
    model_metadata_json = Column(Text, default="{}")
    anomalies_json = Column(Text, default="[]")
    created_at = Column(DateTime(timezone=True), default=_utcnow)


class ForecastRun(Base):
    """Stores trained LSTM/GRU model metadata, evaluation metrics, and forecast series."""

    __tablename__ = "forecast_runs"

    id = Column(Integer, primary_key=True, index=True)
    source = Column(String(32), nullable=False)
    parameter = Column(String(64), nullable=False)
    model_type = Column(String(32), nullable=False)
    bbox_json = Column(Text, nullable=False)
    lookback_days = Column(Integer, default=30)
    horizon_days = Column(Integer, default=14)
    mae = Column(Float, nullable=True)
    rmse = Column(Float, nullable=True)
    train_samples = Column(Integer, default=0)
    val_samples = Column(Integer, default=0)
    test_samples = Column(Integer, default=0)
    model_path = Column(String(512), default="")
    config_json = Column(Text, default="{}")
    forecast_json = Column(Text, default="[]")
    created_at = Column(DateTime(timezone=True), default=_utcnow)


class ReportRecord(Base):
    """Stores generated downloadable analytical reports."""

    __tablename__ = "reports"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(256), nullable=False)
    region_name = Column(String(128), nullable=False)
    start_date = Column(String(32), nullable=False)
    end_date = Column(String(32), nullable=False)
    sources = Column(String(128), nullable=False)
    format = Column(String(16), nullable=False)
    file_path = Column(String(512), nullable=False)
    summary_json = Column(Text, default="{}")
    created_at = Column(DateTime(timezone=True), default=_utcnow)
