"""SQLAlchemy models for the geography domain.

``Farm`` maps a table that already exists and is maintained by the Node
service; this module adds the canonical PostGIS geometry column and the new
boundary-history and crop-cycle tables. Alembic owns the schema; this module
never creates or alters tables.
"""

from __future__ import annotations

import datetime as dt
from uuid import UUID, uuid4

from geoalchemy2 import Geometry
from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    Uuid,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class Farm(Base):
    """A farm.

    ``coordinates`` is the legacy JSONB ring written by the Node service.
    ``boundary`` is the canonical PostGIS geometry added by the geospatial
    migration.
    """

    __tablename__ = "farms"
    __table_args__ = (Index("ix_farms_owner_user_id", "owner_user_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    farmer_name: Mapped[str] = mapped_column(String, nullable=False)
    contact: Mapped[str] = mapped_column(String, nullable=False, server_default="")
    phone_number: Mapped[str] = mapped_column(String, nullable=False, server_default="")
    location: Mapped[str] = mapped_column(String, nullable=False, server_default="")
    id_type: Mapped[str] = mapped_column(String, nullable=False, server_default="NIN")
    id_number: Mapped[str] = mapped_column(String, nullable=False, server_default="")
    id_verification_status: Mapped[str] = mapped_column(
        String, nullable=False, server_default="pending"
    )
    farm_name: Mapped[str] = mapped_column(String, nullable=False)
    crop_type: Mapped[str] = mapped_column(String, nullable=False)
    plan_tier: Mapped[str] = mapped_column(String, nullable=False, server_default="free")
    coordinates: Mapped[list] = mapped_column(JSONB, nullable=False)
    area_hectares: Mapped[float] = mapped_column(Numeric(10, 2), nullable=False)
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    hausa_dialect: Mapped[str] = mapped_column(String, nullable=False, server_default="")
    preferred_language: Mapped[str] = mapped_column(String, nullable=False, server_default="en")
    owner_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    #: Added by the geospatial migration. The canonical geometry.
    boundary: Mapped[object | None] = mapped_column(
        Geometry("POLYGON", srid=4326, spatial_index=True), nullable=True
    )

    boundary_versions: Mapped[list["FarmBoundaryVersion"]] = relationship(
        back_populates="farm", cascade="all, delete-orphan"
    )
    crop_cycles: Mapped[list["CropCycle"]] = relationship(
        back_populates="farm", cascade="all, delete-orphan"
    )


class FarmBoundaryVersion(Base):
    """An immutable version of a farm's boundary."""

    __tablename__ = "farm_boundary_versions"
    __table_args__ = (
        Index("uq_farm_boundary_version", "farm_id", "version", unique=True),
        Index("ix_farm_boundary_versions_farm_id", "farm_id"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    farm_id: Mapped[int] = mapped_column(
        ForeignKey("farms.id", ondelete="CASCADE"), nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    boundary: Mapped[object] = mapped_column(
        Geometry("POLYGON", srid=4326, spatial_index=True), nullable=False
    )
    area_hectares: Mapped[float] = mapped_column(Numeric(14, 4), nullable=False)
    area_method: Mapped[str] = mapped_column(
        String, nullable=False, server_default="geodesic-wgs84"
    )
    utm_zone: Mapped[int | None] = mapped_column(Integer, nullable=True)
    source: Mapped[str] = mapped_column(String, nullable=False, server_default="drawn")
    fingerprint: Mapped[str] = mapped_column(String, nullable=False, server_default="")
    captured_at: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    farm: Mapped["Farm"] = relationship(back_populates="boundary_versions")


class CropCycle(Base):
    """A planting cycle for a farm."""

    __tablename__ = "crop_cycles"
    __table_args__ = (
        Index("ix_crop_cycles_farm_id", "farm_id"),
        CheckConstraint(
            "harvest_date IS NULL OR planting_date IS NULL OR harvest_date >= planting_date",
            name="ck_crop_cycles_dates",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    farm_id: Mapped[int] = mapped_column(
        ForeignKey("farms.id", ondelete="CASCADE"), nullable=False
    )
    crop_type: Mapped[str] = mapped_column(String, nullable=False)
    season: Mapped[str | None] = mapped_column(String, nullable=True)
    planting_date: Mapped[dt.date | None] = mapped_column(Date, nullable=True)
    harvest_date: Mapped[dt.date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str] = mapped_column(Text, nullable=False, server_default="")
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    farm: Mapped["Farm"] = relationship(back_populates="crop_cycles")
