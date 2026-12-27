"""geospatial foundation: PostGIS, farm geometry, boundary history, crop cycles

Adds the PostGIS extension, the canonical ``farms.boundary`` geometry column
(with a GiST index), the boundary-history and crop-cycle tables, and the
organisation table.

The legacy ``farms.coordinates`` JSONB column is kept, so this migration is
reversible and the Node service keeps working while the two are reconciled.

Revision ID: 0001_geospatial_foundation
Revises:
Create Date: 2026-12-24
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from geoalchemy2 import Geometry
from sqlalchemy.dialects.postgresql import UUID

revision: str = "0001_geospatial_foundation"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # PostGIS is an infrastructure prerequisite and must be installed by a
    # database owner: the application role is deliberately not a superuser.
    # See documentation/deployment/DEVELOPMENT_SETUP.md.
    installed = op.get_bind().execute(
        sa.text("SELECT 1 FROM pg_extension WHERE extname = 'postgis'")
    ).scalar()
    if not installed:
        raise RuntimeError(
            "PostGIS is not installed in this database. Run "
            "'CREATE EXTENSION postgis;' as a database superuser, then migrate again."
        )

    # ------------------------------------------------------------------
    # The canonical geometry. Nullable so the Node service can keep inserting
    # farms while it is taught to populate the column.
    # ------------------------------------------------------------------
    op.execute("ALTER TABLE farms ADD COLUMN IF NOT EXISTS boundary geometry(Polygon, 4326)")

    # Backfill from the legacy JSONB ring: [{"lat": ..., "lng": ...}, ...].
    #
    # The ring is closed explicitly because the legacy data does not repeat
    # its first point, and PostGIS rejects an open ring.
    op.execute(
        """
        WITH rings AS (
            SELECT f.id,
                   (
                       SELECT json_agg(
                                  json_build_array(
                                      (e.c->>'lng')::float8,
                                      (e.c->>'lat')::float8
                                  ) ORDER BY e.ord
                              )
                       FROM jsonb_array_elements(f.coordinates) WITH ORDINALITY AS e(c, ord)
                   ) AS pts
            FROM farms f
        )
        UPDATE farms f
           SET boundary = ST_GeomFromGeoJSON(
                   jsonb_build_object(
                       'type', 'Polygon',
                       'coordinates', jsonb_build_array(
                           CASE
                               WHEN json_array_length(r.pts) >= 3
                                   THEN r.pts::jsonb || jsonb_build_array(r.pts->0)
                               ELSE r.pts::jsonb
                           END
                       )
                   )::text
               )
          FROM rings r
         WHERE f.id = r.id
           AND f.boundary IS NULL
           AND json_array_length(r.pts) >= 3
        """
    )

    # ------------------------------------------------------------------
    # Boundary history.
    # ------------------------------------------------------------------
    op.create_table(
        "farm_boundary_versions",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("farm_id", sa.Integer(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("boundary", Geometry("POLYGON", srid=4326), nullable=False),
        sa.Column("area_hectares", sa.Numeric(14, 4), nullable=False),
        sa.Column("area_method", sa.String(), nullable=False, server_default="geodesic-wgs84"),
        sa.Column("utm_zone", sa.Integer(), nullable=True),
        sa.Column("source", sa.String(), nullable=False, server_default="drawn"),
        sa.Column("fingerprint", sa.String(), nullable=False, server_default=""),
        # The area the client claimed before the server took over measuring.
        # Kept so the downgrade can restore the original value exactly.
        sa.Column("legacy_area_hectares", sa.Numeric(10, 2), nullable=True),
        sa.Column("captured_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by", sa.Integer(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.ForeignKeyConstraint(["farm_id"], ["farms.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
        sa.UniqueConstraint("farm_id", "version", name="uq_farm_boundary_version"),
    )
    op.create_index(
        "ix_farm_boundary_versions_farm_id", "farm_boundary_versions", ["farm_id"]
    )
    op.create_index(
        "ix_farm_boundary_versions_boundary_gist",
        "farm_boundary_versions",
        ["boundary"],
        postgresql_using="gist",
    )

    # Record version 1 for every farm that now has a geometry, keeping the
    # area the client claimed so the downgrade can restore it.
    op.execute(
        """
        INSERT INTO farm_boundary_versions
            (id, farm_id, version, boundary, area_hectares, area_method,
             utm_zone, source, fingerprint, legacy_area_hectares, created_at)
        SELECT gen_random_uuid(),
               f.id,
               1,
               f.boundary,
               round((ST_Area(f.boundary::geography) / 10000.0)::numeric, 4),
               'geodesic-wgs84',
               (floor((ST_X(ST_Centroid(f.boundary)) + 180.0) / 6.0) + 1)::int,
               'imported',
               '',
               f.area_hectares,
               now()
          FROM farms f
         WHERE f.boundary IS NOT NULL
           AND NOT EXISTS (
                   SELECT 1 FROM farm_boundary_versions v WHERE v.farm_id = f.id
               )
        """
    )

    # The legacy area was supplied by the client and computed from a fixed
    # metres-per-pixel constant. Replace it with the geodesic area of the
    # geometry the server now trusts.
    op.execute(
        """
        UPDATE farms
           SET area_hectares = round((ST_Area(boundary::geography) / 10000.0)::numeric, 2)
         WHERE boundary IS NOT NULL
        """
    )

    op.create_index(
        "ix_farms_boundary_gist", "farms", ["boundary"], postgresql_using="gist"
    )
    op.create_index("ix_farms_owner_user_id", "farms", ["owner_user_id"])

    # ------------------------------------------------------------------
    # Crop cycles and organisations.
    # ------------------------------------------------------------------
    op.create_table(
        "crop_cycles",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("farm_id", sa.Integer(), nullable=False),
        sa.Column("crop_type", sa.String(), nullable=False),
        sa.Column("season", sa.String(), nullable=True),
        sa.Column("planting_date", sa.Date(), nullable=True),
        sa.Column("harvest_date", sa.Date(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.ForeignKeyConstraint(["farm_id"], ["farms.id"], ondelete="CASCADE"),
        sa.CheckConstraint(
            "harvest_date IS NULL OR planting_date IS NULL OR harvest_date >= planting_date",
            name="ck_crop_cycles_dates",
        ),
    )
    op.create_index("ix_crop_cycles_farm_id", "crop_cycles", ["farm_id"])

    op.create_table(
        "organisations",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("contact_email", sa.String(), nullable=False, server_default=""),
        sa.Column("created_by", sa.Integer(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"),
    )


def downgrade() -> None:
    op.drop_table("organisations")
    op.drop_index("ix_crop_cycles_farm_id", table_name="crop_cycles")
    op.drop_table("crop_cycles")
    op.drop_index(
        "ix_farm_boundary_versions_boundary_gist", table_name="farm_boundary_versions"
    )
    op.drop_index("ix_farm_boundary_versions_farm_id", table_name="farm_boundary_versions")

    # Restore the area the client originally claimed.
    op.execute(
        """
        UPDATE farms f
           SET area_hectares = v.legacy_area_hectares
          FROM farm_boundary_versions v
         WHERE v.farm_id = f.id
           AND v.version = 1
           AND v.legacy_area_hectares IS NOT NULL
        """
    )

    op.drop_table("farm_boundary_versions")
    op.drop_index("ix_farms_owner_user_id", table_name="farms")
    op.drop_index("ix_farms_boundary_gist", table_name="farms")
    # The legacy JSONB geometry is untouched, so the downgrade is a true reversal.
    op.execute("ALTER TABLE farms DROP COLUMN IF EXISTS boundary")
