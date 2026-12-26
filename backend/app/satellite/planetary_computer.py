"""The Microsoft Planetary Computer provider adapter.

Discovery goes through the public STAC catalogue; assets are opened over
HTTP range requests, so a scene is never downloaded to the application
server. Only the farm's own window is read.
"""

from __future__ import annotations

import datetime as dt
from typing import Any

from pystac_client import Client
from shapely.geometry import shape
from shapely.geometry.base import BaseGeometry

from app.core.config import get_settings
from app.core.errors import ProviderError
from app.satellite import band_registry
from app.satellite.base import (
    Acquisition,
    BandValues,
    CollectionInfo,
    ExtractionResult,
    RasterWindow,
    Statistics,
)

#: The catalogue's own identifier for each supported collection.
COLLECTION_IDS = ("sentinel-2-l2a", "landsat-c2-l2")

#: Collections that need a Planetary Computer account.
ACCOUNT_REQUIRED = ("sentinel-1-rtc",)

_epsg_from_proj_code = None


def _as_iterable(value) -> list:
    """Turn a STAC summary field into a list."""
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        return list(value)
    return [value]


def _summary_dict(collection) -> dict:
    """The collection's summary fields as a plain dict.

    pystac exposes them as a ``Summaries`` object whose ``properties`` is the
    dict; older versions simply keep them in ``extra_fields``.
    """
    summary_obj = getattr(collection, "summaries", None)
    if isinstance(summary_obj, dict):
        return summary_obj
    properties = getattr(summary_obj, "properties", None)
    if isinstance(properties, dict):
        return properties
    return dict(collection.extra_fields.get("summaries", {}) or {})


def _parse_epsg(value: Any) -> int | None:
    """Turn ``EPSG:32632`` into ``32632``."""
    if value is None:
        return None
    text = str(value)
    if text.upper().startswith("EPSG:"):
        text = text.split(":", 1)[1]
    try:
        return int(text)
    except ValueError:
        return None


def _asset_metadata(asset: Any) -> dict[str, Any]:
    """The georeferencing the provider published for an asset."""
    extra = getattr(asset, "extra_fields", {}) or {}
    transform = extra.get("proj:transform")
    shape_meta = extra.get("proj:shape")
    return {
        "transform": list(transform) if transform else None,
        "shape": list(shape_meta) if shape_meta else None,
        "epsg": _parse_epsg(extra.get("proj:epsg")),
        "gsd": extra.get("gsd"),
    }


class PlanetaryComputerProvider:
    """Satellite data from the Microsoft Planetary Computer."""

    def __init__(self, stac_url: str | None = None) -> None:
        settings = get_settings()
        self.stac_url = stac_url or settings.planetary_computer_stac_url
        self._catalog: Client | None = None

    @property
    def catalog(self) -> Client:
        """The STAC client, with a bounded request timeout.

        An unbounded timeout here is what turns a slow catalogue into a hung
        worker, so every request is wrapped in the configured upper bound.
        """
        if self._catalog is None:
            timeout = get_settings().stac_timeout_seconds
            self._catalog = Client.open(self.stac_url, timeout=timeout)
        return self._catalog

    # ------------------------------------------------------------------
    # Catalogue
    # ------------------------------------------------------------------
    def get_collection_metadata(self, collection_id: str) -> CollectionInfo:
        """What the catalogue says about a collection."""
        try:
            collection = self.catalog.get_collection(collection_id)
        except Exception as exc:  # noqa: BLE001 - provider errors are reported
            raise ProviderError(
                f"Could not read collection {collection_id}: {exc}"
            ) from exc

        summary = _summary_dict(collection)
        providers = getattr(collection, "providers", []) or []

        return CollectionInfo(
            id=collection_id,
            title=str(getattr(collection, "title", "") or ""),
            description=str(getattr(collection, "description", "") or ""),
            license=str(collection.extra_fields.get("license", "") or ""),
            gsd=tuple(float(g) for g in _as_iterable(summary.get("gsd"))),
            band_summaries=tuple(_as_iterable(summary.get("eo:bands"))),
            requires_account=collection_id in ACCOUNT_REQUIRED,
            providers=tuple(str(p.name) for p in providers),
        )

    def list_collections(self) -> list[str]:
        """The collection identifiers the catalogue publishes."""
        return [c.id for c in self.catalog.get_collections()]

    # ------------------------------------------------------------------
    # Discovery
    # ------------------------------------------------------------------
    def search_acquisitions(
        self,
        geometry: BaseGeometry,
        *,
        start: dt.datetime | None = None,
        end: dt.datetime | None = None,
        collections: list[str] | None = None,
        max_cloud_cover: float | None = None,
        limit: int = 10,
    ) -> list[Acquisition]:
        """Find acquisitions whose footprint intersects a farm."""
        wanted = collections or list(COLLECTION_IDS)
        for collection_id in wanted:
            if collection_id in ACCOUNT_REQUIRED:
                raise ProviderError(
                    f"{collection_id} requires a Planetary Computer account, which is "
                    "not configured. Set PC_SDK_SUBSCRIPTION_KEY or PC_SDK_SAS_URL."
                )

        query = None
        if max_cloud_cover is not None:
            query = {"eo:cloud_cover": {"lt": max_cloud_cover}}

        datetime_range = None
        if start and end:
            datetime_range = f"{start.isoformat()}/{end.isoformat()}"
        elif start:
            datetime_range = f"{start.isoformat()}/.."
        elif end:
            datetime_range = f"../{end.isoformat()}"

        try:
            search = self.catalog.search(
                collections=wanted,
                intersects=geometry.__geo_interface__,
                datetime=datetime_range,
                query=query,
                limit=limit,
            )
            items = list(search.items())
        except Exception as exc:  # noqa: BLE001
            raise ProviderError(f"The catalogue search failed: {exc}") from exc

        return [self._to_acquisition(item) for item in items]

    def get_acquisition_metadata(
        self, collection_id: str, item_id: str
    ) -> Acquisition:
        """One acquisition by identifier."""
        try:
            item = self.catalog.get_collection(collection_id).get_item(item_id)
        except Exception as exc:  # noqa: BLE001
            raise ProviderError(
                f"Could not read acquisition {item_id}: {exc}"
            ) from exc
        return self._to_acquisition(item)

    def _to_acquisition(self, item: Any) -> Acquisition:
        """Convert a STAC item into an acquisition."""
        properties = dict(item.properties or {})
        assets = dict(item.assets or {})

        item_epsg = _parse_epsg(properties.get("proj:code") or properties.get("proj:epsg"))

        asset_meta: dict[str, dict[str, Any]] = {}
        bands: dict[str, BandSpec] = {}
        hrefs: dict[str, str] = {}
        for key, asset in assets.items():
            href = getattr(asset, "href", None)
            if not href:
                continue
            hrefs[key] = href
            meta = _asset_metadata(asset)
            if item_epsg and not meta.get("epsg"):
                meta["epsg"] = item_epsg
            asset_meta[key] = meta
            spec = band_registry.build_band_spec(key, asset)
            if spec is not None:
                bands[key] = spec

        footprint = item.geometry
        bbox = tuple(item.bbox) if item.bbox else (0.0, 0.0, 0.0, 0.0)

        observed = properties.get("datetime") or properties.get("start_datetime")
        observed_at = (
            dt.datetime.fromisoformat(str(observed).replace("Z", "+00:00"))
            if observed
            else dt.datetime.now(dt.timezone.utc)
        )

        return Acquisition(
            id=str(item.id),
            collection=str(item.collection_id),
            datetime=observed_at,
            platform=str(properties.get("platform", "") or ""),
            instrument=str(", ".join(properties.get("instruments", []) or [])),
            epsg=item_epsg,
            bbox=bbox,  # type: ignore[arg-type]
            cloud_cover=properties.get("eo:cloud_cover"),
            footprint=footprint,
            assets=hrefs,
            bands=bands,
            asset_meta=asset_meta,
            sun_elevation=properties.get("view:sun_elevation"),
            processing_baseline=properties.get("s2:processing_baseline"),
        )

    # ------------------------------------------------------------------
    # Access
    # ------------------------------------------------------------------
    def sign_assets(self, acquisition: Acquisition) -> Acquisition:
        """Return a copy of an acquisition with readable asset URLs.

        Signed URLs expire, so they are produced per request and never
        persisted.
        """
        import planetary_computer as pc

        try:
            signed = pc.sign_url
            assets = {key: signed(href) for key, href in acquisition.assets.items()}
        except Exception as exc:  # noqa: BLE001
            raise ProviderError(f"Could not sign the asset URLs: {exc}") from exc

        return Acquisition(
            id=acquisition.id,
            collection=acquisition.collection,
            datetime=acquisition.datetime,
            platform=acquisition.platform,
            instrument=acquisition.instrument,
            epsg=acquisition.epsg,
            bbox=acquisition.bbox,
            cloud_cover=acquisition.cloud_cover,
            footprint=acquisition.footprint,
            assets=assets,
            bands=acquisition.bands,
            asset_meta=acquisition.asset_meta,
            sun_elevation=acquisition.sun_elevation,
            processing_baseline=acquisition.processing_baseline,
        )

    def inspect_raster_assets(self, acquisition: Acquisition) -> dict[str, BandSpec]:
        """The band descriptions of an acquisition."""
        return dict(acquisition.bands)

    def extract_pixel_values(
        self, acquisition: Acquisition, window: RasterWindow
    ) -> dict[str, BandValues]:
        """Read the given window from every band of an acquisition."""
        from app.satellite import asset_access

        values: dict[str, BandValues] = {}
        for key, spec in acquisition.bands.items():
            href = acquisition.assets.get(key)
            if not href:
                continue
            raw = asset_access.safe_read_window(href, _as_window(window))
            reflectance = raw.astype("float64") * spec.scale + spec.offset
            if spec.nodata is not None:
                reflectance = reflectance[raw != spec.nodata]
            values[key] = BandValues(
                key=key,
                spec=spec,
                values=[float(v) for v in reflectance.ravel()],
                width=int(window.width),
                height=int(window.height),
                window=window,
                valid_count=int(reflectance.size),
            )
        return values

    def extract_statistics(self, result: ExtractionResult) -> dict[str, Statistics]:
        """The statistics of an extraction."""
        return dict(result.statistics)

    def get_observation_metadata(self, acquisition: Acquisition) -> dict[str, Any]:
        """The provenance of an acquisition."""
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
        }


def _as_window(window: RasterWindow):
    """A rasterio Window from a RasterWindow description."""
    from rasterio.windows import Window

    return Window(window.col_off, window.row_off, window.width, window.height)


def footprint_geometry(acquisition: Acquisition) -> BaseGeometry:
    """The acquisition's footprint as a Shapely geometry."""
    return shape(acquisition.footprint)
