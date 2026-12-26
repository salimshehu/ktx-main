"""Remote raster access.

Band rasters are cloud-optimised GeoTIFFs. They are opened over HTTP range
requests, so only the byte ranges covering the farm's own window are
transferred. A scene is never downloaded.

The ``/vsicurl/`` driver is used with the provider's signed URL, which
carries its own SAS token, so no storage account has to be configured.
"""

from __future__ import annotations

import os
from contextlib import contextmanager
from typing import Any

import numpy as np
import rasterio
from rasterio.errors import RasterioIOError
from rasterio.transform import rowcol
from rasterio.windows import Window

#: GDAL options that make remote COG reads behave: no directory listing, no
#: extension guessing, and merged range requests.
REMOTE_GDAL_OPTIONS = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif",
    "GDAL_HTTP_MULTIRANGE": "YES",
    "GDAL_HTTP_MERGE_CONSECUTIVE_RANGES": "YES",
    "GDAL_HTTP_TIMEOUT": "60",
    "VSI_CACHE": "TRUE",
    "VSI_CACHE_SIZE": "50000000",
}


def configure_gdal(extra: dict[str, str] | None = None) -> None:
    """Set the GDAL options remote reads need."""
    options = dict(REMOTE_GDAL_OPTIONS)
    options.update(extra or {})
    for key, value in options.items():
        os.environ.setdefault(key, str(value))


@contextmanager
def _rasterio_env(extra: dict[str, str] | None = None):
    """Open a rasterio environment with the remote options applied."""
    configure_gdal(extra)
    with rasterio.Env(**{k: str(v) for k, v in REMOTE_GDAL_OPTIONS.items()}):
        yield


def remote_path(href: str) -> str:
    """The GDAL virtual filesystem path for a remote COG."""
    if href.startswith("/vsicurl/") or href.startswith("/vsiaz/"):
        return href
    return f"/vsicurl/{href}"


@contextmanager
def open_remote_raster(href: str, timeout: int = 60):
    """Open a remote COG for reading."""
    with _rasterio_env({"GDAL_HTTP_TIMEOUT": str(timeout)}):
        dataset = rasterio.open(remote_path(href))
        try:
            yield dataset
        finally:
            dataset.close()


def read_window(href: str, window: Window) -> np.ndarray:
    """Read one band window from a remote COG as raw digital numbers."""
    with open_remote_raster(href) as dataset:
        return dataset.read(1, window=window)


def raster_metadata(href: str) -> dict[str, Any]:
    """Read the georeferencing of a remote COG without reading any pixels."""
    with open_remote_raster(href) as dataset:
        return {
            "width": dataset.width,
            "height": dataset.height,
            "crs": dataset.crs.to_epsg() if dataset.crs else None,
            "transform": tuple(dataset.transform)[:6],
            "res": dataset.res,
            "nodata": dataset.nodata,
            "dtype": dataset.dtypes[0],
        }


def window_from_bounds(
    bounds: tuple[float, float, float, float],
    transform: Any,
    width: int,
    height: int,
) -> Window:
    """The pixel window covering a bounding box in a raster's own grid.

    ``bounds`` is (min_x, min_y, max_x, max_y) in the raster's CRS.
    ``rowcol`` returns (row, column), not (column, row).
    """
    min_x, min_y, max_x, max_y = bounds
    row_min, col_min = rowcol(transform, min_x, max_y)
    row_max, col_max = rowcol(transform, max_x, min_y)

    col_off = max(0, int(min(col_min, col_max)))
    row_off = max(0, int(min(row_min, row_max)))
    col_end = min(width, int(max(col_min, col_max)) + 1)
    row_end = min(height, int(max(row_min, row_max)) + 1)

    window_width = max(1, col_end - col_off)
    window_height = max(1, row_end - row_off)
    return Window(col_off, row_off, window_width, window_height)


class RemoteRasterUnavailable(RuntimeError):
    """Raised when a remote raster could not be opened or read."""


def safe_read_window(href: str, window: Window) -> np.ndarray:
    """Read a window, turning any raster failure into a clear error."""
    try:
        return read_window(href, window)
    except (RasterioIOError, OSError) as exc:
        raise RemoteRasterUnavailable(f"Could not read {href}: {exc}") from exc
