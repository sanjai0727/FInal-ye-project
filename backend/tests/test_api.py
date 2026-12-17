"""Real-data integration tests for OceanMind AI backend API."""

from __future__ import annotations

import sys
from pathlib import Path

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.main import app  # noqa: E402

client = TestClient(app)


def test_health():
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"


def test_dashboard_and_datasets():
    r = client.get("/api/dashboard/summary")
    assert r.status_code == 200
    data = r.json()
    assert data["total_datasets"] >= 145
    assert data["active_sources"] >= 3

    r2 = client.get("/api/datasets")
    assert r2.status_code == 200
    assert len(r2.json()["sources"]) == 4

    r3 = client.get("/api/datasets/noaa/metadata")
    assert r3.status_code == 200
    assert r3.json()["file_count"] == 60


def test_ocean_explorer_endpoints():
    # Spatial map (NOAA SST)
    r = client.get("/api/ocean/map", params={"source": "noaa", "parameter": "sst", "start_date": "2024-01-01", "end_date": "2024-01-31"})
    assert r.status_code == 200
    assert r.json()["kind"] == "grid"
    assert r.json()["stats"]["count"] > 0

    # Time series (NOAA SST Arabian Sea)
    r2 = client.get("/api/ocean/timeseries", params={"source": "noaa", "parameter": "sst", "start_date": "2024-01-01", "end_date": "2024-03-31", "lon_min": 50, "lon_max": 75, "lat_min": 5, "lat_max": 25})
    assert r2.status_code == 200
    assert len(r2.json()["series"]) >= 85

    # Depth profile (Copernicus temperature)
    r3 = client.get("/api/ocean/profile", params={"source": "copernicus", "parameter": "temperature", "start_date": "2024-01-01", "end_date": "2024-03-31"})
    assert r3.status_code == 200
    assert len(r3.json()["profile"]) == 50


def test_integration_anomaly_forecast_assistant_report():
    # Integration
    r_int = client.post("/api/integration/process", json={
        "sources": ["noaa", "copernicus", "argo"],
        "parameter": "temperature",
        "start_date": "2024-01-01",
        "end_date": "2024-01-31",
        "bbox": {"lon_min": 55, "lon_max": 75, "lat_min": 8, "lat_max": 22},
        "depth_m": 5.0,
        "qc_filter": True,
        "save_output": True,
    })
    assert r_int.status_code == 200
    assert r_int.json()["total_records"] > 0

    # Anomaly detection (Isolation Forest)
    r_anom = client.post("/api/anomaly/detect", json={
        "source": "noaa",
        "parameter": "sst_anomaly",
        "start_date": "2024-01-01",
        "end_date": "2024-06-30",
        "bbox": {"lon_min": 55, "lon_max": 75, "lat_min": 8, "lat_max": 22},
        "contamination": 0.05,
    })
    assert r_anom.status_code == 200
    assert r_anom.json()["anomaly_count"] > 0

    # Forecast train + predict (GRU on NOAA SST)
    r_fc = client.post("/api/forecast/train", json={
        "source": "noaa",
        "parameter": "sst",
        "model_type": "gru",
        "bbox": {"lon_min": 55, "lon_max": 75, "lat_min": 8, "lat_max": 22},
        "start_date": "2023-01-01",
        "end_date": "2024-12-31",
        "lookback_days": 20,
        "horizon_days": 7,
        "epochs": 6,
    })
    assert r_fc.status_code == 200
    assert r_fc.json()["metrics"]["mae"] >= 0
    run_id = r_fc.json()["run_id"]

    r_pred = client.post("/api/forecast/predict", json={"run_id": run_id, "horizon_days": 7})
    assert r_pred.status_code == 200
    assert len(r_pred.json()["future_forecast"]) == 7

    # Assistant
    r_chat = client.post("/api/assistant/chat", json={"question": "What is the average sea surface temperature in the Arabian Sea in 2024?"})
    assert r_chat.status_code == 200
    assert "NOAA" in r_chat.json()["answer"]

    # Report
    r_rep = client.post("/api/reports/generate", json={
        "title": "Test Arabian Sea Report",
        "region_name": "Arabian Sea",
        "bbox": {"lon_min": 55, "lon_max": 75, "lat_min": 8, "lat_max": 22},
        "start_date": "2024-01-01",
        "end_date": "2024-03-31",
        "sources": ["noaa", "copernicus"],
        "format": "pdf",
    })
    assert r_rep.status_code == 200
    assert Path(r_rep.json()["file_path"]).exists()
