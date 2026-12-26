"""observations: pixel datasets, statistics and processing jobs

Adds the tables that hold per-index pixel arrays and the statistics of the
valid farm-intersecting pixels, plus the processing-job history.

Revision ID: 0002_observations
Revises: 0001_geospatial_foundation
Create Date: 2026-12-26
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision: str = "0002_observations"
down_revision: str | None = "0001_geospatial_foundation"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "pixel_datasets",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("farm_id", sa.Integer(), nullable=False),
        sa.Column("boundary_version_id", UUID(as_uuid=True), nullable=False),
        sa.Column("acquisition_id", sa.String(255), nullable=False),
        sa.Column("collection", sa.String(60), nullable=False),
        sa.Column("platform", sa.String(80), nullable=False),
        sa.Column("instrument", sa.String(80), nullable=False),
        sa.Column("band", sa.String(40), nullable=True),
        sa.Column("index_name", sa.String(40), nullable=False),
        sa.Column("native_resolution_m", sa.Float(), nullable=False),
        sa.Column("crs", sa.String(32), nullable=False),
        sa.Column("transform", sa.JSON(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("nodata", sa.Float(), nullable=True),
        sa.Column("observation_datetime", sa.DateTime(timezone=True), nullable=False),
        sa.Column("processing_version", sa.String(40), nullable=False),
        sa.Column("payload", sa.LargeBinary(), nullable=False),
        sa.Column("valid_pixel_count", sa.Integer(), nullable=False),
        sa.Column("invalid_pixel_count", sa.Integer(), nullable=False),
        sa.Column("cloud_pct", sa.Float(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False,
                 server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["farm_id"], ["farms.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["boundary_version_id"], ["farm_boundary_versions.id"],
                               ondelete="CASCADE"),
        sa.UniqueConstraint("farm_id", "boundary_version_id", "acquisition_id",
                           "index_name", name="uq_pixel_dataset_unique"),
    )
    op.create_index("ix_pixel_datasets_farm", "pixel_datasets", ["farm_id"])
    op.create_index("ix_pixel_datasets_acquisition", "pixel_datasets", ["acquisition_id"])
    op.create_index("ix_pixel_datasets_boundary", "pixel_datasets", ["boundary_version_id"])
    op.create_index("ix_pixel_datasets_index", "pixel_datasets", ["index_name"])

    op.create_table(
        "farm_statistics",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("farm_id", sa.Integer(), nullable=False),
        sa.Column("boundary_version_id", UUID(as_uuid=True), nullable=False),
        sa.Column("acquisition_id", sa.String(255), nullable=False),
        sa.Column("collection", sa.String(60), nullable=False),
        sa.Column("index_name", sa.String(40), nullable=False),
        sa.Column("mean", sa.Float(), nullable=True),
        sa.Column("min", sa.Float(), nullable=True),
        sa.Column("max", sa.Float(), nullable=True),
        sa.Column("std", sa.Float(), nullable=True),
        sa.Column("median", sa.Float(), nullable=True),
        sa.Column("percentiles", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("valid_pixel_count", sa.Integer(), nullable=False),
        sa.Column("invalid_pixel_count", sa.Integer(), nullable=False),
        sa.Column("coverage_pct", sa.Float(), nullable=True),
        sa.Column("cloud_pct", sa.Float(), nullable=True),
        sa.Column("observation_datetime", sa.DateTime(timezone=True), nullable=False),
        sa.Column("processing_version", sa.String(40), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False,
                 server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["farm_id"], ["farms.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["boundary_version_id"], ["farm_boundary_versions.id"],
                               ondelete="CASCADE"),
        sa.UniqueConstraint("farm_id", "boundary_version_id", "acquisition_id",
                           "index_name", name="uq_farm_statistics_unique"),
    )
    op.create_index("ix_farm_statistics_farm", "farm_statistics", ["farm_id"])
    op.create_index("ix_farm_statistics_boundary", "farm_statistics", ["boundary_version_id"])
    op.create_index("ix_farm_statistics_acquisition", "farm_statistics", ["acquisition_id"])

    op.create_table(
        "processing_jobs",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("farm_id", sa.Integer(), nullable=False),
        sa.Column("boundary_version_id", UUID(as_uuid=True), nullable=True),
        sa.Column("job_type", sa.String(40), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("acquisition_id", sa.String(255), nullable=True),
        sa.Column("collection", sa.String(60), nullable=True),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False,
                 server_default=sa.func.now()),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column("result", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("retry_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False,
                 server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["farm_id"], ["farms.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["boundary_version_id"], ["farm_boundary_versions.id"],
                               ondelete="SET NULL"),
    )
    op.create_index("ix_processing_jobs_farm", "processing_jobs", ["farm_id"])


def downgrade() -> None:
    op.drop_index("ix_processing_jobs_farm", table_name="processing_jobs")
    op.drop_table("processing_jobs")
    op.drop_index("ix_farm_statistics_acquisition", table_name="farm_statistics")
    op.drop_index("ix_farm_statistics_boundary", table_name="farm_statistics")
    op.drop_index("ix_farm_statistics_farm", table_name="farm_statistics")
    op.drop_table("farm_statistics")
    op.drop_index("ix_pixel_datasets_index", table_name="pixel_datasets")
    op.drop_index("ix_pixel_datasets_boundary", table_name="pixel_datasets")
    op.drop_index("ix_pixel_datasets_acquisition", table_name="pixel_datasets")
    op.drop_index("ix_pixel_datasets_farm", table_name="pixel_datasets")
    op.drop_table("pixel_datasets")
