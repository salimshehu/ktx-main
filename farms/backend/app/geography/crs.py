"""Coordinate reference system policy.

| Purpose                        | CRS                                |
|--------------------------------|------------------------------------|
| Canonical storage, GeoJSON     | EPSG:4326                          |
| Local area and raster windows  | UTM, zone chosen per farm          |
| National equal-area analysis   | EPSG:6933 (WGS84 / EASE-Grid 2.0)  |
| Raster processing              | source-native, taken from STAC     |

Coordinates are always *transformed* between CRSs. They are never relabelled.
"""

from __future__ import annotations

from functools import lru_cache

from pyproj import CRS, Geod, Transformer
from shapely.geometry.base import BaseGeometry
from shapely.ops import transform as shapely_transform

WGS84 = "EPSG:4326"

#: WGS84 / NSIDC EASE-Grid 2.0 Global - equal-area, for national statistics.
NATIONAL_EQUAL_AREA = "EPSG:6933"

#: Mean earth radius used where a spherical treatment is acceptable.
EARTH_RADIUS_M = 6371008.8

_geod = Geod(ellps="WGS84")


def utm_zone_for_longitude(lon: float) -> int:
    """Return the UTM zone containing a longitude.

    Zones are six degrees wide starting at 180°W. Longitudes are wrapped into
    -180..180 before the calculation.
    """
    wrapped = (float(lon) + 180.0) % 360.0 - 180.0
    return int((wrapped + 180.0) // 6.0) + 1


def local_utm_epsg(lon: float, lat: float) -> int:
    """Return the EPSG code of the UTM zone a location falls in.

    Northern hemisphere zones are 326xx, southern 327xx.
    """
    zone = utm_zone_for_longitude(lon)
    return (32600 if float(lat) >= 0 else 32700) + zone


@lru_cache(maxsize=64)
def _utm_crs(epsg: int) -> CRS:
    return CRS.from_epsg(epsg)


@lru_cache(maxsize=64)
def _transformer(src: str, dst: str) -> Transformer:
    return Transformer.from_crs(src, dst, always_xy=True)


def local_utm_crs(lon: float, lat: float) -> CRS:
    """The projected CRS used for measurements at a given location."""
    return _utm_crs(local_utm_epsg(lon, lat))


def national_crs() -> CRS:
    """The equal-area CRS used for national-level aggregation."""
    return _utm_crs(6933)


def to_utm(lon: float, lat: float) -> tuple[float, float, int]:
    """Project a WGS84 coordinate into its local UTM zone.

    Returns ``(easting, northing, epsg)``.
    """
    epsg = local_utm_epsg(lon, lat)
    transformer = _transformer(WGS84, f"EPSG:{epsg}")
    easting, northing = transformer.transform(float(lon), float(lat))
    return easting, northing, epsg


def transform_points(
    lngs, lats, source_crs: str, target_crs: str
) -> tuple[list[float], list[float]]:
    """Transform arrays of coordinates between CRSs."""
    transformer = _transformer(source_crs, target_crs)
    xs, ys = transformer.transform(lngs, lats)
    return list(xs), list(ys)


def transform_geometry(geometry: BaseGeometry, source_crs: str, target_crs: str) -> BaseGeometry:
    """Transform a geometry between CRSs, preserving the geometry type."""
    transformer = _transformer(source_crs, target_crs)
    return shapely_transform(transformer.transform, geometry)


def geodesic_area_ha(geometry: BaseGeometry) -> float:
    """Area in hectares computed on the WGS84 ellipsoid.

    This is the authoritative area for a farm because it does not depend on a
    projection or on the zone the farm happens to sit in.
    """
    if geometry is None or geometry.is_empty:
        return 0.0
    area_m2, _ = _geod.geometry_area_perimeter(geometry)
    return abs(area_m2) / 10_000.0


def projected_area_ha(geometry: BaseGeometry, lon: float, lat: float) -> float:
    """Area in hectares computed in the farm's own UTM zone.

    Useful as a cross-check on the geodesic figure and for raster window
    sizing, since the raster grid is also in UTM.
    """
    if geometry is None or geometry.is_empty:
        return 0.0
    epsg = local_utm_epsg(lon, lat)
    projected = transform_geometry(geometry, WGS84, f"EPSG:{epsg}")
    return projected.area / 10_000.0


def geodesic_length_m(geometry: BaseGeometry) -> float:
    """Perimeter in metres on the WGS84 ellipsoid."""
    if geometry is None or geometry.is_empty:
        return 0.0
    _, perimeter = _geod.geometry_area_perimeter(geometry)
    return abs(perimeter)


def crs_epsg(geometry: BaseGeometry, default: str = WGS84) -> str:
    """The CRS identifier associated with a geometry, defaulting to WGS84."""
    crs = getattr(geometry, "crs", None)
    if crs is None:
        return default
    if isinstance(crs, CRS):
        return crs.to_string()
    return str(crs)
