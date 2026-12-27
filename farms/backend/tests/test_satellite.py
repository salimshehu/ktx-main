"""Satellite building blocks: band registry, indices, quality masks, windows."""

from __future__ import annotations

import datetime as dt

import numpy as np
import pytest

from app.satellite import indices as index_module
from app.satellite.base import Acquisition, BandSpec, RasterWindow
from app.satellite import band_registry, quality
from app.satellite.asset_access import window_from_bounds


class _FakeAsset:
    def __init__(self, extra_fields):
        self.extra_fields = extra_fields
        self.title = ""
        self.key = None  # explicitly not set; pystac has no `.key`


def test_band_registry_uses_stac_metadata_not_hardcoded_scales():
    """Sentinel-2 and Landsat must not share a reflectance scale."""
    s2 = _FakeAsset(
        {
            "raster:bands": [
                {"scale": 0.0001, "offset": -0.1, "nodata": 0, "spatial_resolution": 10}
            ],
            "eo:bands": [{"name": "B04", "common_name": "red"}],
            "gsd": 10,
        }
    )
    landsat = _FakeAsset(
        {
            "raster:bands": [
                {"scale": 0.0000275, "offset": -0.2, "nodata": 0, "spatial_resolution": 30}
            ],
            "eo:bands": [{"name": "red", "common_name": "red"}],
            "gsd": 30,
        }
    )
    spec_s2 = band_registry.build_band_spec("B04", s2)
    spec_landsat = band_registry.build_band_spec("red", landsat)
    assert spec_s2.scale == pytest.approx(0.0001)
    assert spec_s2.offset == pytest.approx(-0.1)
    assert spec_landsat.scale == pytest.approx(0.0000275)
    assert spec_landsat.offset == pytest.approx(-0.2)
    assert spec_s2.common_name == "red"
    assert spec_landsat.common_name == "red"


def test_band_registry_respects_native_resolution():
    asset = _FakeAsset(
        {
            "raster:bands": [{"scale": 0.0001, "offset": -0.1, "spatial_resolution": 20}],
            "eo:bands": [{"name": "B05", "common_name": "rededge"}],
            "gsd": 20,
        }
    )
    spec = band_registry.build_band_spec("B05", asset)
    assert spec.resolution_m == 20
    assert spec.common_name == "rededge"


def test_non_band_assets_are_excluded_from_registry():
    for key in ("SCL", "visual", "preview", "qa_pixel"):
        asset = _FakeAsset({"gsd": 10, "raster:bands": [{"spatial_resolution": 10}]})
        assert band_registry.build_band_spec(key, asset) is None


def test_find_band_returns_finest_resolution_for_a_common_name():
    registry = {
        "B05": BandSpec("B05", "rededge", 20, 0.0001, -0.1),
        "B06": BandSpec("B06", "rededge", 20, 0.0001, -0.1),
    }
    assert band_registry.find_band(registry, "rededge").key == "B05"


def test_index_formulas_match_known_values():
    nir = np.array([[0.30, 0.20, 0.10, 0.40]])
    red = np.array([[0.10, 0.05, 0.06, 0.12]])
    bands = {"nir": nir, "red": red}
    ndvi = index_module.INDEXES["NDVI"].compute([nir, red])
    np.testing.assert_allclose(
        ndvi,
        np.array([[0.5, 0.6, 0.25, 0.5384615384615385]]),
        rtol=1e-6,
    )


def test_index_division_by_zero_yields_nan_not_zero():
    ndwi = index_module.INDEXES["NDWI"].compute(
        [
            np.array([[0.1, 0.2, 0.0, 0.3]]),
            np.array([[0.0, -0.2, 0.0, -0.3]]),
        ]
    )
    # First and third/fourth elements 0/0 -> NaN, never a fabricated zero.
    assert ndwi[0, 0] == pytest.approx(1.0)
    assert np.isnan(ndwi[0, 1])
    assert np.isnan(ndwi[0, 2])
    assert np.isnan(ndwi[0, 3])


def test_available_indices_require_their_bands():
    common_names = ["nir", "red", "green", "blue"]
    available = {d.name for d in index_module.available_indices(common_names)}
    assert "NDVI" in available
    assert "EVI" in available
    assert "NDWI" in available
    assert "SAVI" in available
    # These need SWIR / red-edge bands, which are absent here.
    assert "NDMI" not in available
    assert "NDRE" not in available


def test_scl_mask_excludes_cloud_shadow_snow_and_no_data():
    raw = np.array([[4, 8, 0, 4, 9], [4, 10, 4, 3, 4]])
    mask = quality.build_quality_mask(raw, "scl")
    # Five pixels are excluded: no_data(0), cloud_mid(8), cloud_high(9),
    # thin_cirrus(10), shadow(3).
    assert mask.valid.sum() == 5
    assert mask.cloud.sum() == 5
    assert mask.counts.get("no_data") == 1
    assert mask.counts.get("cloud_medium_probability") == 1
    assert mask.counts.get("cloud_high_probability") == 1
    assert mask.counts.get("thin_cirrus") == 1
    assert mask.counts.get("cloud_shadows") == 1


def test_landsat_cloud_qa_bitfield_mask():
    # bit 1 cloud, bit 2 shadow, bit 4 snow, bit 5 water.
    raw = np.array([0, (1 << 1), (1 << 2), (1 << 4), (1 << 5), 0], dtype=np.uint16)
    mask = quality.build_quality_mask(raw, "cloud_qa")
    # Only the two zeros remain valid.
    assert mask.valid.sum() == 2
    assert mask.counts.get("cloud") == 1
    assert mask.counts.get("cloud_shadow") == 1
    assert mask.counts.get("snow") == 1
    assert mask.counts.get("water") == 1


def test_window_from_bounds_targets_farm_pixels_not_a_swapped_grid():
    from rasterio.transform import Affine

    transform = Affine(10.0, 0.0, 399960.0, 0.0, -10.0, 1400040.0)
    # A square at the Kano farm centroid (approx 447961 E, 1324608 N UTM32).
    bounds = (447961.3 - 200, 1324608.3 - 200, 447961.3 + 200, 1324608.3 + 200)
    window = window_from_bounds(bounds, transform, 10980, 10980)

    # Pixel centre at 10 m resolution.
    expected_col = int((447961.3 - 399960.0) / 10.0)
    expected_row = int((1400040.0 - 1324608.3) / 10.0)
    assert window.col_off <= expected_col
    assert window.row_off <= expected_row
    assert window.width >= 1
    assert window.height >= 1
    # The window must overlap the farm, not some other part of the tile.
    assert abs(window.col_off - expected_col) < 50
    assert abs(window.row_off - expected_row) < 50


def test_node_data_value_becomes_nan_in_reflectance():
    from app.satellite.extraction import _to_reflectance

    spec = BandSpec("B04", "red", 10, 0.0001, -0.1, nodata=0)
    raw = np.array([[0, 50, 1000], [np.nan, 0, 2000]])
    result = _to_reflectance(raw, spec)
    # raw==0 is NoData. raw=50 gives reflectance -0.095, which is below the floor
    # and therefore also excluded.
    assert np.isnan(result[0, 0])
    assert np.isnan(result[0, 1])
    assert result[0, 2] == pytest.approx(0.0)
    assert np.isnan(result[1, 0])
    assert np.isnan(result[1, 1])
    assert result[1, 2] == pytest.approx(0.1)


def test_statistics_summarise_valid_pixels_only():
    from app.satellite.extraction import _statistics

    values = np.array([[0.3, 0.5, 0.7], [0.1, np.nan, 0.9]])
    valid = np.array([[True, True, True], [True, False, False]])
    stats = _statistics(values, valid, None)
    assert stats.count == 4
    assert stats.min == pytest.approx(0.1)
    assert stats.max == pytest.approx(0.7)
    assert stats.mean == pytest.approx(0.4)
    assert stats.invalid_count > 0


def test_no_valid_pixels_returns_zero_count_not_mean():
    from app.satellite.extraction import _statistics

    values = np.array([[np.nan, np.nan]])
    valid = np.array([[False, False]])
    stats = _statistics(values, valid, None)
    assert stats.count == 0
    assert stats.mean is None
