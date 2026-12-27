"""Observation models: pixel datasets, statistics and processing jobs."""

from __future__ import annotations

import datetime as dt
from uuid import UUID, uuid4

from sqlalchemy import (
    DateTime,
    Float,
    ForeignKey,
    Index as SaIndex,
    Integer,
    LargeBinary,
    String,
    Text,
    Uuid,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class PixelDataset(Base):
    """Per-pixel values of one index over one farm."""

    __tablename__ = "pixel_datasets"
    __table_args__ = (
        SaIndex("ix_pixel_datasets_farm", "farm_id"),
        SaIndex("ix_pixel_datasets_acquisition", "acquisition_id"),
        SaIndex("ix_pixel_datasets_boundary", "boundary_version_id"),
        SaIndex("ix_pixel_datasets_index", "index_name"),
        SaIndex(
            "uq_pixel_dataset_unique",
            "farm_id",
            "boundary_version_id",
            "acquisition_id",
            "index_name",
            unique=True,
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    farm_id: Mapped[int] = mapped_column(ForeignKey("farms.id", ondelete="CASCADE"), nullable=False)
    boundary_version_id: Mapped[UUID] = mapped_column(
        ForeignKey("farm_boundary_versions.id", ondelete="CASCADE"), nullable=False
    )
    acquisition_id: Mapped[str] = mapped_column(String(255), nullable=False)
    collection: Mapped[str] = mapped_column(String(60), nullable=False)
    platform: Mapped[str] = mapped_column(String(80), nullable=False)
    instrument: Mapped[str] = mapped_column(String(80), nullable=False)
    band: Mapped[str | None] = mapped_column(String(40), nullable=True)
    index_name: Mapped[str] = mapped_column(String(40), nullable=False)
    native_resolution_m: Mapped[float] = mapped_column(Float, nullable=False)
    crs: Mapped[str] = mapped_column(String(32), nullable=False)
    transform: Mapped[list] = mapped_column(JSONB, nullable=False)
    width: Mapped[int] = mapped_column(Integer, nullable=False)
    height: Mapped[int] = mapped_column(Integer, nullable=False)
    nodata: Mapped[float | None] = mapped_column(Float, nullable=True)
    observation_datetime: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    processing_version: Mapped[str] = mapped_column(String(40), nullable=False)
    payload: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    valid_pixel_count: Mapped[int] = mapped_column(Integer, nullable=False)
    invalid_pixel_count: Mapped[int] = mapped_column(Integer, nullable=False)
    cloud_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class FarmStatistic(Base):
    """Summary statistics for one index over one farm."""

    __tablename__ = "farm_statistics"
    __table_args__ = (
        SaIndex("ix_farm_statistics_farm", "farm_id"),
        SaIndex("ix_farm_statistics_boundary", "boundary_version_id"),
        SaIndex("ix_farm_statistics_acquisition", "acquisition_id"),
        SaIndex(
            "uq_farm_statistics_unique",
            "farm_id",
            "boundary_version_id",
            "acquisition_id",
            "index_name",
            unique=True,
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    farm_id: Mapped[int] = mapped_column(ForeignKey("farms.id", ondelete="CASCADE"), nullable=False)
    boundary_version_id: Mapped[UUID] = mapped_column(
        ForeignKey("farm_boundary_versions.id", ondelete="CASCADE"), nullable=False
    )
    acquisition_id: Mapped[str] = mapped_column(String(255), nullable=False)
    collection: Mapped[str] = mapped_column(String(60), nullable=False)
    index_name: Mapped[str] = mapped_column(String(40), nullable=False)
    mean: Mapped[float | None] = mapped_column(Float, nullable=True)
    min: Mapped[float | None] = mapped_column(Float, nullable=True)
    max: Mapped[float | None] = mapped_column(Float, nullable=True)
    std: Mapped[float | None] = mapped_column(Float, nullable=True)
    median: Mapped[float | None] = mapped_column(Float, nullable=True)
    percentiles: Mapped[dict] = mapped_column(JSONB, nullable=False, server_default="{}")
    valid_pixel_count: Mapped[int] = mapped_column(Integer, nullable=False)
    invalid_pixel_count: Mapped[int] = mapped_column(Integer, nullable=False)
    coverage_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    cloud_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    observation_datetime: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    processing_version: Mapped[str] = mapped_column(String(40), nullable=False)
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class ProcessingJob(Base):
    """A satellite processing job record."""

    __tablename__ = "processing_jobs"
    __table_args__ = (SaIndex("ix_processing_jobs_farm", "farm_id"),)

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    farm_id: Mapped[int] = mapped_column(ForeignKey("farms.id", ondelete="CASCADE"), nullable=False)
    boundary_version_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("farm_boundary_versions.id", ondelete="SET NULL"), nullable=True
    )
    job_type: Mapped[str] = mapped_column(String(40), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="queued")
    acquisition_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    collection: Mapped[str | None] = mapped_column(String(60), nullable=True)
    requested_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    started_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    result: Mapped[dict] = mapped_column(JSONB, nullable=False, server_default="{}")
    retry_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
