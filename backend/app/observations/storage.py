"""Storage for pixel datasets and statistics.

Pixel arrays are stored as Parquet blobs in PostgreSQL for now, behind a
storage adapter. When the farm count grows, the payload moves to object
storage without any schema or call-site change.
"""

from __future__ import annotations

import io
from typing import Any, Protocol

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq


class PixelStore(Protocol):
    """The storage adapter interface."""

    def put(self, key: str, data: bytes, content_type: str) -> str: ...

    def get(self, key: str) -> bytes: ...

    def exists(self, key: str) -> bool: ...


def to_parquet(
    index_name: str,
    values: list[float | None],
    width: int,
    height: int,
) -> bytes:
    """Serialise an index grid to Parquet bytes.

    The stored values include a ``value`` column (null where the pixel is
    invalid) and the pixel's row and column inside the farm's raster window,
    so the original grid can be reconstructed exactly.
    """
    rows = np.arange(height, dtype=np.uint16).repeat(width)
    cols = np.tile(np.arange(width, dtype=np.uint16), height)
    values_array = pa.array(
        [float(v) if v is not None else np.nan for v in values],
        type=pa.float32(),
    )

    table = pa.table(
        {
            "value": values_array,
            "row": pa.array(rows.tolist(), type=pa.uint16()),
            "col": pa.array(cols.tolist(), type=pa.uint16()),
        }
    )

    buffer = io.BytesIO()
    pq.write_table(table, buffer, compression="zstd")
    return buffer.getvalue()


def from_parquet(data: bytes) -> dict[str, list[Any]]:
    """Decode a pixel blob back into a value/row/col mapping."""
    table = pq.read_table(io.BytesIO(data))
    return {name: table.column(name).to_pylist() for name in table.column_names}


class PostgresBlobStore:
    """Store pixel blobs in the ``pixel_datasets`` table."""

    def __init__(self, session) -> None:
        self.session = session

    def put(
        self,
        *,
        farm_id: int,
        boundary_version_id: str,
        acquisition_id: str,
        collection: str,
        platform: str,
        instrument: str,
        band: str | None,
        index_name: str,
        resolution_m: float,
        crs: str,
        transform: list[float],
        width: int,
        height: int,
        nodata: float | None,
        observation_datetime,
        processing_version: str,
        data: bytes,
        valid_count: int,
        invalid_count: int,
        cloud_pct: float | None,
    ) -> str:
        """Insert a pixel dataset and return its identifier."""
        from app.observations.models import PixelDataset

        record = PixelDataset(
            farm_id=farm_id,
            boundary_version_id=boundary_version_id,
            acquisition_id=acquisition_id,
            collection=collection,
            platform=platform,
            instrument=instrument,
            band=band,
            index_name=index_name,
            native_resolution_m=resolution_m,
            crs=crs,
            transform=transform,
            width=width,
            height=height,
            nodata=nodata,
            observation_datetime=observation_datetime,
            processing_version=processing_version,
            payload=data,
            valid_pixel_count=valid_count,
            invalid_pixel_count=invalid_count,
            cloud_pct=cloud_pct,
        )
        self.session.add(record)
        self.session.flush()
        return str(record.id)

    def get(self, dataset_id: str) -> bytes | None:
        from app.observations.models import PixelDataset

        record = self.session.get(PixelDataset, dataset_id)
        if record is None:
            return None
        return record.payload

    def exists(self, dataset_id: str) -> bool:
        return self.get(dataset_id) is not None
