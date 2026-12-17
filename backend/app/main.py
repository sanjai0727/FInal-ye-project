"""FastAPI application entry point for OceanMind AI."""

from __future__ import annotations

from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router
from app.core.config import settings
from app.core.database import Base, SessionLocal, engine
from app.core.logging_config import get_logger
from app.services.dataset_discovery import sync_datasets_to_db

logger = get_logger("oceanmind.main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        sync_datasets_to_db(db)
    finally:
        db.close()
    logger.info("OceanMind AI backend started (DB=%s)", settings.database_url)
    yield


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description="Multimodal Platform for Ocean Data Analysis, Anomaly Detection and Predictive Monitoring",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router)
