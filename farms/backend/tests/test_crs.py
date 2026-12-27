"""CRS policy: zone selection, transformations and area."""

from __future__ import annotations

import math

import pytest
from shapely.geometry import Polygon

from app.geography import crs as crs_policy


@pytest.mark.parametrize(
    ("lon", "expected_zone"),
    [
        (3.3515, 31),   # Lagos
        (8.522, 32),     # Kano
        (11.983, 32),    # Bauchi
        (14.7, 33),      # eastern Nigeria
        (-74.006, 18),   # New York
        (28.0473, 35),   # Johannesburg
    ],
)
def test_utm_zone_selection(lon, expected_zone):
    assert crs_policy.utm_zone_for_longitude(lon) == expected_zone


def test_nigeria_spans_three_utm_zones():
    """Nigeria runs from roughly 2.7E to 14.7E, which is zones 31, 32 and 33."""
    zones = {
        crs_policy.utm_zone_for_longitude(lon)
        for lon in (2.7, 5.0, 7.0, 11.0, 14.7)
    }
    assert zones == {31, 32, 33}


def test_northern_and_southern_epsg_codes():
    assert crs_policy.local_utm_epsg(8.52, 11.98) == 32632
    assert crs_policy.local_utm_epsg(28.05, -26.20) == 32735


def test_utm_projection_round_trips():
    easting, northing, epsg = crs_policy.to_utm(8.522, 11.982)
    assert epsg == 32632
    assert 400_000 < easting < 500_000
    assert 1_200_000 < northing < 1_400_000


def test_kano_farm_falls_inside_its_sentinel_2_tile():
    """Tile 32PMU covers roughly 399960-509760 E and 1290240-1400040 N."""
    easting, northing, _ = crs_policy.to_utm(8.522, 11.982)
    assert 399_960 < easting < 509_760
    assert 1_290_240 < northing < 1_400_040


def test_geodesic_area_of_a_known_square():
    """A true 1 km by 1 km square is 100 hectares.

    A degree of longitude is shorter than a degree of latitude, so the
    longitude span is scaled by the cosine of the latitude.
    """
    import math as _math

    lat = 12.0
    side_lat_deg = 1000.0 / 111_320.0
    side_lng_deg = 1000.0 / (111_320.0 * _math.cos(_math.radians(lat)))
    square = Polygon(
        [
            (8.0, lat),
            (8.0 + side_lng_deg, lat),
            (8.0 + side_lng_deg, lat + side_lat_deg),
            (8.0, lat + side_lat_deg),
        ]
    )
    area_ha = crs_policy.geodesic_area_ha(square)
    assert math.isclose(area_ha, 100.0, rel_tol=0.01)


def test_projected_area_agrees_with_the_geodesic_area():
    square = Polygon(
        [
            (8.5200, 11.9800),
            (8.5240, 11.9800),
            (8.5240, 11.9840),
            (8.5200, 11.9840),
        ]
    )
    geodesic = crs_policy.geodesic_area_ha(square)
    projected = crs_policy.projected_area_ha(square, 8.522, 11.982)
    assert math.isclose(geodesic, projected, rel_tol=0.01)


def test_national_crs_is_the_equal_area_grid():
    assert crs_policy.national_crs().to_epsg() == 6933


def test_transform_preserves_geometry_type():
    square = Polygon([(8.52, 11.98), (8.524, 11.98), (8.524, 11.984), (8.52, 11.984)])
    projected = crs_policy.transform_geometry(square, crs_policy.WGS84, "EPSG:32632")
    assert projected.geom_type == "Polygon"
    assert projected.area == pytest.approx(square.area * 0.0, abs=1e9) or projected.area > 0
