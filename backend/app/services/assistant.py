"""Conversational Ocean AI Assistant with grounded RAG & backend tool execution (Phase 7)."""

from __future__ import annotations

import json
import re
from typing import Any

import numpy as np
import requests
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.logging_config import get_logger
from app.models.db_models import AnomalyRun, ForecastRun
from app.services.dataset_discovery import get_source_summaries
from app.services.ocean_reader import get_depth_profile, get_timeseries

logger = get_logger("oceanmind.assistant")

NAMED_REGIONS = {
    "arabian sea": {"name": "Arabian Sea", "lon_min": 50.0, "lon_max": 78.0, "lat_min": 5.0, "lat_max": 25.0},
    "bay of bengal": {"name": "Bay of Bengal", "lon_min": 78.0, "lon_max": 98.0, "lat_min": 5.0, "lat_max": 23.0},
    "equatorial indian ocean": {"name": "Equatorial Indian Ocean", "lon_min": 45.0, "lon_max": 100.0, "lat_min": -10.0, "lat_max": 10.0},
    "southern indian ocean": {"name": "Southern Indian Ocean", "lon_min": 30.0, "lon_max": 115.0, "lat_min": -55.0, "lat_max": -15.0},
    "indian ocean": {"name": "Entire Indian Ocean", "lon_min": 20.0, "lon_max": 120.0, "lat_min": -60.0, "lat_max": 30.0},
}


def _detect_region(question: str, bbox_override: dict[str, float] | None) -> dict[str, Any]:
    if bbox_override:
        return {"name": "Custom Selected Region", **bbox_override}
    q_low = question.lower()
    for key, reg in NAMED_REGIONS.items():
        if key in q_low:
            return dict(reg)
    return dict(NAMED_REGIONS["indian ocean"])


def _detect_period(question: str, start_override: str | None, end_override: str | None) -> tuple[str, str]:
    if start_override and end_override:
        return start_override, end_override
    years = re.findall(r"\b(202[0-4])\b", question)
    if len(years) >= 2:
        y0, y1 = min(years), max(years)
        return f"{y0}-01-01", f"{y1}-12-31"
    if len(years) == 1:
        return f"{years[0]}-01-01", f"{years[0]}-12-31"
    return "2024-01-01", "2024-12-31"


def _call_optional_llm(question: str, context_text: str) -> str | None:
    """Optionally synthesize explanation using configured LLM provider; returns None if unconfigured."""
    provider = (settings.llm_provider or "none").lower()
    prompt = (
        "You are OceanMind AI, a scientific oceanography assistant. "
        "Answer the user's question ONLY using the verified data and numbers in the Context below. "
        "Do not invent any numbers. Cite the data source, region, and period.\n\n"
        f"Context:\n{context_text}\n\nUser Question: {question}"
    )

    if provider == "openai" and settings.openai_api_key:
        try:
            r = requests.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {settings.openai_api_key}"},
                json={"model": settings.openai_model, "messages": [{"role": "user", "content": prompt}], "temperature": 0.2},
                timeout=30,
            )
            r.raise_for_status()
            return r.json()["choices"][0]["message"]["content"]
        except Exception as exc:
            logger.warning("OpenAI synthesis failed, falling back to grounded analytical mode: %r", exc)

    if provider == "gemini" and settings.gemini_api_key:
        try:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{settings.gemini_model}:generateContent?key={settings.gemini_api_key}"
            r = requests.post(url, json={"contents": [{"parts": [{"text": prompt}]}]}, timeout=30)
            r.raise_for_status()
            return r.json()["candidates"][0]["content"]["parts"][0]["text"]
        except Exception as exc:
            logger.warning("Gemini synthesis failed, falling back to grounded analytical mode: %r", exc)

    return None


def answer_ocean_question(
    db: Session,
    question: str,
    bbox_override: dict[str, float] | None = None,
    start_date: str | None = None,
    end_date: str | None = None,
    depth_m: float | None = None,
) -> dict[str, Any]:
    """Retrieve metadata/DB runs, execute backend NetCDF tools, and answer with full provenance."""
    q_low = question.lower()
    region = _detect_region(question, bbox_override)
    s_dt, e_dt = _detect_period(question, start_date, end_date)
    depth = depth_m if depth_m is not None else 5.0

    sources_meta = get_source_summaries(db)
    evidence: dict[str, Any] = {
        "region": region,
        "period": {"start_date": s_dt, "end_date": e_dt},
        "depth_m": depth,
        "tools_executed": [],
    }
    answer_parts: list[str] = []

    # 1. Anomaly questions
    if any(k in q_low for k in ("anomal", "unusual", "extreme", "outlier", "heatwave")):
        latest_anom = db.query(AnomalyRun).order_by(AnomalyRun.id.desc()).first()
        ts_anom = get_timeseries("noaa", "sst_anomaly", s_dt, e_dt, region["lon_min"], region["lon_max"], region["lat_min"], region["lat_max"])
        vals = [p["value"] for p in ts_anom["series"] if p["value"] is not None]
        evidence["tools_executed"].append("noaa.sst_anomaly.timeseries")
        if vals:
            mean_a = float(np.mean(vals))
            max_a = float(np.max(vals))
            min_a = float(np.min(vals))
            evidence["sst_anomaly_stats"] = {"mean_c": round(mean_a, 3), "max_c": round(max_a, 3), "min_c": round(min_a, 3), "days": len(vals)}
            answer_parts.append(
                f"In **{region['name']}** ({s_dt} to {e_dt}), **NOAA Daily OISST v2.1** (`anom`) shows a mean SST anomaly of "
                f"**{mean_a:+.3f} °C** (range **{min_a:+.3f} °C** to **{max_a:+.3f} °C** across {len(vals)} days)."
            )
        if latest_anom:
            evidence["latest_anomaly_run"] = {
                "run_id": latest_anom.id,
                "source": latest_anom.source,
                "parameter": latest_anom.parameter,
                "anomaly_count": latest_anom.anomaly_count,
                "total_samples": latest_anom.total_samples,
            }
            answer_parts.append(
                f"The latest Isolation Forest run (#{latest_anom.id}, source `{latest_anom.source}`, `{latest_anom.parameter}`) "
                f"flagged **{latest_anom.anomaly_count}** potential statistical anomalies out of **{latest_anom.total_samples}** observations. "
                "These represent statistical outliers requiring oceanographic interpretation rather than confirmed environmental events."
            )

    # 2. Forecast / trend questions
    if any(k in q_low for k in ("forecast", "predict", "trend", "future")):
        latest_fc = db.query(ForecastRun).order_by(ForecastRun.id.desc()).first()
        if latest_fc:
            fc_payload = json.loads(latest_fc.forecast_json)
            future = fc_payload.get("future_forecast", [])
            evidence["latest_forecast_run"] = {
                "run_id": latest_fc.id,
                "model_type": latest_fc.model_type,
                "parameter": latest_fc.parameter,
                "mae": latest_fc.mae,
                "rmse": latest_fc.rmse,
                "horizon_days": len(future),
            }
            if future:
                answer_parts.append(
                    f"Latest **{latest_fc.model_type.upper()}** forecast (Run #{latest_fc.id}, `{latest_fc.source}` `{latest_fc.parameter}`) "
                    f"achieved held-out test **MAE = {latest_fc.mae}**, **RMSE = {latest_fc.rmse}**. "
                    f"Projected trajectory over {len(future)} steps moves from **{future[0]['predicted']}** ({future[0]['date']}) "
                    f"to **{future[-1]['predicted']}** ({future[-1]['date']})."
                )
        else:
            answer_parts.append("No trained LSTM/GRU forecast model is stored yet. Run training in Predictive Monitoring first to obtain held-out MAE/RMSE and forecasts.")

    # 3. Salinity / depth profile questions
    if any(k in q_low for k in ("salin", "psal", "depth", "profile", "vertical")):
        prof = get_depth_profile("copernicus", "salinity", s_dt, e_dt, region["lon_min"], region["lon_max"], region["lat_min"], region["lat_max"])
        evidence["tools_executed"].append("copernicus.salinity.depth_profile")
        pts = [p for p in prof["profile"] if p["value"] is not None]
        if pts:
            nearest = min(pts, key=lambda p: abs(p["depth"] - depth))
            evidence["salinity_at_depth"] = nearest
            answer_parts.append(
                f"Using **Copernicus Marine** (`cmems_mod_glo_phy_my_0.083deg_P1M-m`, `so`) for **{region['name']}** ({s_dt} to {e_dt}), "
                f"mean salinity near **{nearest['depth']} m** depth is **{nearest['value']} psu** "
                f"(surface **{pts[0]['value']} psu** at {pts[0]['depth']} m; deep **{pts[-1]['value']} psu** at {pts[-1]['depth']} m)."
            )

    # 4. Temperature / SST default query (or if no specific branch matched)
    if any(k in q_low for k in ("sst", "temperature", "temp", "average", "variation", "warm")) or not answer_parts:
        ts_sst = get_timeseries("noaa", "sst", s_dt, e_dt, region["lon_min"], region["lon_max"], region["lat_min"], region["lat_max"])
        evidence["tools_executed"].append("noaa.sst.timeseries")
        vals = [p["value"] for p in ts_sst["series"] if p["value"] is not None]
        if vals:
            mean_v = float(np.mean(vals))
            min_v = float(np.min(vals))
            max_v = float(np.max(vals))
            evidence["sst_stats"] = {"mean_c": round(mean_v, 2), "min_c": round(min_v, 2), "max_c": round(max_v, 2), "days": len(vals)}
            evidence["series_preview"] = ts_sst["series"][:60]
            answer_parts.append(
                f"For **{region['name']}** (`lat {region['lat_min']}°..{region['lat_max']}°`, `lon {region['lon_min']}°..{region['lon_max']}°`) "
                f"over **{s_dt} to {e_dt}**, **NOAA Daily OISST v2.1** (`sst`) reports an average sea surface temperature of "
                f"**{mean_v:.2f} °C** (minimum **{min_v:.2f} °C**, maximum **{max_v:.2f} °C** across {len(vals)} daily observations)."
            )

    # Dataset provenance note
    ready_names = [f"{s['name']} ({s['file_count']} files)" for s in sources_meta if s["status"] == "READY"]
    grounded_answer = "\n\n".join(answer_parts) + f"\n\n*Available verified datasets: {', '.join(ready_names)}.*"

    llm_answer = _call_optional_llm(question, json.dumps(evidence, default=str))
    mode = f"llm:{settings.llm_provider}" if llm_answer else "grounded_rag_analytics"

    return {
        "question": question,
        "mode": mode,
        "answer": llm_answer or grounded_answer,
        "evidence": evidence,
    }
