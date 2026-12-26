"""Provider-neutral types for the satellite domain.

The agricultural analytics and the database never see a provider. They work
with the dataclasses defined here, which the provider adapter produces.
"""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass, field
from typing import Any, Protocol, runtime_checkable


@dataclass(frozen=True)
class BandSpec:
    """A single band of a satellite product.

    Every field comes from the provider's own STAC metadata. Nothing about a
    band's scaling is hardcoded, because Sentinel-2 and Landsat scale their
    digital numbers differently and a wrong scale silently corrupts every
    measurement.
    """

    key: str
    """The provider's asset key, e.g. ``B04`` or ``red``."""

    common_name: str
    """The optical common name, e.g. ``red``, ``nir``, ``swir16``."""

    resolution_m: float
    """The band's native ground sample distance."""

    scale: float
    """Reflectance = digital_number * scale + offset."""

    offset: float
    nodata: float | None = None
    dtype: str = "uint16"
    center_wavelength_um: float | None = None
    title: str = ""

    @property
    def is_reflectance(self) -> bool:
        """Whether the band carries surface reflectance rather than a product."""
        return self.common_name in {
            "blue",
            "green",
            "red",
            "nir",
            "nir08",
            "nir09",
            "rededge",
            "swir16",
            "swir22",
            "coastal",
        }


@dataclass(frozen=True)
class Acquisition:
    """A satellite acquisition that covers a farm."""

    id: str
    collection: str
    datetime: dt.datetime
    platform: str
    instrument: str
    epsg: int | None
    bbox: tuple[float, float, float, float]
    cloud_cover: float | None
    footprint: dict[str, Any]
    """GeoJSON polygon of the acquisition's footprint, in EPSG:4326."""

    assets: dict[str, str]
    """Asset key to a readable URL. Signed URLs are never persisted."""

    bands: dict[str, BandSpec]
    """Asset key to its band description."""

    asset_meta: dict[str, dict[str, Any]] = field(default_factory=dict)
    """Per-asset georeferencing: ``transform``, ``shape`` and ``epsg``.

    This is what makes it possible to compute the pixel window of a farm
    without opening the raster at all.
    """

    sun_elevation: float | None = None
    processing_baseline: str | None = None

    @property
    def date(self) -> str:
        return self.datetime.date().isoformat()


@dataclass(frozen=True)
class CollectionInfo:
    """What the catalogue says about a collection."""

    id: str
    title: str
    description: str
    license: str
    gsd: tuple[float, ...]
    band_summaries: tuple[dict[str, Any], ...]
    requires_account: bool = False
    providers: tuple[str, ...] = ()


@dataclass
class RasterWindow:
    """A pixel window in a raster's native grid."""

    col_off: int
    row_off: int
    width: int
    height: int
    transform: tuple[float, ...]
    """The affine transform of the raster, in GDAL order."""

    epsg: int | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "col_off": self.col_off,
            "row_off": self.row_off,
            "width": self.width,
            "height": self.height,
            "transform": list(self.transform),
            "epsg": self.epsg,
        }


@dataclass
class BandValues:
    """Per-pixel values of one band, plus the mask of usable pixels."""

    key: str
    spec: BandSpec
    values: list[float | None]
    """Reflectance per pixel, or ``None`` where the pixel is NoData."""

    width: int
    height: int
    window: RasterWindow
    valid_count: int = 0


@dataclass
class IndexValues:
    """Per-pixel values of one spectral index."""

    name: str
    values: list[float | None]
    width: int
    height: int
    source_bands: tuple[str, ...]
    resolution_m: float


@dataclass
class Statistics:
    """Summary statistics over the valid farm-intersecting pixels."""

    count: int
    invalid_count: int
    min: float | None = None
    max: float | None = None
    mean: float | None = None
    std: float | None = None
    median: float | None = None
    percentiles: dict[str, float] = field(default_factory=dict)
    coverage_pct: float | None = None
    cloud_pct: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "count": self.count,
            "invalid_count": self.invalid_count,
            "min": self.min,
            "max": self.max,
            "mean": self.mean,
            "std": self.std,
            "median": self.median,
            "percentiles": self.percentiles,
            "coverage_pct": self.coverage_pct,
            "cloud_pct": self.cloud_pct,
        }


@dataclass
class ExtractionResult:
    """Everything one extraction produced."""

    acquisition: Acquisition
    window: RasterWindow
    bands: dict[str, BandValues]
    indices: dict[str, IndexValues]
    statistics: dict[str, Statistics]
    cloud_mask: list[bool] | None = None
    """True where the pixel is excluded by the quality mask."""

    pixel_count: int = 0
    included_pixel_count: int = 0
    processing_version: str = "farms-geospatial-1"


@runtime_checkable
class SatelliteProvider(Protocol):
    """The interface every satellite provider implements."""

    def get_collection_metadata(self, collection_id: str) -> CollectionInfo: ...

    def search_acquisitions(
        self,
        geometry: Any,
        *,
        start: dt.datetime | None = None,
        end: dt.datetime | None = None,
        collections: list[str] | None = None,
        max_cloud_cover: float | None = None,
        limit: int = 10,
    ) -> list[Acquisition]: ...

    def get_acquisition_metadata(
        self, collection_id: str, item_id: str
    ) -> Acquisition: ...

    def sign_assets(self, acquisition: Acquisition) -> Acquisition: ...

    def inspect_raster_assets(self, acquisition: Acquisition) -> dict[str, BandSpec]: ...

    def extract_pixel_values(
        self, acquisition: Acquisition, window: RasterWindow
    ) -> dict[str, BandValues]: ...

    def extract_statistics(self, result: ExtractionResult) -> dict[str, Statistics]: ...

    def get_observation_metadata(self, acquisition: Acquisition) -> dict[str, Any]: ...
