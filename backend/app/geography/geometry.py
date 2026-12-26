"""Farm geometry validation and measurement.

Geometry arrives from mobile GPS or from a drawing tool, so it is never
trusted. Every boundary is validated, normalised and measured on the server.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Any

from shapely import normalize
from shapely.geometry import Polygon, MultiPolygon, shape, mapping
from shapely.geometry.base import BaseGeometry
from shapely.validation import explain_validity
from shapely.ops import orient

from app.core.errors import GeometryError
from app.geography import crs as crs_policy

#: Coordinates outside these bounds are rejected outright.
LATITUDE_RANGE = (-90.0, 90.0)
LONGITUDE_RANGE = (-180.0, 180.0)

#: A farm smaller than this is almost certainly a GPS glitch.
MIN_AREA_HA = 0.01

#: A farm larger than this is larger than Nigeria; treat it as a bad trace.
MAX_AREA_HA = 50_000_000.0


@dataclass(frozen=True)
class ValidatedGeometry:
    """A geometry that has passed every validation rule."""

    geometry: BaseGeometry
    area_hectares: float
    area_method: str
    perimeter_m: float
    centroid_lat: float
    centroid_lng: float
    utm_zone: int
    fingerprint: str

    @property
    def is_multi(self) -> bool:
        return isinstance(self.geometry, MultiPolygon)

    def to_geojson(self) -> dict[str, Any]:
        return mapping(self.geometry)


def _coordinate_pairs(geometry: BaseGeometry) -> list[tuple[float, float]]:
    """Every coordinate in a geometry as (lng, lat) pairs."""
    if geometry.is_empty:
        return []
    coords = list(geometry.exterior.coords) if isinstance(geometry, Polygon) else []
    if isinstance(geometry, MultiPolygon):
        for part in geometry.geoms:
            coords.extend(part.exterior.coords)
    return [(float(lng), float(lat)) for lng, lat in coords]


def _check_coordinate_range(geometry: BaseGeometry) -> None:
    for lng, lat in _coordinate_pairs(geometry):
        if not (LONGITUDE_RANGE[0] <= lng <= LONGITUDE_RANGE[1]):
            raise GeometryError(
                f"Longitude {lng} is outside the valid range {LONGITUDE_RANGE[0]}..{LONGITUDE_RANGE[1]}."
            )
        if not (LATITUDE_RANGE[0] <= lat <= LATITUDE_RANGE[1]):
            raise GeometryError(
                f"Latitude {lat} is outside the valid range {LATITUDE_RANGE[0]}..{LATITUDE_RANGE[1]}."
            )


def _normalise_ring(coordinates: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Close the ring and drop a repeated closing point."""
    if not coordinates:
        return coordinates
    if coordinates[0] != coordinates[-1]:
        coordinates = [*coordinates, coordinates[0]]
    return coordinates


def build_polygon(coordinates: Any) -> BaseGeometry:
    """Build a Shapely polygon from a GeoJSON ring.

    Accepts a list of ``[lng, lat]`` pairs, a GeoJSON Polygon mapping, or a
    GeoJSON Feature.
    """
    if coordinates is None:
        raise GeometryError("A boundary is required.")

    if isinstance(coordinates, dict):
        geom_type = coordinates.get("type")
        if geom_type == "Feature":
            return build_polygon(coordinates.get("geometry"))
        if geom_type == "FeatureCollection":
            features = coordinates.get("features") or []
            if len(features) != 1:
                raise GeometryError(
                    "A FeatureCollection must contain exactly one feature to describe a farm."
                )
            return build_polygon(features[0])
        if geom_type in ("Polygon", "MultiPolygon"):
            geometry = shape(coordinates)
        else:
            raise GeometryError(f"Unsupported geometry type: {geom_type!r}.")
    elif isinstance(coordinates, (list, tuple)):
        ring = _normalise_ring([(float(c[0]), float(c[1])) for c in coordinates])
        if len(ring) < 4:
            raise GeometryError(
                "A boundary needs at least three distinct points to form an area."
            )
        geometry = Polygon(ring)
    else:
        raise GeometryError("The boundary must be a GeoJSON geometry or a list of coordinates.")

    if geometry.is_empty:
        raise GeometryError("The boundary is empty.")

    if not isinstance(geometry, (Polygon, MultiPolygon)):
        raise GeometryError("A farm boundary must be a polygon.")

    return geometry


def geometry_fingerprint(geometry: BaseGeometry) -> str:
    """A stable hash of a geometry, used to detect duplicate registrations.

    The geometry is normalised first, so two submissions of the same field
    that differ only in winding order or in which vertex they start from
    produce the same fingerprint.
    """
    canonical = json.dumps(mapping(normalize(geometry)), sort_keys=True, default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def validate_geometry(coordinates: Any) -> ValidatedGeometry:
    """Validate, normalise and measure a submitted boundary.

    The area returned is always computed here; any area supplied by the client
    is ignored.
    """
    geometry = build_polygon(coordinates)

    if not geometry.is_valid:
        raise GeometryError(
            f"The boundary is not a valid polygon: {explain_validity(geometry)}."
        )

    # Right-hand rule, so winding is consistent for every farm.
    if isinstance(geometry, Polygon):
        geometry = orient(geometry, sign=1.0)
    else:
        geometry = MultiPolygon([orient(part, sign=1.0) for part in geometry.geoms])

    _check_coordinate_range(geometry)

    centroid = geometry.centroid
    centroid_lng = float(centroid.x)
    centroid_lat = float(centroid.y)
    _check_coordinate_range(geometry)

    area_ha = crs_policy.geodesic_area_ha(geometry)
    if area_ha < MIN_AREA_HA:
        raise GeometryError(
            f"The boundary encloses {area_ha:.4f} ha, which is too small to be a farm."
        )
    if area_ha > MAX_AREA_HA:
        raise GeometryError(
            f"The boundary encloses {area_ha:,.0f} ha, which is larger than the whole of Nigeria."
        )

    utm_zone = crs_policy.utm_zone_for_longitude(centroid_lng)

    return ValidatedGeometry(
        geometry=geometry,
        area_hectares=round(area_ha, 4),
        area_method="geodesic-wgs84",
        perimeter_m=round(crs_policy.geodesic_length_m(geometry), 2),
        centroid_lat=centroid_lat,
        centroid_lng=centroid_lng,
        utm_zone=utm_zone,
        fingerprint=geometry_fingerprint(geometry),
    )
