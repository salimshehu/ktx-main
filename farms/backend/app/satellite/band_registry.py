"""The band registry.

Bands are described by the provider's own STAC metadata, never by a table
written by hand. Sentinel-2 scales reflectance by 0.0001 with an offset of
-0.1; Landsat C2 L2 scales by 0.0000275 with an offset of -0.2. A hardcoded
scale would silently corrupt every measurement from one of the two.
"""

from __future__ import annotations

from typing import Any

from app.satellite.base import BandSpec

#: Common names that identify a band regardless of which sensor produced it.
_ALIASES = {
    "B02": "blue",
    "B03": "green",
    "B04": "red",
    "B05": "rededge",
    "B06": "rededge",
    "B07": "rededge",
    "B8A": "rededge",
    "B08": "nir",
    "B11": "swir16",
    "B12": "swir22",
    "blue": "blue",
    "green": "green",
    "red": "red",
    "nir08": "nir",
    "swir16": "swir16",
    "swir22": "swir22",
    "coastal": "coastal",
}

#: Assets that are products rather than optical bands.
_NON_BAND_ASSETS = {
    "SCL",
    "scl",
    "cloud_qa",
    "qa_pixel",
    "qa_aerosol",
    "qa",
    "visual",
    "preview",
    "thumbnail",
    "AOT",
    "WVP",
    "safe-manifest",
    "granule-metadata",
    "inspire-metadata",
    "product-metadata",
    "datastrip-metadata",
    "mtl.txt",
    "mtl.xml",
    "mtl.json",
    "ang",
    "emissivity",
    "drad",
    "trad",
    "urad",
    "atran",
    "cdist",
    "emsd",
    "lwir",
    "lwir11",
}


def common_name_for(key: str, eo_bands: list[dict[str, Any]] | None = None) -> str:
    """The optical common name of a band.

    The provider's own ``eo:bands`` metadata is preferred; the alias table is
    the fallback for assets that do not carry it.
    """
    for band in eo_bands or []:
        if band.get("name") == key and band.get("common_name"):
            return str(band["common_name"])
    return _ALIASES.get(key, key.lower())


def build_band_spec(key: str, asset: Any) -> BandSpec | None:
    """Build a band description from a STAC asset, or ``None`` if it is not a band.

    ``key`` is the asset's key in the STAC ``assets`` mapping, passed
    explicitly because pystac's ``Asset`` has no ``key`` attribute.
    """
    extra = getattr(asset, "extra_fields", {}) or {}

    if key in _NON_BAND_ASSETS:
        return None

    raster_bands = extra.get("raster:bands") or []
    meta = raster_bands[0] if raster_bands else {}

    eo_bands = extra.get("eo:bands") or []
    common = common_name_for(key, eo_bands)

    resolution = meta.get("spatial_resolution") or extra.get("gsd")
    if resolution is None:
        # Without a known resolution the band cannot be placed on a grid.
        return None

    return BandSpec(
        key=key,
        common_name=common,
        resolution_m=float(resolution),
        scale=float(meta.get("scale", 1.0)),
        offset=float(meta.get("offset", 0.0)),
        nodata=meta.get("nodata"),
        dtype=str(meta.get("data_type", "uint16")),
        center_wavelength_um=_center_wavelength(eo_bands),
        title=str(getattr(asset, "title", "") or ""),
    )


def _center_wavelength(eo_bands: list[dict[str, Any]] | None) -> float | None:
    for band in eo_bands or []:
        wavelength = band.get("center_wavelength")
        if wavelength is not None:
            return float(wavelength)
    return None


def build_registry(assets: dict[str, Any]) -> dict[str, BandSpec]:
    """Build the band registry for one acquisition."""
    registry: dict[str, BandSpec] = {}
    for key, asset in assets.items():
        spec = build_band_spec(key, asset)
        if spec is not None:
            registry[key] = spec
    return registry


def find_band(registry: dict[str, BandSpec], common_name: str) -> BandSpec | None:
    """The band with a given common name, preferring the finest resolution."""
    matches = [spec for spec in registry.values() if spec.common_name == common_name]
    if not matches:
        return None
    return min(matches, key=lambda spec: spec.resolution_m)


def resolve_bands(
    registry: dict[str, BandSpec], common_names: tuple[str, ...]
) -> list[BandSpec] | None:
    """Resolve a set of common names to bands, or ``None`` if any is missing."""
    resolved = []
    for name in common_names:
        spec = find_band(registry, name)
        if spec is None:
            return None
        resolved.append(spec)
    return resolved
