"""Quality masking.

Satellite products carry their own classification layers. Sentinel-2 publishes
``SCL`` with twelve documented classes; Landsat publishes ``cloud_qa`` with
cloud, cloud shadow, snow and water bitfields. Using them means a cloudy
pixel is excluded rather than averaged into the farm's statistics.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

#: Sentinel-2 Scene Classification Layer classes that make a pixel unusable.
SCL_EXCLUDED = {
    0: "no_data",
    1: "saturated_or_defective",
    3: "cloud_shadows",
    8: "cloud_medium_probability",
    9: "cloud_high_probability",
    10: "thin_cirrus",
    11: "snow",
}

#: SCL classes that indicate water rather than vegetation.
SCL_WATER = {6: "water"}

#: Landsat Collection 2 ``cloud_qa`` bitfields, from the STAC classification
#: extension: bit 1 cloud, bit 2 cloud shadow, bit 4 snow, bit 5 water.
LANDSAT_CLOUD_QA_BITS = {"cloud": 1, "cloud_shadow": 2, "snow": 4, "water": 5}


@dataclass(frozen=True)
class QualityMask:
    """Which pixels are usable, and why the others are not."""

    valid: np.ndarray
    """True where the pixel may be used for statistics."""

    cloud: np.ndarray
    """True where the pixel is cloudy, shadowed, snowy or otherwise unusable."""

    source: str
    """The quality layer the mask came from."""

    counts: dict[str, int]

    @property
    def valid_count(self) -> int:
        return int(self.valid.sum())

    @property
    def cloud_count(self) -> int:
        return int(self.cloud.sum())

    def cloud_pct(self) -> float | None:
        total = int(self.valid.size)
        if total == 0:
            return None
        return round(self.cloud_count / total * 100.0, 3)


def _mask_from_scl(values: np.ndarray) -> QualityMask:
    valid = np.ones(values.shape, dtype=bool)
    cloud = np.zeros(values.shape, dtype=bool)
    counts: dict[str, int] = {}

    for code, name in SCL_EXCLUDED.items():
        hit = values == code
        count = int(hit.sum())
        if count:
            counts[name] = count
            cloud |= hit
            valid &= ~hit

    for code, name in SCL_WATER.items():
        hit = values == code
        count = int(hit.sum())
        if count:
            counts[name] = count
            # Water is a real observation, but it is not vegetation, so it is
            # kept out of the vegetation statistics and reported separately.
            valid &= ~hit

    return QualityMask(valid=valid, cloud=cloud, source="scl", counts=counts)


def _mask_from_landsat_cloud_qa(values: np.ndarray) -> QualityMask:
    valid = np.ones(values.shape, dtype=bool)
    cloud = np.zeros(values.shape, dtype=bool)
    counts: dict[str, int] = {}

    for name, bit in LANDSAT_CLOUD_QA_BITS.items():
        hit = (values & (1 << bit)) != 0
        count = int(hit.sum())
        if count:
            counts[name] = count
            cloud |= hit
            valid &= ~hit

    return QualityMask(valid=valid, cloud=cloud, source="cloud_qa", counts=counts)


def build_quality_mask(values: np.ndarray, source: str | None) -> QualityMask | None:
    """Build a quality mask from a classification band.

    ``source`` is the asset key of the quality layer. ``None`` means no quality
    layer is available, in which case the caller must not pretend the pixels
    are cloud-free.
    """
    if values is None or source is None:
        return None
    if source.upper() == "SCL":
        return _mask_from_scl(values)
    if source.lower() == "cloud_qa":
        return _mask_from_landsat_cloud_qa(values)
    return None
