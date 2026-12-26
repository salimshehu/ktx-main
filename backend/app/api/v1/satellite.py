"""Satellite discovery and extraction endpoints.

Discovery is synchronous. Extraction returns ``202 Accepted`` with a job id
because it performs remote raster reads and can take several seconds; results
are persisted and the job id can be polled.
"""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.errors import NotFoundError
from app.core.security import current_user, owned_farm
from app.geography.models import Farm
from app.geography.service import get_farm, version_perimeter_m
from app.identity.models import User
from app.observations.models import FarmStatistic, PixelDataset, ProcessingJob
from app.observations.service import history_for_farm, latest_acquisition_for_farm, save_extraction
from app.satellite.base import Acquisition
from app.satellite.planetary_computer import PlanetaryComputerProvider

router = APIRouter(prefix="/satellite", tags=["satellite"])

_provider = PlanetaryComputerProvider()

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(current_user)]
OwnedFarm = Annotated[Farm, Depends(owned_farm)]


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------


class SearchRequest(BaseModel):
    """Find acquisitions that intersect a farm boundary."""

    farm_id: int
    limit: int = Field(default=10, ge=1, le=50)
    collections: list[str] | None = None
    max_cloud_cover: float | None = Field(default=35, ge=0, le=100)
    start: str | None = None
    end: str | None = None


class SearchItem(BaseModel):
    """One acquisition that covers the farm."""

    id: str
    collection: str
    datetime: str
    platform: str
    cloud_cover: float | None
    epsg: int | None
    bands: list[str]
    sun_elevation: float | None = None


class ExtractionRequest(BaseModel):
    """Extract farm-specific values from an acquisition."""

    farm_id: int
    acquisition_id: str
    collection: str = "sentinel-2-l2a"
    indices: list[str] | None = None


class JobResponse(BaseModel):
    """A processing job record."""

    job_id: str
    status: str
    farm_id: int
    acquisition_id: str | None
    requested_at: str
    started_at: str | None = None
    completed_at: str | None = None
    error_message: str | None = None
    result: dict[str, Any] | None = None


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _serialize_acquisition(acq: Acquisition) -> dict:
    return {
        "id": acq.id,
        "collection": acq.collection,
        "datetime": acq.datetime.isoformat(),
        "platform": acq.platform,
        "cloud_cover": acq.cloud_cover,
        "epsg": acq.epsg,
        "bands": sorted(acq.bands.keys()),
        "sun_elevation": acq.sun_elevation,
    }


def _latest_boundary_version(db: Session, farm_id: int):
    from app.geography.models import FarmBoundaryVersion

    return db.execute(
        select(FarmBoundaryVersion)
        .where(FarmBoundaryVersion.farm_id == farm_id)
        .order_by(FarmBoundaryVersion.version.desc())
        .limit(1)
    ).scalar_one_or_none()


def _farm_geometry(farm: Farm):
    """Return a farm's boundary as a Shapely geometry."""
    from app.geography.service import _to_shapely

    return _to_shapely(farm.boundary)


# ---------------------------------------------------------------------------
# Discovery
# ---------------------------------------------------------------------------


@router.post("/search", response_model=list[SearchItem])
def search_acquisitions(
    payload: SearchRequest,
    db: DbSession,
    user: CurrentUser,
) -> list[dict]:
    """Find acquisitions whose footprint intersects a farm."""
    import logging

    logger = logging.getLogger("farms.satellite")
    logger.info("search: farm_id=%s", payload.farm_id)
    farm = get_farm(db, payload.farm_id, user)
    logger.info("search: farm loaded id=%s", farm.id)
    geometry = _farm_geometry(farm)
    logger.info("search: geometry resolved")

    start = _parse_datetime(payload.start)
    end = _parse_datetime(payload.end)

    logger.info("search: calling provider")
    acquisitions = _provider.search_acquisitions(
        geometry,
        start=start,
        end=end,
        collections=payload.collections,
        max_cloud_cover=payload.max_cloud_cover,
        limit=payload.limit,
    )
    logger.info("search: got %d acquisitions", len(acquisitions))
    return [_serialize_acquisition(acq) for acq in acquisitions]


def _parse_datetime(value: str | None) -> dt.datetime | None:
    if not value:
        return None
    text = value.replace("Z", "+00:00")
    try:
        return dt.datetime.fromisoformat(text)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid datetime: {value}",
        ) from exc


# ---------------------------------------------------------------------------
# Extraction (async job)
# ---------------------------------------------------------------------------


@router.post(
    "/extractions",
    status_code=status.HTTP_202_ACCEPTED,
)
def request_extraction(
    payload: ExtractionRequest,
    db: DbSession,
    user: CurrentUser,
) -> JSONResponse:
    """Start a farm-specific extraction and return a job to poll."""
    from app.satellite import extraction

    farm = get_farm(db, payload.farm_id, user)
    geometry = _farm_geometry(farm)

    boundary_version = _latest_boundary_version(db, farm.id)
    if boundary_version is None:
        raise NotFoundError("No recorded boundary version for this farm.")

    acquisition = _provider.get_acquisition_metadata(
        payload.collection, payload.acquisition_id
    )
    signed = _provider.sign_assets(acquisition)

    job = ProcessingJob(
        farm_id=farm.id,
        boundary_version_id=str(boundary_version.id),
        job_type="satellite_extraction",
        status="queued",
        acquisition_id=payload.acquisition_id,
        collection=payload.collection,
        requested_at=dt.datetime.now(dt.timezone.utc),
    )
    db.add(job)
    db.flush()

    from app.satellite import extraction as _extraction

    job.started_at = dt.datetime.now(dt.timezone.utc)
    db.flush()

    try:
        result = _extraction.extract(
            signed, geometry, index_names=payload.indices
        )
    except Exception as exc:  # noqa: BLE001
        job.status = "failed"
        job.error_message = str(exc)[:1000]
        job.completed_at = dt.datetime.now(dt.timezone.utc)
        db.commit()
        raise

    output = save_extraction(db, result, farm.id, str(boundary_version.id), job=job)
    completed = dt.datetime.now(dt.timezone.utc)
    job.completed_at = completed
    db.commit()

    return JSONResponse(
        status_code=status.HTTP_202_ACCEPTED,
        content={
            "job_id": str(job.id),
            "status": job.status,
            "farm_id": farm.id,
            "acquisition_id": payload.acquisition_id,
            "requested_at": job.requested_at.isoformat(),
            "started_at": job.started_at.isoformat() if job.started_at else None,
            "completed_at": completed.isoformat() if completed else None,
            "result": output,
        },
    )


@router.get("/extractions/{job_id}")
def get_extraction_job(job_id: str, db: DbSession, user: CurrentUser) -> dict:
    """Poll a processing job."""
    from uuid import UUID

    job = db.get(ProcessingJob, UUID(job_id))
    if job is None:
        raise NotFoundError(f"Job {job_id} was not found.")

    # Job ownership: only the farmer who owns the farm may see the job.
    get_farm(db, job.farm_id, user)

    return {
        "job_id": str(job.id),
        "status": job.status,
        "farm_id": job.farm_id,
        "acquisition_id": job.acquisition_id,
        "requested_at": job.requested_at.isoformat(),
        "started_at": job.started_at.isoformat() if job.started_at else None,
        "completed_at": job.completed_at.isoformat() if job.completed_at else None,
        "error_message": job.error_message,
        "result": job.result,
    }


# ---------------------------------------------------------------------------
# History
# ---------------------------------------------------------------------------


@router.get("/farms/{farm_id}/satellite/latest")
def latest_observation(farm_id: int, db: DbSession, user: CurrentUser) -> dict:
    """The latest observation available for a farm."""
    farm = get_farm(db, farm_id, user)
    observation = latest_acquisition_for_farm(db, farm.id)
    if observation is None:
        raise NotFoundError("No observation has been extracted for this farm yet.")
    return observation


@router.get("/farms/{farm_id}/satellite/history")
def observation_history(
    farm_id: int,
    db: DbSession,
    user: CurrentUser,
    limit: int = 20,
) -> dict:
    """Recent observations for a farm, most recent first."""
    farm = get_farm(db, farm_id, user)
    return {
        "farm_id": farm.id,
        "observations": history_for_farm(db, farm.id, limit=limit),
    }
