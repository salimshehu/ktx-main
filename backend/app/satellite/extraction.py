"""Farm-specific extraction.

The pipeline is:

1. Take the farm polygon in EPSG:4326 and transform it into the raster's
   own projected CRS.
2. Compute the pixel window that covers it, from the transform the provider
   published with the asset. The raster is never opened to work this out.
3. Read only that window, over HTTP range requests.
4. Apply the provider's own quality layer, so cloudy pixels are excluded
   rather than averaged in.
5. Compute each index **on its own native grid**, and record that grid.
6. Summarise the valid farm-intersecting pixels.

A 10 m index and a 20 m index stay separate. They are never resampled into
one another and presented as the same measurement.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Sequence

import numpy as np
from rasterio.transform import Affine
from shapely.geometry import shape
from shapely.geometry.base import BaseGeometry
from shapely.ops import transform as shapely_transform

from app.core.errors import ProviderError
from app.geography import crs as crs_policy
from app.satellite import asset_access, band_registry, indices as index_module
from app.satellite.base import (
    Acquisition,
    BandSpec,
    BandValues,
    ExtractionResult,
    IndexValues,
    RasterWindow,
    Statistics,
)
from app.satellite.quality import build_quality_mask

PROCESSING_VERSION = "farms-geospatial-1"

#: The quality layer of each collection, when it has one.
QUALITY_ASSETS = {"sentinel-2-l2a": "SCL", "landsat-c2-l2": "cloud_qa"}


@dataclass
class BandPlan:
    """A band and the window that will be read for it."""

    spec: BandSpec
    window: Any
    transform: Affine
    width: int
    height: int
    epsg: int | None


def _asset_transform(acquisition: Acquisition, key: str) -> Affine | None:
    """The affine transform the provider published for an asset."""
    meta = acquisition.asset_meta.get(key) or {}
    transform = meta.get("transform")
    if not transform:
        return None
    try:
        # STAC's proj:transform is in GDAL order, which matches Affine's.
        return Affine(*[float(v) for v in transform][:6])
    except (TypeError, ValueError):
        return None


def _asset_shape(acquisition: Acquisition, key: str) -> tuple[int, int] | None:
    meta = acquisition.asset_meta.get(key) or {}
    shape_meta = meta.get("shape")
    if not shape_meta or len(shape_meta) < 2:
        return None
    return int(shape_meta[0]), int(shape_meta[1])


def plan_bands(
    acquisition: Acquisition,
    geometry: BaseGeometry,
    common_names: Sequence[str],
) -> list[BandPlan]:
    """Plan the windowed reads for the bands an index needs.

    The farm polygon is transformed into each band's own CRS, so the window
    always covers the same piece of ground.
    """
    plans: list[BandPlan] = []
    epsg = acquisition.epsg
    if epsg is None:
        raise ProviderError("The acquisition does not declare a projected CRS.")

    for common_name in common_names:
        spec = band_registry.find_band(acquisition.bands, common_name)
        if spec is None:
            raise ProviderError(f"No {common_name} band is available in this acquisition.")

        transform = _asset_transform(acquisition, spec.key)
        size = _asset_shape(acquisition, spec.key)
        if transform is None or size is None:
            raise ProviderError(
                f"The provider did not publish the georeferencing for {spec.key}."
            )

        projected = crs_policy.transform_geometry(geometry, crs_policy.WGS84, f"EPSG:{epsg}")
        bounds = projected.bounds
        window = asset_access.window_from_bounds(bounds, transform, size[0], size[1])

        plans.append(
            BandPlan(
                spec=spec,
                window=window,
                transform=transform,
                width=size[0],
                height=size[1],
                epsg=epsg,
            )
        )
    return plans


def _to_reflectance(raw: np.ndarray, spec: BandSpec) -> np.ndarray:
    """Convert digital numbers to reflectance, marking NoData as NaN."""
    values = raw.astype("float64") * spec.scale + spec.offset
    if spec.nodata is not None:
        invalid = raw == spec.nodata
        values = np.where(invalid, np.nan, values)
    return np.where(values < 0, np.nan, values)


def _read_band(plan: BandPlan, acquisition: Acquisition) -> np.ndarray:
    href = acquisition.assets.get(plan.spec.key)
    if not href:
        raise ProviderError(f"No readable URL for band {plan.spec.key}.")
    raw = asset_access.safe_read_window(href, plan.window)
    return _to_reflectance(raw, plan.spec)


def _quality_layer(acquisition: Acquisition, plan: BandPlan) -> tuple[np.ndarray | None, str | None]:
    """Read the quality layer for the same window, if the collection has one."""
    key = QUALITY_ASSETS.get(acquisition.collection)
    if key is None or key not in acquisition.assets:
        return None, None

    href = acquisition.assets[key]
    raw = asset_access.safe_read_window(href, plan.window)
    return raw, key


def _build_quality_mask(
    acquisition: Acquisition, plans: list[BandPlan]
) -> tuple[Any, str | None]:
    """Build the quality mask over the reference grid."""
    if not plans:
        return None, None
    reference = plans[0]
    raw, key = _quality_layer(acquisition, reference)
    if raw is None:
        return None, None
    return build_quality_mask(raw, key), key


def _statistics(
    values: np.ndarray,
    valid: np.ndarray,
    cloud: np.ndarray | None,
) -> Statistics:
    """Summarise the valid pixels."""
    usable = values[valid]
    usable = usable[np.isfinite(usable)]
    total = int(values.size)
    invalid = total - int(usable.size)

    if usable.size == 0:
        return Statistics(count=0, invalid_count=invalid)

    percentiles = {
        "p10": float(np.percentile(usable, 10)),
        "p25": float(np.percentile(usable, 25)),
        "p75": float(np.percentile(usable, 75)),
        "p90": float(np.percentile(usable, 90)),
    }
    cloud_pct = None
    if cloud is not None:
        cloud_pct = round(float(cloud.sum()) / total * 100.0, 3) if total else None

    return Statistics(
        count=int(usable.size),
        invalid_count=invalid,
        min=float(usable.min()),
        max=float(usable.max()),
        mean=float(usable.mean()),
        std=float(usable.std()),
        median=float(np.median(usable)),
        percentiles={k: round(v, 6) for k, v in percentiles.items()},
        coverage_pct=round(usable.size / total * 100.0, 3) if total else None,
        cloud_pct=cloud_pct,
    )


def _pixel_inclusion_mask(
    geometry: BaseGeometry,
    plan: BandPlan,
    grid_shape: tuple[int, int],
) -> np.ndarray:
    """Which pixels of a window fall inside the farm.

    The pixel centre is tested against the farm polygon. The centres are
    derived from the raster's own affine transform, never invented.
    """
    import shapely
    from shapely import points

    cols, rows = grid_shape
    transform = plan.transform

    col_indices = plan.window.col_off + np.arange(cols)
    row_indices = plan.window.row_off + np.arange(rows)
    col_grid, row_grid = np.meshgrid(col_indices, row_indices)

    xs = transform.a * col_grid + transform.b * row_grid + transform.c
    ys = transform.d * col_grid + transform.e * row_grid + transform.f

    lngs, lats = crs_policy.transform_points(
        xs.ravel(), ys.ravel(), f"EPSG:{plan.epsg}", crs_policy.WGS84
    )
    centres = points(np.column_stack([lngs, lats]))
    return shapely.covers(geometry, centres).reshape(grid_shape)


def extract(
    acquisition: Acquisition,
    geometry: BaseGeometry,
    *,
    index_names: Sequence[str] | None = None,
) -> ExtractionResult:
    """Extract farm-specific values from an acquisition.

    ``geometry`` is the farm polygon in EPSG:4326.
    """
    registry = acquisition.bands
    if not registry:
        raise ProviderError("The acquisition has no usable band metadata.")

    definitions = index_module.available_indices(
        [spec.common_name for spec in registry.values()]
    )
    if index_names:
        wanted = set(index_names)
        definitions = [d for d in definitions if d.name in wanted]
    if not definitions:
        raise ProviderError("No index can be computed from the available bands.")

    # Group the indices by the bands they need, so each band is read once.
    needed_common_names: list[str] = []
    for definition in definitions:
        for name in definition.required_bands:
            if name not in needed_common_names:
                needed_common_names.append(name)

    plans = plan_bands(acquisition, geometry, needed_common_names)
    quality_mask, quality_source = _build_quality_mask(acquisition, plans)

    band_values: dict[str, BandValues] = {}
    for plan in plans:
        reflectance = _read_band(plan, acquisition)
        band_values[plan.spec.key] = BandValues(
            key=plan.spec.key,
            spec=plan.spec,
            values=index_module.round_values(reflectance),
            width=reflectance.shape[1],
            height=reflectance.shape[0],
            window=RasterWindow(
                col_off=int(plan.window.col_off),
                row_off=int(plan.window.row_off),
                width=int(plan.window.width),
                height=int(plan.window.height),
                transform=tuple(plan.transform)[:6],
                epsg=plan.epsg,
            ),
            valid_count=int(np.isfinite(reflectance).sum()),
        )

    computed_indices: dict[str, IndexValues] = {}
    statistics: dict[str, Statistics] = {}

    for definition in definitions:
        specs = band_registry.resolve_bands(registry, definition.required_bands)
        if specs is None:
            continue

        resolutions = {spec.resolution_m for spec in specs}
        if len(resolutions) > 1:
            # An index is only computed when its bands share a native grid.
            # Mixing resolutions would misrepresent the measurement.
            continue

        arrays = []
        for spec in specs:
            plan = next(p for p in plans if p.spec.key == spec.key)
            raw = asset_access.safe_read_window(acquisition.assets[spec.key], plan.window)
            arrays.append(_to_reflectance(raw, spec))

        if len({a.shape for a in arrays}) > 1:
            continue

        stack = np.stack(arrays)
        band_arrays = {
            name: stack[i] for i, name in enumerate(definition.required_bands)
        }
        result = index_module.compute_index(definition, band_arrays)
        if result is None:
            continue

        grid_shape = result.shape

        # Only the pixels whose centre lies inside the farm are counted.
        plan = next(p for p in plans if p.spec.key == specs[0].key)
        inside_farm = _pixel_inclusion_mask(geometry, plan, grid_shape)

        valid = np.isfinite(result) & inside_farm
        if quality_mask is not None and quality_mask.valid.shape == grid_shape:
            valid = valid & quality_mask.valid
        cloud = quality_mask.cloud if quality_mask is not None else None

        computed_indices[definition.name] = IndexValues(
            name=definition.name,
            values=index_module.round_values(result),
            width=grid_shape[1],
            height=grid_shape[0],
            source_bands=definition.required_bands,
            resolution_m=specs[0].resolution_m,
        )
        statistics[definition.name] = _statistics(result, valid, cloud)

    if not computed_indices:
        raise ProviderError("No index could be computed from the available bands.")

    reference = plans[0]
    total_pixels = int(reference.window.width * reference.window.height)

    included = 0
    for statistics_value in statistics.values():
        included = max(included, statistics_value.count)

    return ExtractionResult(
        acquisition=acquisition,
        window=RasterWindow(
            col_off=int(reference.window.col_off),
            row_off=int(reference.window.row_off),
            width=int(reference.window.width),
            height=int(reference.window.height),
            transform=tuple(reference.transform)[:6],
            epsg=reference.epsg,
        ),
        bands=band_values,
        indices=computed_indices,
        statistics=statistics,
        cloud_mask=(
            [bool(v) for v in quality_mask.cloud.ravel()]
            if quality_mask is not None
            else None
        ),
        pixel_count=total_pixels,
        included_pixel_count=included,
        processing_version=PROCESSING_VERSION,
    )


def observation_metadata(result: ExtractionResult) -> dict[str, Any]:
    """The provenance of one extraction."""
    acquisition = result.acquisition
    return {
        "acquisition_id": acquisition.id,
        "collection": acquisition.collection,
        "datetime": acquisition.datetime.isoformat(),
        "platform": acquisition.platform,
        "instrument": acquisition.instrument,
        "cloud_cover_pct": acquisition.cloud_cover,
        "epsg": acquisition.epsg,
        "sun_elevation": acquisition.sun_elevation,
        "processing_baseline": acquisition.processing_baseline,
        "processing_version": result.processing_version,
        "pixel_inclusion_policy": "pixel-centre-within-polygon",
        "indices": sorted(result.indices),
        "bands_used": sorted(band.key for band in result.bands.values()),
        "window": result.window.as_dict(),
    }
