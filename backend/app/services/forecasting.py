"""PyTorch LSTM/GRU oceanographic time-series forecasting service (Phase 6)."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.logging_config import get_logger
from app.models.db_models import ForecastRun
from app.services.ocean_reader import get_timeseries

logger = get_logger("oceanmind.forecasting")


class OceanSeqModel(nn.Module):
    """Lightweight LSTM or GRU sequence regressor suitable for CPU or laptop GPU."""

    def __init__(self, model_type: str = "gru", hidden_size: int = 32, num_layers: int = 1):
        super().__init__()
        rnn_cls = nn.LSTM if model_type.lower() == "lstm" else nn.GRU
        self.rnn = rnn_cls(input_size=1, hidden_size=hidden_size, num_layers=num_layers, batch_first=True)
        self.head = nn.Linear(hidden_size, 1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        out, _ = self.rnn(x)
        return self.head(out[:, -1, :])


def _create_sequences(values: np.ndarray, lookback: int) -> tuple[np.ndarray, np.ndarray]:
    xs, ys = [], []
    for i in range(lookback, len(values)):
        xs.append(values[i - lookback : i])
        ys.append(values[i])
    return np.array(xs, dtype=np.float32)[..., None], np.array(ys, dtype=np.float32)[..., None]


def train_and_evaluate_forecast(
    db: Session,
    source: str,
    parameter: str,
    model_type: str,
    lon_min: float,
    lon_max: float,
    lat_min: float,
    lat_max: float,
    start_date: str = "2020-01-01",
    end_date: str = "2024-12-31",
    lookback_days: int = 30,
    horizon_days: int = 14,
    epochs: int = 15,
) -> dict[str, Any]:
    """Train LSTM/GRU on chronological train/val/test splits without data leakage."""
    ts_data = get_timeseries(
        source=source,
        parameter=parameter,
        start_date=start_date,
        end_date=end_date,
        lon_min=lon_min,
        lon_max=lon_max,
        lat_min=lat_min,
        lat_max=lat_max,
    )
    df = pd.DataFrame(ts_data["series"])
    if df.empty or len(df) < lookback_days + 20:
        raise ValueError(f"Insufficient time-series length ({len(df)}) for lookback={lookback_days}.")

    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values("date").reset_index(drop=True)
    df["value"] = df["value"].astype(float).interpolate(method="linear", limit_direction="both")

    raw_vals = df["value"].to_numpy(dtype=np.float32)
    dates = df["date"].dt.strftime("%Y-%m-%d").tolist()

    n = len(raw_vals)
    train_end = int(n * 0.70)
    val_end = int(n * 0.85)
    if train_end <= lookback_days or val_end <= train_end or n <= val_end:
        raise ValueError(f"Series too short ({n} points) for 70/15/15 chronological split with lookback={lookback_days}.")

    # Fit normalization strictly on training split to prevent data leakage
    train_mean = float(np.mean(raw_vals[:train_end]))
    train_std = float(np.std(raw_vals[:train_end])) or 1.0
    norm_vals = (raw_vals - train_mean) / train_std

    X_all, y_all = _create_sequences(norm_vals, lookback_days)
    # Sequence index i predicts raw_vals[i + lookback_days]
    target_idx = np.arange(lookback_days, n)
    train_mask = target_idx < train_end
    val_mask = (target_idx >= train_end) & (target_idx < val_end)
    test_mask = target_idx >= val_end

    X_train, y_train = torch.from_numpy(X_all[train_mask]), torch.from_numpy(y_all[train_mask])
    X_val, y_val = torch.from_numpy(X_all[val_mask]), torch.from_numpy(y_all[val_mask])
    X_test, y_test = torch.from_numpy(X_all[test_mask]), torch.from_numpy(y_all[test_mask])

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    torch.manual_seed(42)
    model = OceanSeqModel(model_type=model_type, hidden_size=32, num_layers=1).to(device)
    optimizer = torch.optim.Adam(model.parameters(), lr=1e-3)
    loss_fn = nn.MSELoss()

    X_train_d, y_train_d = X_train.to(device), y_train.to(device)
    X_val_d, y_val_d = X_val.to(device), y_val.to(device)

    best_val_loss = float("inf")
    best_state = None
    for _ in range(epochs):
        model.train()
        optimizer.zero_grad()
        pred = model(X_train_d)
        loss = loss_fn(pred, y_train_d)
        loss.backward()
        optimizer.step()

        model.eval()
        with torch.no_grad():
            val_loss = float(loss_fn(model(X_val_d), y_val_d).item())
        if val_loss < best_val_loss:
            best_val_loss = val_loss
            best_state = {k: v.cpu().clone() for k, v in model.state_dict().items()}

    if best_state is not None:
        model.load_state_dict(best_state)
    model.eval()

    with torch.no_grad():
        test_pred_norm = model(X_test.to(device)).cpu().numpy().ravel()
    test_actual = y_test.numpy().ravel() * train_std + train_mean
    test_pred = test_pred_norm * train_std + train_mean

    mae = float(np.mean(np.abs(test_actual - test_pred)))
    rmse = float(np.sqrt(np.mean((test_actual - test_pred) ** 2)))

    # Iterative future forecast from final lookback window
    step_days = int(np.median(np.diff(df["date"]).astype("timedelta64[D]").astype(int))) if len(df) > 1 else 1
    step_days = max(1, step_days)
    window = norm_vals[-lookback_days:].copy()
    future_points = []
    last_dt = df["date"].iloc[-1]
    with torch.no_grad():
        for h in range(1, horizon_days + 1):
            x_in = torch.from_numpy(window.astype(np.float32)[None, :, None]).to(device)
            nxt_norm = float(model(x_in).cpu().item())
            nxt_val = nxt_norm * train_std + train_mean
            f_dt = last_dt + pd.Timedelta(days=h * step_days)
            future_points.append({"date": f_dt.strftime("%Y-%m-%d"), "predicted": round(nxt_val, 4)})
            window = np.append(window[1:], nxt_norm)

    # Save model artifact and preprocessing config
    ts_tag = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    model_path = settings.oceanmind_artifacts_root / f"forecast_{source}_{parameter}_{model_type}_{ts_tag}.pt"
    cfg_path = settings.oceanmind_artifacts_root / f"forecast_{source}_{parameter}_{model_type}_{ts_tag}.json"

    cfg = {
        "source": source,
        "parameter": parameter,
        "model_type": model_type,
        "lookback_days": lookback_days,
        "horizon_days": horizon_days,
        "step_days": step_days,
        "train_mean": train_mean,
        "train_std": train_std,
        "last_date": dates[-1],
        "last_window_raw": [round(float(x), 4) for x in raw_vals[-lookback_days:]],
        "units": ts_data.get("units", ""),
        "device_trained": str(device),
    }
    torch.save(model.state_dict(), model_path)
    cfg_path.write_text(json.dumps(cfg, indent=2), encoding="utf-8")

    test_dates = [dates[i] for i in target_idx[test_mask]]
    test_comparison = [
        {"date": d, "actual": round(float(a), 4), "predicted": round(float(p), 4)}
        for d, a, p in zip(test_dates[-120:], test_actual[-120:], test_pred[-120:])
    ]
    payload = {"test_comparison": test_comparison, "future_forecast": future_points}

    bbox = {"lon_min": lon_min, "lon_max": lon_max, "lat_min": lat_min, "lat_max": lat_max}
    run = ForecastRun(
        source=source,
        parameter=parameter,
        model_type=model_type,
        bbox_json=json.dumps(bbox),
        lookback_days=lookback_days,
        horizon_days=horizon_days,
        mae=round(mae, 4),
        rmse=round(rmse, 4),
        train_samples=int(train_mask.sum()),
        val_samples=int(val_mask.sum()),
        test_samples=int(test_mask.sum()),
        model_path=str(model_path),
        config_json=json.dumps(cfg),
        forecast_json=json.dumps(payload),
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    return {
        "run_id": run.id,
        "source": source,
        "parameter": parameter,
        "model_type": model_type,
        "units": ts_data.get("units", ""),
        "metrics": {"mae": round(mae, 4), "rmse": round(rmse, 4)},
        "splits": {"train": run.train_samples, "val": run.val_samples, "test": run.test_samples},
        "model_path": str(model_path),
        "test_comparison": test_comparison,
        "future_forecast": future_points,
    }


def predict_with_saved_model(db: Session, run_id: int | None, horizon_days: int = 14) -> dict[str, Any]:
    """Generate a forecast using a previously trained and saved model artifact."""
    q = db.query(ForecastRun)
    run = q.filter(ForecastRun.id == run_id).first() if run_id else q.order_by(ForecastRun.id.desc()).first()
    if not run:
        raise FileNotFoundError("No trained forecast model found. Train a model first.")

    cfg = json.loads(run.config_json)
    model_path = Path(run.model_path)
    if not model_path.exists():
        raise FileNotFoundError(f"Model artifact missing at {model_path}")

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = OceanSeqModel(model_type=cfg["model_type"], hidden_size=32, num_layers=1).to(device)
    model.load_state_dict(torch.load(model_path, map_location=device, weights_only=True))
    model.eval()

    mean, std = float(cfg["train_mean"]), float(cfg["train_std"])
    window = (np.array(cfg["last_window_raw"], dtype=np.float32) - mean) / std
    last_dt = pd.Timestamp(cfg["last_date"])
    step_days = int(cfg.get("step_days", 1))

    future_points = []
    with torch.no_grad():
        for h in range(1, horizon_days + 1):
            x_in = torch.from_numpy(window.astype(np.float32)[None, :, None]).to(device)
            nxt_norm = float(model(x_in).cpu().item())
            nxt_val = nxt_norm * std + mean
            f_dt = last_dt + pd.Timedelta(days=h * step_days)
            future_points.append({"date": f_dt.strftime("%Y-%m-%d"), "predicted": round(nxt_val, 4)})
            window = np.append(window[1:], nxt_norm)

    saved_payload = json.loads(run.forecast_json)
    return {
        "run_id": run.id,
        "source": run.source,
        "parameter": run.parameter,
        "model_type": run.model_type,
        "units": cfg.get("units", ""),
        "metrics": {"mae": run.mae, "rmse": run.rmse},
        "test_comparison": saved_payload.get("test_comparison", []),
        "future_forecast": future_points,
    }
