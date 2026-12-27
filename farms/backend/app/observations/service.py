"""Observation persistence.

An extraction is stored as per-index pixel datasets, each on its own native
grid, plus the statistics of the valid farm-intersecting pixels. The grid,
its resolution and the quality counts are all preserved so the statistics
can be reproduced from the retained pixels.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.observations.models import FarmStatistic, PixelDataset, ProcessingJob
from app.observations.storage import to_parquet
from app.satellite.base import Acquisition, ExtractionResult


def save_extraction(
    db: Session,
    result: ExtractionResult,
    farm_id: int,
    boundary_version_id: str,
    job: ProcessingJob | None = None,
) -> dict[str, Any]:
    """Persist one extraction.

    Returns a summary of what was stored (per-index dataset ids and counts).
    """
    acquisition = result.acquisition
    output: dict[str, Any] = {
        "acquisition_id": acquisition.id,
        "indices": {},
        "job_id": None,
    }

    for name, index in result.indices.items():
        stats = result.statistics[name]

        dataset = PixelDataset(
            farm_id=farm_id,
            boundary_version_id=boundary_version_id,
            acquisition_id=acquisition.id,
            collection=acquisition.collection,
            platform=acquisition.platform,
            instrument=acquisition.instrument,
            band=None,
            index_name=name,
            native_resolution_m=index.resolution_m,
            crs=f"EPSG:{result.window.epsg}",
            transform=list(result.window.transform),
            width=index.width,
            height=index.height,
            nodata=None,
            observation_datetime=acquisition.datetime,
            processing_version=result.processing_version,
            payload=to_parquet(name, index.values, index.width, index.height),
            valid_pixel_count=stats.count,
            invalid_pixel_count=stats.invalid_count,
            cloud_pct=stats.cloud_pct,
        )
        db.add(dataset)
        db.flush()

        statistic = FarmStatistic(
            farm_id=farm_id,
            boundary_version_id=boundary_version_id,
            acquisition_id=acquisition.id,
            collection=acquisition.collection,
            index_name=name,
            mean=stats.mean,
            min=stats.min,
            max=stats.max,
            std=stats.std,
            median=stats.median,
            percentiles=stats.percentiles,
            valid_pixel_count=stats.count,
            invalid_pixel_count=stats.invalid_count,
            coverage_pct=stats.coverage_pct,
            cloud_pct=stats.cloud_pct,
            observation_datetime=acquisition.datetime,
            processing_version=result.processing_version,
        )
        db.add(statistic)

        output["indices"][name] = {
            "dataset_id": str(dataset.id),
            "statistic_id": str(statistic.id),
            "resolution_m": index.resolution_m,
            "grid": f"{index.width}x{index.height}",
            "valid_pixels": stats.count,
            "invalid_pixels": stats.invalid_count,
            "statistics": stats.to_dict(),
        }

    db.commit()

    if job is not None:
        job.status = "completed"
        job.completed_at = dt.datetime.now(dt.timezone.utc)
        job.result = output
        db.commit()
        output["job_id"] = str(job.id)

    return output


def latest_acquisition_for_farm(
    db: Session, farm_id: int
) -> Acquisition | None:
    """The most recent observation for a farm, or None."""
    record = db.execute(
        select(FarmStatistic)
        .where(FarmStatistic.farm_id == farm_id)
        .order_by(FarmStatistic.observation_datetime.desc())
        .limit(1)
    ).scalar_one_or_none()
    if record is None:
        return None
    return {
        "acquisition_id": record.acquisition_id,
        "collection": record.collection,
        "index_name": record.index_name,
        "observation_datetime": record.observation_datetime,
        "statistics": {
            "mean": record.mean,
            "min": record.min,
            "max": record.max,
            "std": record.std,
            "median": record.median,
            "percentiles": record.percentiles,
            "valid_pixel_count": record.valid_pixel_count,
            "invalid_pixel_count": record.invalid_pixel_count,
            "coverage_pct": record.coverage_pct,
            "cloud_pct": record.cloud_pct,
        },
    }


def history_for_farm(db: Session, farm_id: int, limit: int = 10) -> list[dict]:
    """Recent observations for a farm, most recent first."""
    rows = db.execute(
        select(FarmStatistic)
        .where(FarmStatistic.farm_id == farm_id)
        .order_by(FarmStatistic.observation_datetime.desc())
        .limit(limit)
    ).scalars().all()
    return [
        {
            "acquisition_id": r.acquisition_id,
            "collection": r.collection,
            "index_name": r.index_name,
            "observation_datetime": r.observation_datetime,
            "statistics": {
                "mean": r.mean,
                "min": r.min,
                "max": r.max,
                "std": r.std,
                "median": r.median,
                "percentiles": r.percentiles,
                "valid_pixel_count": r.valid_pixel_count,
                "invalid_pixel_count": r.invalid_pixel_count,
                "coverage_pct": r.coverage_pct,
                "cloud_pct": r.cloud_pct,
            },
        }
        for r in rows
    ]
