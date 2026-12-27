"""Farm and boundary use cases.

All geometry validation and measurement happens here, on the server. The area
recorded for a farm is always the one this module computes.
"""

from __future__ import annotations

import datetime as dt

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import ConflictError, NotFoundError
from app.geography import crs as crs_policy
from app.geography.geometry import ValidatedGeometry, validate_geometry
from app.geography.models import CropCycle, Farm, FarmBoundaryVersion
from app.identity.models import User

try:  # pragma: no cover - exercised implicitly by the ORM
    from geoalchemy2.shape import from_shape
except ImportError:  # pragma: no cover
    from_shape = None


def _geometry_value(validated: ValidatedGeometry):
    """A PostGIS geometry value for a validated geometry."""
    if from_shape is not None:
        return from_shape(validated.geometry, srid=4326)
    return f"SRID=4326;{validated.geometry.wkt}"


def _next_version(db: Session, farm_id: int) -> int:
    latest = db.execute(
        select(func.max(FarmBoundaryVersion.version)).where(
            FarmBoundaryVersion.farm_id == farm_id
        )
    ).scalar()
    return int(latest or 0) + 1


def _record_boundary_version(
    db: Session,
    farm: Farm,
    validated: ValidatedGeometry,
    *,
    source: str,
    captured_at: dt.datetime | None,
    created_by: int | None,
) -> FarmBoundaryVersion:
    """Append an immutable boundary version for a farm."""
    version = _next_version(db, farm.id)
    record = FarmBoundaryVersion(
        farm_id=farm.id,
        version=version,
        boundary=_geometry_value(validated),
        area_hectares=validated.area_hectares,
        area_method=validated.area_method,
        utm_zone=validated.utm_zone,
        source=source,
        fingerprint=validated.fingerprint,
        captured_at=captured_at,
        created_by=created_by,
    )
    db.add(record)
    return record


def create_farm(
    db: Session,
    owner: User,
    *,
    farm_name: str,
    crop_type: str,
    location: str,
    farmer_name: str,
    phone_number: str,
    id_type: str,
    id_number: str,
    plan_tier: str,
    preferred_language: str,
    boundary_input,
) -> Farm:
    """Register a farm with a validated, server-measured boundary."""
    validated = validate_geometry(boundary_input.geometry)

    duplicate = db.execute(
        select(FarmBoundaryVersion).where(
            FarmBoundaryVersion.fingerprint == validated.fingerprint
        )
    ).scalars().first()
    if duplicate is not None:
        raise ConflictError(
            "This boundary has already been registered on another farm.",
            details={"farm_id": duplicate.farm_id},
        )

    farm = Farm(
        farmer_name=farmer_name,
        contact=phone_number,
        phone_number=phone_number,
        location=location,
        id_type=id_type,
        id_number=id_number,
        id_verification_status="pending",
        farm_name=farm_name,
        crop_type=crop_type,
        plan_tier=plan_tier,
        coordinates=[[lng, lat] for lng, lat in _ring(validated)],
        area_hectares=validated.area_hectares,
        preferred_language=preferred_language,
        owner_user_id=owner.id,
        boundary=_geometry_value(validated),
    )
    db.add(farm)
    db.flush()

    _record_boundary_version(
        db,
        farm,
        validated,
        source=boundary_input.source,
        captured_at=boundary_input.captured_at,
        created_by=owner.id,
    )

    db.commit()
    db.refresh(farm)
    return farm


def _ring(validated: ValidatedGeometry) -> list[tuple[float, float]]:
    """The exterior ring of a validated geometry as (lng, lat) pairs."""
    geometry = validated.geometry
    if geometry.geom_type == "MultiPolygon":
        geometry = max(geometry.geoms, key=lambda part: part.area)
    return [(float(lng), float(lat)) for lng, lat in geometry.exterior.coords]


def replace_boundary(
    db: Session,
    farm: Farm,
    owner: User,
    boundary_input,
) -> FarmBoundaryVersion:
    """Record a new boundary version for a farm and update its geometry."""
    validated = validate_geometry(boundary_input.geometry)

    duplicate = db.execute(
        select(FarmBoundaryVersion).where(
            FarmBoundaryVersion.fingerprint == validated.fingerprint,
            FarmBoundaryVersion.farm_id != farm.id,
        )
    ).scalars().first()
    if duplicate is not None:
        raise ConflictError(
            "This boundary has already been registered on another farm.",
            details={"farm_id": duplicate.farm_id},
        )

    farm.boundary = f"SRID=4326;{validated.geometry.wkt}"
    farm.coordinates = [[lng, lat] for lng, lat in _ring(validated)]
    farm.area_hectares = validated.area_hectares

    record = _record_boundary_version(
        db,
        farm,
        validated,
        source=boundary_input.source,
        captured_at=boundary_input.captured_at,
        created_by=owner.id,
    )
    db.commit()
    db.refresh(farm)
    return record


def list_boundaries(db: Session, farm: Farm) -> list[FarmBoundaryVersion]:
    """Every recorded boundary version for a farm, newest first."""
    versions = db.execute(
        select(FarmBoundaryVersion)
        .where(FarmBoundaryVersion.farm_id == farm.id)
        .order_by(FarmBoundaryVersion.version.desc())
    ).scalars().all()
    return list(versions)


def list_farms(db: Session, owner: User) -> list[Farm]:
    """Every farm the caller owns."""
    farms = db.execute(
        select(Farm)
        .where(Farm.owner_user_id == owner.id)
        .order_by(Farm.id.desc())
    ).scalars().all()
    return list(farms)


def get_farm(db: Session, farm_id: int, owner: User) -> Farm:
    """One farm the caller owns."""
    farm = db.get(Farm, farm_id)
    if farm is None:
        raise NotFoundError(f"Farm {farm_id} was not found.")
    if farm.owner_user_id is None or farm.owner_user_id != owner.id:
        from app.core.errors import PermissionError_

        raise PermissionError_("This farm belongs to another account.")
    return farm


def add_crop_cycle(db: Session, farm: Farm, payload) -> CropCycle:
    """Record a planting cycle for a farm."""
    cycle = CropCycle(
        farm_id=farm.id,
        crop_type=payload.crop_type,
        season=payload.season,
        planting_date=payload.planting_date,
        harvest_date=payload.harvest_date,
        notes=payload.notes,
    )
    db.add(cycle)
    db.commit()
    db.refresh(cycle)
    return cycle


def list_crop_cycles(db: Session, farm: Farm) -> list[CropCycle]:
    """Every planting cycle for a farm, newest first."""
    cycles = db.execute(
        select(CropCycle)
        .where(CropCycle.farm_id == farm.id)
        .order_by(CropCycle.created_at.desc())
    ).scalars().all()
    return list(cycles)


def farm_response(
    db: Session, farm: Farm, *, include_boundary: bool = True
) -> dict:
    """Serialise a farm for the API."""
    versions = list_boundaries(db, farm)
    latest = versions[0] if versions else None

    centroid = None
    perimeter = None
    utm_zone = None
    if latest is not None:
        centroid = {"lat": _centroid_lat(farm), "lng": _centroid_lng(farm)}
        perimeter = _perimeter_m(farm)
        utm_zone = latest.utm_zone

    boundary_geojson = None
    if include_boundary and farm.boundary is not None:
        boundary_geojson = _to_geojson(farm.boundary)

    return {
        "id": farm.id,
        "farm_name": farm.farm_name,
        "crop_type": farm.crop_type,
        "location": farm.location,
        "farmer_name": farm.farmer_name,
        "plan_tier": farm.plan_tier,
        "preferred_language": farm.preferred_language,
        "id_verification_status": farm.id_verification_status,
        "area_hectares": float(farm.area_hectares),
        "perimeter_m": perimeter,
        "centroid": centroid,
        "utm_zone": utm_zone,
        "boundary": boundary_geojson,
        "boundary_versions": [
            {
                "id": str(v.id),
                "version": v.version,
                "area_hectares": float(v.area_hectares),
                "area_method": v.area_method,
                "utm_zone": v.utm_zone,
                "source": v.source,
                "perimeter_m": version_perimeter_m(v),
                "centroid_lat": (version_centroid(v) or {}).get("lat"),
                "centroid_lng": (version_centroid(v) or {}).get("lng"),
                "captured_at": v.captured_at,
                "created_at": v.created_at,
            }
            for v in versions
        ],
        "created_at": farm.created_at,
    }


def version_perimeter_m(version) -> float | None:
    """Perimeter in metres of a recorded boundary version.

    The stored geometry is in EPSG:4326, so its length in degrees is not a
    distance. The geodesic length on the WGS84 ellipsoid is used instead.
    """
    geometry = _to_shapely(version.boundary)
    if geometry is None:
        return None
    from app.geography import crs as crs_policy

    return round(crs_policy.geodesic_length_m(geometry), 2)


def version_centroid(version) -> dict[str, float] | None:
    """Centroid of a recorded boundary version, in WGS84 degrees."""
    geometry = _to_shapely(version.boundary)
    if geometry is None:
        return None
    centroid = geometry.centroid
    return {"lat": float(centroid.y), "lng": float(centroid.x)}


def _to_shapely(geometry):
    """Convert a stored geometry into a Shapely geometry.

    A geometry reaches this function in one of three shapes: a GeoAlchemy2
    element carrying WKB, a WKT string, or an already-decoded Shapely
    geometry. All three are accepted.
    """
    if geometry is None:
        return None

    from shapely import wkb, wkt

    # A geometry stored as WKT directly (e.g. an uncommitted ORM attribute).
    if isinstance(geometry, str):
        # ``SRID=4326;POLYGON(...)`` is valid PostGIS syntax, not valid WKT.
        text = geometry.split(";", 1)[1] if ";" in geometry else geometry
        return wkt.loads(text)

    data = getattr(geometry, "data", None)
    if data is None:
        # Already a Shapely geometry.
        return geometry
    if isinstance(data, str):
        return wkt.loads(data)
    if isinstance(data, (bytes, bytearray, memoryview)):
        return wkb.loads(bytes(data))
    try:
        return wkb.loads(bytes(bytearray(int(byte) for byte in data)))
    except Exception:
        return wkt.loads(str(geometry))


def _centroid_lat(farm: Farm) -> float:
    geometry = _to_shapely(farm.boundary)
    if geometry is None:
        return 0.0
    return float(geometry.centroid.y)


def _centroid_lng(farm: Farm) -> float:
    geometry = _to_shapely(farm.boundary)
    if geometry is None:
        return 0.0
    return float(geometry.centroid.x)


def _perimeter_m(farm: Farm) -> float | None:
    """Perimeter in metres of the farm's current boundary."""
    geometry = _to_shapely(farm.boundary)
    if geometry is None:
        return None
    from app.geography import crs as crs_policy

    return round(crs_policy.geodesic_length_m(geometry), 2)


def _to_geojson(geometry) -> dict:
    """Convert a PostGIS geometry to a GeoJSON mapping."""
    from shapely.geometry import mapping

    return mapping(_to_shapely(geometry))
