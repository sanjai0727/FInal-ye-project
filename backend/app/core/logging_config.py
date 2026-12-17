"""Logging configuration for OceanMind AI backend."""

from __future__ import annotations

import logging
import sys
from app.core.config import settings


def get_logger(name: str = "oceanmind.backend") -> logging.Logger:
    """Return a configured logger writing to console and C:\\projects\\final yr project\\logs\\backend.log."""
    logger = logging.getLogger(name)
    if not logger.handlers:
        logger.setLevel(logging.INFO)
        fmt = logging.Formatter(
            "%(asctime)s | %(levelname)s | %(name)s | %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S",
        )
        fh = logging.FileHandler(settings.log_dir / "backend.log", encoding="utf-8")
        fh.setFormatter(fmt)
        sh = logging.StreamHandler(sys.stdout)
        sh.setFormatter(fmt)
        logger.addHandler(fh)
        logger.addHandler(sh)
    return logger
