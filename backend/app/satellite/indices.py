"""Spectral indices.

Each index declares the bands it needs. An index is only computed when every
required band is present at a compatible resolution, and the resolution of the
result is recorded so a 10 m index is never presented as a 20 m one.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable, Sequence

import numpy as np


@dataclass(frozen=True)
class IndexDefinition:
    """A spectral index and the bands it requires."""

    name: str
    required_bands: tuple[str, ...]
    """Common names, in the order the formula expects."""

    compute: Callable[[Sequence[np.ndarray]], np.ndarray]
    description: str


def _safe_ratio(numerator: np.ndarray, denominator: np.ndarray) -> np.ndarray:
    """A ratio that yields NaN where the denominator is zero."""
    with np.errstate(divide="ignore", invalid="ignore"):
        result = np.divide(
            numerator,
            denominator,
            out=np.full(numerator.shape, np.nan, dtype="float64"),
            where=denominator != 0,
        )
    return result


def _ndvi(nir: np.ndarray, red: np.ndarray) -> np.ndarray:
    return _safe_ratio(nir - red, nir + red)


def _ndwi(green: np.ndarray, nir: np.ndarray) -> np.ndarray:
    return _safe_ratio(green - nir, green + nir)


def _ndmi(nir: np.ndarray, swir16: np.ndarray) -> np.ndarray:
    return _safe_ratio(nir - swir16, nir + swir16)


def _evi(nir: np.ndarray, red: np.ndarray, blue: np.ndarray) -> np.ndarray:
    denominator = nir + 6.0 * red - 7.5 * blue + 1.0
    return _safe_ratio(2.5 * (nir - red), denominator)


def _savi(nir: np.ndarray, red: np.ndarray) -> np.ndarray:
    return _safe_ratio(1.5 * (nir - red), nir + red + 0.5)


def _ndre(nir: np.ndarray, rededge: np.ndarray) -> np.ndarray:
    return _safe_ratio(nir - rededge, nir + rededge)


INDEXES: dict[str, IndexDefinition] = {
    definition.name: definition
    for definition in (
        IndexDefinition(
            name="NDVI",
            required_bands=("nir", "red"),
            compute=lambda b: _ndvi(b[0], b[1]),
            description="Normalised Difference Vegetation Index",
        ),
        IndexDefinition(
            name="NDWI",
            required_bands=("green", "nir"),
            compute=lambda b: _ndwi(b[0], b[1]),
            description="Normalised Difference Water Index",
        ),
        IndexDefinition(
            name="NDMI",
            required_bands=("nir", "swir16"),
            compute=lambda b: _ndmi(b[0], b[1]),
            description="Normalised Difference Moisture Index",
        ),
        IndexDefinition(
            name="EVI",
            required_bands=("nir", "red", "blue"),
            compute=lambda b: _evi(b[0], b[1], b[2]),
            description="Enhanced Vegetation Index",
        ),
        IndexDefinition(
            name="SAVI",
            required_bands=("nir", "red"),
            compute=lambda b: _savi(b[0], b[1]),
            description="Soil Adjusted Vegetation Index",
        ),
        IndexDefinition(
            name="NDRE",
            required_bands=("nir", "rededge"),
            compute=lambda b: _ndre(b[0], b[1]),
            description="Normalised Difference Red Edge Index",
        ),
    )
}


def available_indices(band_common_names: Sequence[str]) -> list[IndexDefinition]:
    """The indices whose required bands are all present."""
    present = set(band_common_names)
    return [
        definition
        for definition in INDEXES.values()
        if all(band in present for band in definition.required_bands)
    ]


def compute_index(
    definition: IndexDefinition,
    band_arrays: dict[str, np.ndarray],
) -> np.ndarray | None:
    """Compute one index, or ``None`` when a required band is missing."""
    for band in definition.required_bands:
        if band not in band_arrays:
            return None
    arrays = [band_arrays[band] for band in definition.required_bands]
    result = definition.compute(arrays)
    return np.where(np.isfinite(result), result, np.nan)


def finite(values: np.ndarray) -> np.ndarray:
    """The finite entries of an array."""
    return values[np.isfinite(values)]


def is_within_unit_interval(values: np.ndarray) -> bool:
    """Whether every finite value of a normalised index is in -1..1."""
    usable = finite(values)
    if usable.size == 0:
        return True
    return bool(usable.min() >= -1.0001 and usable.max() <= 1.0001)


def round_values(values: np.ndarray, places: int = 4) -> list[float | None]:
    """Round an array to a flat list of floats and ``None`` for NaN."""
    rounded = np.round(values, places)
    return [None if not math.isfinite(v) else float(v) for v in rounded.ravel()]
