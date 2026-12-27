"""Pydantic request and response models."""

from __future__ import annotations

import datetime as dt
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator


class BoundaryInput(BaseModel):
    """A farm boundary as submitted by a client.

    Accepts a GeoJSON geometry, a GeoJSON Feature, or a bare list of
    ``[lng, lat]`` pairs. The geometry is validated on the server; an area
    supplied by the client is never used.
    """

    geometry: Any = Field(
        description="GeoJSON geometry, GeoJSON Feature, or a list of [lng, lat] pairs."
    )
    source: str = Field(
        default="drawn",
        description="How the boundary was captured: mobile-gps, drawn or imported.",
    )
    captured_at: dt.datetime | None = None

    @field_validator("source")
    @classmethod
    def _known_source(cls, value: str) -> str:
        allowed = {"mobile-gps", "drawn", "imported"}
        if value not in allowed:
            raise ValueError(f"source must be one of {sorted(allowed)}")
        return value


class FarmCreate(BaseModel):
    """Register a farm."""

    model_config = ConfigDict(extra="forbid")

    farm_name: str = Field(min_length=2, max_length=160)
    crop_type: str = Field(min_length=2, max_length=60)
    location: str = Field(min_length=2, max_length=200)
    farmer_name: str = Field(min_length=2, max_length=160)
    phone_number: str = Field(min_length=5, max_length=40)
    id_type: str = Field(default="NIN", max_length=40)
    id_number: str = Field(min_length=3, max_length=60)
    plan_tier: str = Field(default="free")
    preferred_language: str = Field(default="en", max_length=10)
    boundary: BoundaryInput

    @field_validator("plan_tier")
    @classmethod
    def _known_tier(cls, value: str) -> str:
        allowed = {"free", "pro", "enterprise"}
        if value not in allowed:
            raise ValueError(f"plan_tier must be one of {sorted(allowed)}")
        return value


class FarmUpdate(BaseModel):
    """Update the descriptive attributes of a farm."""

    model_config = ConfigDict(extra="forbid")

    farm_name: str | None = Field(default=None, min_length=2, max_length=160)
    crop_type: str | None = Field(default=None, min_length=2, max_length=60)
    location: str | None = Field(default=None, min_length=2, max_length=200)
    plan_tier: str | None = None
    preferred_language: str | None = Field(default=None, max_length=10)


class BoundaryVersionResponse(BaseModel):
    """One recorded version of a farm boundary."""

    id: str
    version: int
    area_hectares: float
    area_method: str
    utm_zone: int | None
    source: str
    perimeter_m: float
    centroid_lat: float
    centroid_lng: float
    captured_at: dt.datetime | None
    created_at: dt.datetime


class FarmResponse(BaseModel):
    """A farm as returned by the API."""

    id: int
    farm_name: str
    crop_type: str
    location: str
    farmer_name: str
    plan_tier: str
    preferred_language: str
    id_verification_status: str
    area_hectares: float
    perimeter_m: float | None = None
    centroid: dict[str, float] | None = None
    utm_zone: int | None = None
    boundary: dict[str, Any] | None = None
    boundary_versions: list[BoundaryVersionResponse] = []
    created_at: dt.datetime


class CropCycleCreate(BaseModel):
    """Record a planting cycle."""

    model_config = ConfigDict(extra="forbid")

    crop_type: str = Field(min_length=2, max_length=60)
    season: str | None = Field(default=None, max_length=40)
    planting_date: dt.date | None = None
    harvest_date: dt.date | None = None
    notes: str = Field(default="", max_length=2000)


class CropCycleResponse(BaseModel):
    """A planting cycle."""

    id: str
    crop_type: str
    season: str | None
    planting_date: dt.date | None
    harvest_date: dt.date | None
    notes: str
    created_at: dt.datetime
