"""Geometry validation and measurement."""

from __future__ import annotations

import math

import pytest

from app.core.errors import GeometryError
from app.geography.geometry import (
    build_polygon,
    geometry_fingerprint,
    validate_geometry,
)

# A roughly square field near Kano, about 400 m on a side.
KANO_SQUARE = [
    [8.5200, 11.9800],
    [8.5240, 11.9800],
    [8.5240, 11.9840],
    [8.5200, 11.9840],
]


def test_valid_polygon_is_accepted_and_measured():
    result = validate_geometry(KANO_SQUARE)

    assert result.area_hectares > 0
    assert result.area_method == "geodesic-wgs84"
    assert result.utm_zone == 32
    assert math.isfinite(result.centroid_lat)
    assert math.isfinite(result.centroid_lng)
    assert result.perimeter_m > 0


def test_area_is_computed_on_the_server_not_accepted_from_the_client():
    """The square is ~445 m by ~436 m at 12N, so about 19.3 hectares.

    The legacy frontend computed the area from canvas pixels with a fixed
    2.2 x 2.2 metres-per-pixel constant, which understated it badly.
    """
    result = validate_geometry(KANO_SQUARE)
    assert 18.5 < result.area_hectares < 20.0


def test_geodesic_area_matches_the_projected_area_for_a_small_farm():
    from app.geography import crs as crs_policy

    result = validate_geometry(KANO_SQUARE)
    projected = crs_policy.projected_area_ha(
        result.geometry, result.centroid_lng, result.centroid_lat
    )
    assert math.isclose(result.area_hectares, projected, rel_tol=0.01)


def test_self_intersecting_polygon_is_rejected():
    bowtie = [
        [8.5200, 11.9800],
        [8.5240, 11.9840],
        [8.5240, 11.9800],
        [8.5200, 11.9840],
    ]
    with pytest.raises(GeometryError):
        validate_geometry(bowtie)


def test_polygon_with_too_few_points_is_rejected():
    with pytest.raises(GeometryError):
        validate_geometry([[8.5200, 11.9800], [8.5240, 11.9800]])


def test_out_of_range_latitude_is_rejected():
    with pytest.raises(GeometryError):
        validate_geometry([[8.52, 91.0], [8.53, 91.0], [8.54, 91.0]])


def test_out_of_range_longitude_is_rejected():
    with pytest.raises(GeometryError):
        validate_geometry([[181.0, 11.98], [182.0, 11.98], [183.0, 11.98]])


def test_degenerate_zero_area_polygon_is_rejected():
    collinear = [
        [8.5200, 11.9800],
        [8.5201, 11.9800],
        [8.5202, 11.9800],
    ]
    with pytest.raises(GeometryError):
        validate_geometry(collinear)


def test_unsupported_geometry_type_is_rejected():
    with pytest.raises(GeometryError):
        validate_geometry({"type": "LineString", "coordinates": [[8.52, 11.98], [8.53, 11.99]]})


def test_geojson_feature_is_accepted():
    feature = {
        "type": "Feature",
        "geometry": {
            "type": "Polygon",
            "coordinates": [[KANO_SQUARE[0], KANO_SQUARE[1], KANO_SQUARE[2], KANO_SQUARE[3], KANO_SQUARE[0]]],
        },
        "properties": {},
    }
    result = validate_geometry(feature)
    assert result.area_hectares > 0


def test_geojson_polygon_is_accepted():
    mapping = {
        "type": "Polygon",
        "coordinates": [[KANO_SQUARE[0], KANO_SQUARE[1], KANO_SQUARE[2], KANO_SQUARE[3], KANO_SQUARE[0]]],
    }
    result = validate_geometry(mapping)
    assert result.area_hectares > 0


def test_fingerprint_is_stable_and_distinguishes_geometries():
    first = geometry_fingerprint(build_polygon(KANO_SQUARE))
    second = geometry_fingerprint(build_polygon(KANO_SQUARE))
    other = geometry_fingerprint(
        build_polygon([[8.53, 11.99], [8.54, 11.99], [8.54, 12.00], [8.53, 12.00]])
    )
    assert first == second
    assert first != other


def test_multipolygon_is_accepted():
    multi = {
        "type": "MultiPolygon",
        "coordinates": [
            [[KANO_SQUARE[0], KANO_SQUARE[1], KANO_SQUARE[2], KANO_SQUARE[3], KANO_SQUARE[0]]],
            [[[8.5300, 11.9800], [8.5320, 11.9800], [8.5320, 11.9820], [8.5300, 11.9820], [8.5300, 11.9800]]],
        ],
    }
    result = validate_geometry(multi)
    assert result.is_multi
    assert result.area_hectares > 0


def test_boundary_is_normalised_to_a_consistent_winding():
    clockwise = list(reversed(KANO_SQUARE))
    forward = validate_geometry(KANO_SQUARE)
    backward = validate_geometry(clockwise)
    assert forward.fingerprint == backward.fingerprint
