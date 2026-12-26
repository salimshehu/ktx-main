"""Health and readiness.

Reports the service version, database connectivity and the PostGIS version,
so a deployment can confirm the geospatial stack is actually available.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db

router = APIRouter(tags=["health"])


@router.get("/health")
def health(db: Session = Depends(get_db)) -> dict:
    """Liveness and dependency check."""
    settings = get_settings()
    payload: dict = {
        "status": "ok",
        "service": "farms-geospatial-api",
        "version": settings.app_version,
        "environment": settings.environment,
        "database": None,
        "postgis": None,
    }

    try:
        payload["database"] = db.execute(text("SELECT current_database()")).scalar_one()
        payload["postgis"] = db.execute(text("SELECT postgis_version()")).scalar_one()
    except Exception as exc:  # noqa: BLE001 - the reason is reported, not raised
        payload["status"] = "degraded"
        payload["error"] = str(exc)

    return payload
