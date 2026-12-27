"""Pixel dataset and statistics retrieval.

Per-pixel payloads are paginated so a large window never arrives as one
unbounded JSON response.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session
from uuid import UUID

from app.core.database import get_db
from app.core.errors import NotFoundError
from app.core.security import current_user
from app.geography.service import get_farm
from app.identity.models import User
from app.observations.models import FarmStatistic, PixelDataset
from app.observations.storage import from_parquet

router = APIRouter(prefix="/observations", tags=["observations"])

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(current_user)]


@router.get("/observations/{dataset_id}/pixels")
def observation_pixels(
    dataset_id: str,
    db: DbSession,
    user: CurrentUser,
    limit: int = Query(default=1000, ge=1, le=5000),
    offset: int = Query(default=0, ge=0),
) -> dict:
    """Per-pixel values of a pixel dataset, paginated."""
    dataset = db.get(PixelDataset, UUID(dataset_id))
    if dataset is None:
        raise NotFoundError(f"Dataset {dataset_id} was not found.")
    get_farm(db, dataset.farm_id, user)

    values, rows, cols = from_parquet(dataset.payload).values()
    total = len(values)

    return {
        "dataset_id": dataset_id,
        "index_name": dataset.index_name,
        "native_resolution_m": dataset.native_resolution_m,
        "grid": f"{dataset.width}x{dataset.height}",
        "total": total,
        "limit": limit,
        "offset": offset,
        "values": values[offset : offset + limit],
        "rows": rows[offset : offset + limit],
        "cols": cols[offset : offset + limit],
    }


@router.get("/observations/{dataset_id}/statistics")
def observation_statistics(
    dataset_id: str,
    db: DbSession,
    user: CurrentUser,
) -> dict:
    """Statistics for a pixel dataset."""
    dataset = db.get(PixelDataset, UUID(dataset_id))
    if dataset is None:
        raise NotFoundError(f"Dataset {dataset_id} was not found.")
    get_farm(db, dataset.farm_id, user)

    statistic = db.execute(
        select(FarmStatistic).where(
            FarmStatistic.farm_id == dataset.farm_id,
            FarmStatistic.acquisition_id == dataset.acquisition_id,
            FarmStatistic.index_name == dataset.index_name,
        ).limit(1)
    ).scalar_one_or_none()
    if statistic is None:
        raise NotFoundError("No statistics recorded for this dataset.")

    return {
        "dataset_id": dataset_id,
        "farm_id": dataset.farm_id,
        "acquisition_id": dataset.acquisition_id,
        "collection": dataset.collection,
        "index_name": dataset.index_name,
        "observation_datetime": statistic.observation_datetime,
        "native_resolution_m": dataset.native_resolution_m,
        "statistics": {
            "mean": statistic.mean,
            "min": statistic.min,
            "max": statistic.max,
            "std": statistic.std,
            "median": statistic.median,
            "percentiles": statistic.percentiles,
            "valid_pixel_count": statistic.valid_pixel_count,
            "invalid_pixel_count": statistic.invalid_pixel_count,
            "coverage_pct": statistic.coverage_pct,
            "cloud_pct": statistic.cloud_pct,
        },
        "processing_version": statistic.processing_version,
    }


# ---------------------------------------------------------------------------
# Farm-scoped aliases (mirrors the GET /farms/{farm_id}/pixels route path)
# ---------------------------------------------------------------------------
