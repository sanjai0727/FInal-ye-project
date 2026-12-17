"""Application configuration loaded from environment variables."""

from __future__ import annotations

import os
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """OceanMind AI backend settings."""

    model_config = SettingsConfigDict(
        env_file=str(Path(r"C:\projects\final yr project\.env")),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "OceanMind AI"
    app_version: str = "1.0.0"

    project_root: Path = Path(r"C:\projects\final yr project")
    oceanmind_data_root: Path = Path(r"C:\projects\final yr project\datasets")
    oceanmind_raw_root: Path = Path(r"C:\projects\final yr project\datasets\raw")
    oceanmind_processed_root: Path = Path(r"C:\projects\final yr project\datasets\processed")
    oceanmind_metadata_root: Path = Path(r"C:\projects\final yr project\datasets\metadata")
    oceanmind_artifacts_root: Path = Path(r"C:\projects\final yr project\backend\artifacts")
    log_dir: Path = Path(r"C:\projects\final yr project\logs")

    database_url: str = "sqlite:///C:/projects/final yr project/backend/oceanmind.db"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Indian Ocean study bounds
    lon_min: float = 20.0
    lon_max: float = 120.0
    lat_min: float = -60.0
    lat_max: float = 30.0

    # Configurable LLM settings (optional)
    llm_provider: str = "none"
    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.0-flash"

    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


settings = Settings()

# Ensure runtime directories exist
for _d in (
    settings.oceanmind_processed_root,
    settings.oceanmind_artifacts_root,
    settings.log_dir,
):
    os.makedirs(_d, exist_ok=True)
