"""Standalone CLI script to train and evaluate the OceanMind AI GRU/LSTM forecast model."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from app.core.database import SessionLocal
from app.services.forecasting import train_and_evaluate_forecast


def main() -> int:
    parser = argparse.ArgumentParser(description="Train OceanMind AI GRU/LSTM forecasting model.")
    parser.add_argument("--source", choices=["noaa", "copernicus"], default="noaa")
    parser.add_argument("--parameter", default="sst")
    parser.add_argument("--model-type", choices=["gru", "lstm"], default="gru")
    parser.add_argument("--lon-min", type=float, default=55.0)
    parser.add_argument("--lon-max", type=float, default=75.0)
    parser.add_argument("--lat-min", type=float, default=8.0)
    parser.add_argument("--lat-max", type=float, default=22.0)
    parser.add_argument("--epochs", type=int, default=15)
    args = parser.parse_args()

    db = SessionLocal()
    try:
        res = train_and_evaluate_forecast(
            db=db,
            source=args.source,
            parameter=args.parameter,
            model_type=args.model_type,
            lon_min=args.lon_min,
            lon_max=args.lon_max,
            lat_min=args.lat_min,
            lat_max=args.lat_max,
            epochs=args.epochs,
        )
        print(json.dumps({"run_id": res["run_id"], "metrics": res["metrics"], "splits": res["splits"], "model_path": res["model_path"]}, indent=2))
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
