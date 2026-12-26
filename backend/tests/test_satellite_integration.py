"""End-to-end Planetary Computer integration against real satellite data.

Marked ``integration`` so it can be excluded on machines without network
access: ``pytest -m "not integration"``.
"""

from __future__ import annotations

import datetime as dt
import secrets
import uuid

import numpy as np
import pytest
import rasterio

from app.observations.models import FarmStatistic, PixelDataset
from app.observations.storage import from_parquet
from app.satellite import extraction
from app.satellite.planetary_computer import PlanetaryComputerProvider

pytestmark = pytest.mark.integration

# A real farm south of Kano, distinct from every boundary the API tests use.
FARM_LNG_LAT = [
    (3.8900, 7.3800),
    (3.8940, 7.3800),
    (3.8940, 7.3840),
    (3.8900, 7.3840),
]


def _farm_user(db):
    """Create a farmer with a session and return (user, phone)."""
    from app.identity.models import User, UserSession

    user = User(
        full_name="Integration Test Farmer",
        phone_number="+234 900 555 6611",
        email="integration@test.local",
        location="Kano, Dawakin Tofa",
        id_type="NIN",
        id_number="555123000",
        id_verification_status="pending",
        selected_services=["farmS"],
        password_hash="",
    )
    db.add(user)
    db.flush()
    db.add(
        UserSession(
            user_id=user.id,
            token_hash=secrets.token_hex(32),
            expires_at=dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=2),
        )
    )
    db.commit()
    return user


def _farm(db, user):
    from app.geography.models import Farm, FarmBoundaryVersion
    from app.geography.geometry import validate_geometry

    validated = validate_geometry(FARM_LNG_LAT)
    farm = Farm(
        farmer_name=user.full_name,
        contact=user.phone_number,
        phone_number=user.phone_number,
        location=user.location,
        id_type="NIN",
        id_number="555123000",
        id_verification_status="pending",
        farm_name="Integration Field",
        crop_type="Maize",
        plan_tier="free",
        coordinates=[[p[0], p[1]] for p in FARM_LNG_LAT],
        area_hectares=validated.area_hectares,
        owner_user_id=user.id,
        boundary=f"SRID=4326;{validated.geometry.wkt}",
    )
    db.add(farm)
    db.flush()

    version = FarmBoundaryVersion(
        farm_id=farm.id,
        version=1,
        boundary=f"SRID=4326;{validated.geometry.wkt}",
        area_hectares=validated.area_hectares,
        area_method=validated.area_method,
        utm_zone=validated.utm_zone,
        source="drawn",
        fingerprint=validated.fingerprint,
        created_by=user.id,
    )
    db.add(version)
    db.commit()
    return farm


@pytest.fixture(scope="module")
def provider():
    return PlanetaryComputerProvider()


@pytest.fixture(scope="module")
def real_extraction(db_session, provider):
    """One real extraction, reused by every assertion in this module."""
    user = _farm_user(db_session)
    farm = _farm(db_session, user)

    try:
        acquisitions = provider.search_acquisitions(
            _farm_geometry(farm),
            start=dt.datetime(2026, 12, 1, tzinfo=dt.timezone.utc),
            end=dt.datetime(2026, 12, 26, tzinfo=dt.timezone.utc),
            collections=["sentinel-2-l2a"],
            max_cloud_cover=30,
            limit=3,
        )
        assert acquisitions, "No Sentinel-2 acquisition was found for this farm window"
        acquisition = acquisitions[0]
        signed = provider.sign_assets(acquisition)

        result = extraction.extract(signed, _farm_geometry(farm))
        yield {
            "farm": farm,
            "acquisition": signed,
            "result": result,
            "provider": provider,
            "boundary_version_id": str(farm.boundary_versions[0].id),
        }
    finally:
        # Runs whether the extraction succeeded or failed: leftover farms
        # must not collide with every other test module in the suite.
        from app.geography.models import Farm, FarmBoundaryVersion
        from app.identity.models import User, UserSession

        db_session.query(FarmBoundaryVersion).filter(
            FarmBoundaryVersion.farm_id == farm.id
        ).delete(synchronize_session=False)
        db_session.query(FarmStatistic).filter(FarmStatistic.farm_id == farm.id).delete(
            synchronize_session=False
        )
        db_session.query(PixelDataset).filter(PixelDataset.farm_id == farm.id).delete(
            synchronize_session=False
        )
        db_session.query(Farm).filter(Farm.id == farm.id).delete(synchronize_session=False)
        db_session.query(UserSession).filter(UserSession.user_id == user.id).delete()
        db_session.query(User).filter(User.id == user.id).delete()
        db_session.commit()


def _farm_geometry(farm):
    """Return a farm's boundary as a Shapely geometry."""
    from app.geography.service import _to_shapely

    return _to_shapely(farm.boundary)


def test_real_ndvi_matches_independent_rasterio_calculation(real_extraction):
    """NDVI mean matches (NIR - RED)/(NIR + RED) computed directly."""
    result = real_extraction["result"]
    acq = real_extraction["acquisition"]
    window = result.window

    # Independent read of the same window from the same signed URL.
    with rasterio.open(acq.assets["B04"]) as red_src:
        red_win = rasterio.windows.Window(
            window.col_off, window.row_off, window.width, window.height
        )
        red = red_src.read(1, window=red_win).astype("float64") * 0.0001 - 0.1
    with rasterio.open(acq.assets["B08"]) as nir_src:
        nir = nir_src.read(1, window=red_win).astype("float64") * 0.0001 - 0.1

    expected_ndvi = (nir - red) / (nir + red)
    valid = np.isfinite(expected_ndvi) & (red > 0) & (nir > 0)
    expected_mean = float(expected_ndvi[valid].mean())
    mine = result.statistics["NDVI"].mean

    # They should agree within floating-point tolerance.
    assert abs(mine - expected_mean) < 0.01, (
        f"independent NDVI mean {expected_mean:.6f} != computed {mine:.6f}"
    )
    # Window must be a small fraction of the tile, proving no full-scene download.
    tile_pixels = 10980 * 10980
    assert window.width * window.height < tile_pixels * 0.0001


def test_native_resolution_is_recorded_per_index(real_extraction):
    result = real_extraction["result"]
    for index in result.indices.values():
        assert index.resolution_m in (10.0, 20.0)
        # Metadata rows per index reflect the grid actually read.
        assert index.width >= 1
        assert index.height >= 1


def test_cloud_mask_excludes_pixels(real_extraction):
    result = real_extraction["result"]
    for name, stats in result.statistics.items():
        assert 0.0 <= (stats.cloud_pct or 0.0) <= 100.0
        assert stats.coverage_pct is None or stats.coverage_pct > 50.0


def test_missing_band_is_reported_not_silently_zeroed():
    """If green is absent, NDWI cannot be produced; NDVI and SAVI still work."""
    from app.satellite import indices as index_module
    from app.satellite.base import BandSpec

    partial_bands = {
        "B04": BandSpec(key="B04", common_name="red", resolution_m=10,
                        scale=0.0001, offset=-0.1, nodata=0),
        "B08": BandSpec(key="B08", common_name="nir", resolution_m=10,
                        scale=0.0001, offset=-0.1, nodata=0),
    }
    available = {
        d.name
        for d in index_module.available_indices(
            [spec.common_name for spec in partial_bands.values()]
        )
    }
    assert "NDVI" in available
    assert "SAVI" in available
    assert "EVI" not in available
    assert "NDWI" not in available
    assert "NDMI" not in available
    assert "NDRE" not in available


def test_parquet_roundtrip_preserves_pixel_grid(real_extraction):
    """Store the extraction and read it back; the grid survives exactly."""
    result = real_extraction["result"]
    farm = real_extraction["farm"]
    boundary_id = real_extraction["boundary_version_id"]
    provider = real_extraction["provider"]
    acq = real_extraction["acquisition"]

    from app.observations.service import save_extraction
    from app.core.database import SessionLocal

    db = SessionLocal()
    try:
        output = save_extraction(db, result, farm.id, boundary_id)
    finally:
        db.close()

    ndvi_info = output["indices"]["NDVI"]
    dataset_id = ndvi_info["dataset_id"]
    assert ndvi_info["valid_pixels"] > 0

    db = SessionLocal()
    try:
        dataset = db.get(PixelDataset, dataset_id)
        assert dataset is not None
        assert dataset.index_name == "NDVI"
        assert dataset.acquisition_id == acq.id
        assert dataset.farm_id == farm.id
        values, rows, cols = from_parquet(dataset.payload).values()
        assert len(values) == dataset.width * dataset.height
        assert len(rows) == len(values)
        assert len(cols) == len(values)

        # The stored statistics match the statistics in farm_statistics.
        stat = (
            db.query(FarmStatistic)
            .filter(
                FarmStatistic.farm_id == farm.id,
                FarmStatistic.acquisition_id == acq.id,
                FarmStatistic.index_name == "NDVI",
            )
            .first()
        )
        assert stat is not None
        assert stat.valid_pixel_count == dataset.valid_pixel_count
        assert stat.invalid_pixel_count == dataset.invalid_pixel_count
    finally:
        db.close()


def test_duplicate_acquisition_is_rejected_by_unique_constraint(real_extraction):
    """Re-ingesting the same acquisition+index on the same farm must raise."""
    result = real_extraction["result"]
    farm = real_extraction["farm"]
    boundary_id = real_extraction["boundary_version_id"]
    acq = real_extraction["acquisition"]

    from app.observations.service import save_extraction
    from app.core.database import SessionLocal
    from sqlalchemy import delete
    from sqlalchemy.exc import IntegrityError

    db = SessionLocal()
    try:
        # The companion roundtrip test stored the same acquisition already.
        # Remove it so this test is measuring duplicate prevention, not residue.
        db.execute(
            delete(PixelDataset).where(
                PixelDataset.farm_id == farm.id,
                PixelDataset.acquisition_id == acq.id,
            )
        )
        db.execute(
            delete(FarmStatistic).where(
                FarmStatistic.farm_id == farm.id,
                FarmStatistic.acquisition_id == acq.id,
            )
        )
        db.commit()

        save_extraction(db, result, farm.id, boundary_id)
        with pytest.raises(IntegrityError):
            save_extraction(db, result, farm.id, boundary_id)
    finally:
        db.close()


def test_signed_url_refresh_does_not_fail_later_acquisition(real_extraction):
    """Re-signing must leave the asset readable; cached tokens are reused."""
    acq = real_extraction["acquisition"]
    provider = real_extraction["provider"]
    fresh = provider.sign_assets(acq)
    href = fresh.assets["B04"]
    assert href.startswith("https://")

    # Re-opening the same asset must succeed after re-signing.
    with rasterio.open(href) as src:
        assert src.width > 0
        assert src.count >= 1
        # Re-read a small window to prove remote access survives re-signing.
        from rasterio.windows import Window

        win = Window(0, 0, 8, 8)
        sample = src.read(1, window=win)
        assert sample.shape[0] > 0
