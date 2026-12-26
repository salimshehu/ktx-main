"""Farm endpoints.

Every route here resolves the caller from the shared session and compares it to
``farms.owner_user_id``. A farm belonging to another account is never readable
or writable through this API.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from sqlalchemy import select

from app.core.database import get_db
from app.core.errors import NotFoundError
from app.core.security import current_user, owned_farm
from app.geography import service
from app.geography.models import Farm
from app.geography.schemas import (
    BoundaryInput,
    BoundaryVersionResponse,
    CropCycleCreate,
    CropCycleResponse,
    FarmCreate,
    FarmResponse,
    FarmUpdate,
)
from app.identity.models import User
from app.observations.models import PixelDataset

router = APIRouter(prefix="/farms", tags=["farms"])

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(current_user)]
OwnedFarm = Annotated[Farm, Depends(owned_farm)]


@router.post("", response_model=FarmResponse, status_code=status.HTTP_201_CREATED)
def register_farm(payload: FarmCreate, db: DbSession, user: CurrentUser) -> dict:
    """Register a farm with a validated, server-measured boundary."""
    farm = service.create_farm(
        db,
        user,
        farm_name=payload.farm_name,
        crop_type=payload.crop_type,
        location=payload.location,
        farmer_name=payload.farmer_name,
        phone_number=payload.phone_number,
        id_type=payload.id_type,
        id_number=payload.id_number,
        plan_tier=payload.plan_tier,
        preferred_language=payload.preferred_language,
        boundary_input=payload.boundary,
    )
    return service.farm_response(db, farm)


@router.get("", response_model=list[FarmResponse])
def list_farms(db: DbSession, user: CurrentUser) -> list[dict]:
    """Every farm the caller owns."""
    return [service.farm_response(db, farm) for farm in service.list_farms(db, user)]


@router.get("/{farm_id}", response_model=FarmResponse)
def get_farm(farm_id: int, db: DbSession, user: CurrentUser) -> dict:
    """One farm the caller owns."""
    farm = service.get_farm(db, farm_id, user)
    return service.farm_response(db, farm)


@router.patch("/{farm_id}", response_model=FarmResponse)
def update_farm(
    farm_id: int, payload: FarmUpdate, db: DbSession, user: CurrentUser
) -> dict:
    """Update the descriptive attributes of a farm."""
    farm = service.get_farm(db, farm_id, user)
    for field in ("farm_name", "crop_type", "location", "plan_tier", "preferred_language"):
        value = getattr(payload, field)
        if value is not None:
            setattr(farm, field, value)
    db.commit()
    db.refresh(farm)
    return service.farm_response(db, farm)


@router.post(
    "/{farm_id}/boundaries",
    response_model=BoundaryVersionResponse,
    status_code=status.HTTP_201_CREATED,
)
def add_boundary(
    farm_id: int, payload: BoundaryInput, db: DbSession, user: CurrentUser
) -> dict:
    """Record a new boundary version for a farm."""
    farm = service.get_farm(db, farm_id, user)
    record = service.replace_boundary(db, farm, user, payload)
    return {
        "id": str(record.id),
        "version": record.version,
        "area_hectares": float(record.area_hectares),
        "area_method": record.area_method,
        "utm_zone": record.utm_zone,
        "source": record.source,
        "perimeter_m": service.version_perimeter_m(record),
        "centroid_lat": (service.version_centroid(record) or {}).get("lat"),
        "centroid_lng": (service.version_centroid(record) or {}).get("lng"),
        "captured_at": record.captured_at,
        "created_at": record.created_at,
    }


@router.get("/{farm_id}/boundaries", response_model=list[BoundaryVersionResponse])
def list_boundaries(farm_id: int, db: DbSession, user: CurrentUser) -> list[dict]:
    """Every recorded boundary version for a farm, newest first."""
    farm = service.get_farm(db, farm_id, user)
    return [
        {
            "id": str(v.id),
            "version": v.version,
            "area_hectares": float(v.area_hectares),
            "area_method": v.area_method,
            "utm_zone": v.utm_zone,
            "source": v.source,
            "perimeter_m": service.version_perimeter_m(v),
            "centroid_lat": (service.version_centroid(v) or {}).get("lat"),
            "centroid_lng": (service.version_centroid(v) or {}).get("lng"),
            "captured_at": v.captured_at,
            "created_at": v.created_at,
        }
        for v in service.list_boundaries(db, farm)
    ]


@router.get("/{farm_id}/pixels")
def farm_pixels(
    farm_id: int,
    db: DbSession,
    user: CurrentUser,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> dict:
    """List pixel datasets recorded for a farm, most recent first."""
    farm = service.get_farm(db, farm_id, user)
    from sqlalchemy import func

    rows = db.execute(
        select(PixelDataset)
        .where(PixelDataset.farm_id == farm.id)
        .order_by(PixelDataset.observation_datetime.desc(), PixelDataset.id)
        .limit(limit)
        .offset(offset)
    ).scalars().all()

    total = db.execute(
        select(func.count()).select_from(PixelDataset).where(PixelDataset.farm_id == farm.id)
    ).scalar_one()

    return {
        "farm_id": farm.id,
        "total": total,
        "limit": limit,
        "offset": offset,
        "datasets": [
            {
                "id": str(r.id),
                "index_name": r.index_name,
                "acquisition_id": r.acquisition_id,
                "collection": r.collection,
                "observation_datetime": r.observation_datetime.isoformat(),
                "native_resolution_m": r.native_resolution_m,
                "grid": f"{r.width}x{r.height}",
                "valid_pixel_count": r.valid_pixel_count,
                "invalid_pixel_count": r.invalid_pixel_count,
                "cloud_pct": r.cloud_pct,
            }
            for r in rows
        ],
    }


@router.post(
    "/{farm_id}/crop-cycles",
    response_model=CropCycleResponse,
    status_code=status.HTTP_201_CREATED,
)
def add_crop_cycle(
    farm_id: int, payload: CropCycleCreate, db: DbSession, user: CurrentUser
) -> dict:
    """Record a planting cycle for a farm."""
    farm = service.get_farm(db, farm_id, user)
    cycle = service.add_crop_cycle(db, farm, payload)
    return {
        "id": str(cycle.id),
        "crop_type": cycle.crop_type,
        "season": cycle.season,
        "planting_date": cycle.planting_date,
        "harvest_date": cycle.harvest_date,
        "notes": cycle.notes,
        "created_at": cycle.created_at,
    }


@router.get("/{farm_id}/crop-cycles", response_model=list[CropCycleResponse])
def list_crop_cycles(farm_id: int, db: DbSession, user: CurrentUser) -> list[dict]:
    """Every planting cycle for a farm."""
    farm = service.get_farm(db, farm_id, user)
    return [
        {
            "id": str(c.id),
            "crop_type": c.crop_type,
            "season": c.season,
            "planting_date": c.planting_date,
            "harvest_date": c.harvest_date,
            "notes": c.notes,
            "created_at": c.created_at,
        }
        for c in service.list_crop_cycles(db, farm)
    ]
