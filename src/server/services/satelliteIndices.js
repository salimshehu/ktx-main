import { latLngToUtm, utmToLatLng, utmZoneForLongitude } from '../../shared/utm.js';

/**
 * Sentinel-2 L2A surface reflectance over a farm boundary.
 *
 * The indices are computed from the actual band rasters published by Element84
 * Earth Search (cloud-optimized GeoTIFFs), not from a cloud-cover heuristic:
 * a window of each band is read over the farm centroid, converted to
 * reflectance, and combined into NDVI / NDRE / NDWI.
 *
 * Rasters are served as 1024x1024 tiles, so a window read costs roughly one
 * tile per band. Band reads run concurrently behind a shared deadline and the
 * provenance of every index is recorded, so a slow link degrades to fewer
 * measured bands rather than to silently invented numbers.
 */

export const DEFAULT_WINDOW_METERS = 640;
export const DEFAULT_SAMPLE_DEADLINE_MS = 120000;

const REFLECTANCE_FLOOR = 0;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round2(value) {
  return Number(Number(value).toFixed(2));
}

/**
 * NDVI, NDRE and NDWI from mean band reflectance.
 *
 * NDVI = (NIR - RED) / (NIR + RED)
 * NDRE = (NIR - REDEDGE) / (NIR + REDEDGE)
 * NDWI = (GREEN - NIR) / (GREEN + NIR)
 */
export function computeIndicesFromBands({ red, nir, rededge, green }) {
  const redV = Number(red);
  const nirV = Number(nir);
  const rededgeV = Number(rededge);
  const greenV = Number(green);

  if (![redV, nirV, rededgeV, greenV].every(Number.isFinite)) {
    throw new Error('All four band reflectances are required to compute indices');
  }

  const ratio = (a, b) => (Math.abs(a + b) < 1e-9 ? 0 : (a - b) / (a + b));

  const ndvi = clamp(ratio(nirV, redV), -1, 1);
  const ndre = clamp(ratio(nirV, rededgeV), -1, 1);
  const ndwi = clamp(ratio(greenV, nirV), -1, 1);

  return {
    ndvi: round2(ndvi),
    ndre: round2(ndre),
    ndwi: round2(ndwi),
    health_label: ndvi >= 0.72 ? 'Healthy' : ndvi >= 0.55 ? 'Moderate' : 'Stressed',
  };
}

async function openBand(href, signal) {
  const { fromUrl } = await import('geotiff');
  const tiff = await fromUrl(href, {}, signal);
  return tiff.getImage();
}

/**
 * Read a pixel window from one band in its native grid.
 * Returns raw digital numbers plus the window's pixel dimensions.
 */
async function readBandWindow(band, { x0, y0, x1, y1, signal }) {
  if (!band?.href) return null;

  const image = await openBand(band.href, signal);
  const width = image.getWidth();
  const height = image.getHeight();

  const cx0 = Math.max(0, Math.min(width, x0));
  const cy0 = Math.max(0, Math.min(height, y0));
  const cx1 = Math.max(0, Math.min(width, x1));
  const cy1 = Math.max(0, Math.min(height, y1));
  if (cx1 - cx0 < 1 || cy1 - cy0 < 1) return null;

  const rasters = await image.readRasters({ window: [cx0, cy0, cx1, cy1], interleave: true, signal });
  const values = Array.isArray(rasters) ? rasters[0] : rasters;
  if (!values || !values.length) return null;

  return {
    values,
    width: cx1 - cx0,
    height: cy1 - cy0,
    scale: Number(band.scale ?? 0.0001),
    offset: Number(band.offset ?? 0),
    nodata: Number(band.nodata ?? 0),
  };
}

/**
 * The pixel window in a band's own grid that covers a square of ground
 * centred on a UTM point.
 */
function bandPixelWindow(image, { easting, northing, windowMeters }) {
  const [originX, originY] = image.getOrigin();
  const [resX, resY] = image.getResolution();
  const absResX = Math.abs(resX) || 1;
  const absResY = Math.abs(resY) || 1;
  const half = windowMeters / 2;

  const xMin = Math.floor((easting - half - originX) / absResX);
  const xMax = Math.ceil((easting + half - originX) / absResX);
  const yMin = Math.floor((originY - (northing + half)) / absResY);
  const yMax = Math.ceil((originY - (northing - half)) / absResY);

  return { x0: xMin, y0: yMin, x1: xMax, y1: yMax };
}

/**
 * Mean surface reflectance of one band over a square window around a UTM point.
 * Returns null when the window falls outside the raster.
 */
async function sampleBandReflectance(band, { easting, northing, windowMeters, signal }) {
  if (!band?.href) return null;

  const image = await openBand(band.href, signal);
  const win = bandPixelWindow(image, { easting, northing, windowMeters });

  const window = await readBandWindow(band, { ...win, signal });
  if (!window) return null;

  const { values, scale, offset, nodata } = window;

  let sum = 0;
  let count = 0;
  for (const raw of values) {
    if (raw === nodata) continue;
    const reflectance = raw * scale + offset;
    if (reflectance < REFLECTANCE_FLOOR) continue;
    sum += reflectance;
    count += 1;
  }

  if (!count) return null;
  return { mean: sum / count, pixels: count };
}

/**
 * Read the red, nir, rededge and green bands over a farm centroid.
 *
 * All four reads run concurrently behind one shared deadline. Bands that
 * arrive are returned as measured; the caller decides how to handle the rest.
 */
export async function sampleSceneBands(
  scene,
  { lat, lng, windowMeters = DEFAULT_WINDOW_METERS, deadlineMs = DEFAULT_SAMPLE_DEADLINE_MS } = {}
) {
  if (!scene?.bands) throw new Error('Scene has no band metadata');

  const zone = utmZoneForLongitude(lng);
  const { easting, northing } = latLngToUtm(lat, lng, zone);

  const bands = scene.bands;
  const wanted = {
    red: bands.red_b04,
    nir: bands.nir_b08,
    rededge: bands.rededge_b05,
    green: bands.green_b03,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deadlineMs);

  const settled = await Promise.all(
    Object.entries(wanted).map(async ([key, band]) => {
      if (!band?.href) return [key, null];
      try {
        const result = await sampleBandReflectance(band, {
          easting,
          northing,
          windowMeters,
          signal: controller.signal,
        });
        return [key, result];
      } catch {
        return [key, null];
      }
    })
  );
  clearTimeout(timer);

  const sampled = Object.fromEntries(settled.filter(([, value]) => value));
  const measured = Object.keys(sampled);

  if (!sampled.red || !sampled.nir) {
    throw new Error(
      `Required bands (red, nir) could not be sampled for this scene (measured: ${measured.join(', ') || 'none'})`
    );
  }

  return {
    reflectances: {
      red: sampled.red.mean,
      nir: sampled.nir.mean,
      green: sampled.green?.mean ?? null,
      rededge: sampled.rededge?.mean ?? null,
    },
    measured_bands: measured,
    pixels: Object.fromEntries(Object.entries(sampled).map(([k, v]) => [k, v.pixels])),
    window_meters: windowMeters,
    utm: { zone, easting, northing },
  };
}

/**
 * Cloud-cover heuristic used only when the band rasters cannot be read.
 * Labeled 'estimated' so the difference is always visible downstream.
 */
export function estimateIndicesFromCloudScene(scene, baselineNdvi = 0.72) {
  const cloudPenalty = Math.min(0.18, ((Number(scene.cloud_cover) || 0) / 100) * 0.25);
  const ndvi = Number(Math.max(0.28, Math.min(0.92, baselineNdvi - cloudPenalty + 0.04)).toFixed(2));
  const ndre = Number(Math.max(0.2, Math.min(0.84, ndvi * 0.78)).toFixed(2));
  const ndwi = Number(Math.max(-0.2, Math.min(0.6, ndvi * 0.45 - 0.08)).toFixed(2));
  const health_label = ndvi >= 0.72 ? 'Healthy' : ndvi >= 0.55 ? 'Moderate' : 'Stressed';
  return { ndvi, ndre, ndwi, health_label };
}

/**
 * Per-pixel index grid over a farm, computed in the cloud from the band
 * rasters. The browser and the analysis engine only ever receive these
 * values - never imagery.
 *
 * Red, nir and green are 10 m; rededge is 20 m and is resampled onto the
 * 10 m grid so every pixel carries a complete set of indices.
 */
export async function sampleSceneIndexGrid(
  scene,
  { lat, lng, windowMeters = DEFAULT_WINDOW_METERS, deadlineMs = DEFAULT_SAMPLE_DEADLINE_MS } = {}
) {
  if (!scene?.bands) throw new Error('Scene has no band metadata');

  const zone = utmZoneForLongitude(lng);
  const { easting, northing } = latLngToUtm(lat, lng, zone);
  const bands = scene.bands;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deadlineMs);

  const load = async (band) => {
    if (!band?.href) return null;
    try {
      const image = await openBand(band.href, controller.signal);
      const win = bandPixelWindow(image, { easting, northing, windowMeters });
      const window = await readBandWindow(band, { ...win, signal: controller.signal });
      if (!window) return null;
      const [resX, resY] = image.getResolution();
      return { ...window, resX: Math.abs(resX), resY: Math.abs(resY) };
    } catch {
      return null;
    }
  };

  const [red, nir, green, rededge] = await Promise.all([
    load(bands.red_b04),
    load(bands.nir_b08),
    load(bands.green_b03),
    load(bands.rededge_b05),
  ]);
  clearTimeout(timer);

  if (!red || !nir || !green) {
    throw new Error('Required bands (red, nir, green) could not be sampled for this scene');
  }

  // The target grid is the finest resolution available.
  const targetRes = Math.min(red.resX, nir.resX, green.resX, rededge?.resX ?? Infinity);
  const cols = red.width;
  const rows = red.height;

  const reflectance = (window) => {
    const out = new Float32Array(window.width * window.height);
    for (let i = 0; i < out.length; i++) {
      const raw = window.values[i];
      out[i] = raw === window.nodata ? Number.NaN : raw * window.scale + window.offset;
    }
    return out;
  };

  const redR = reflectance(red);
  const nirR = reflectance(nir);
  const greenR = reflectance(green);

  // Rededge is coarser, so it is resampled onto the target grid.
  let rededgeR = null;
  if (rededge && rededge.width > 0) {
    const raw = reflectance(rededge);
    const factorX = rededge.width / cols;
    const factorY = rededge.height / rows;
    rededgeR = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      const srcRow = Math.min(rededge.height - 1, Math.floor(r * factorY));
      for (let c = 0; c < cols; c++) {
        const srcCol = Math.min(rededge.width - 1, Math.floor(c * factorX));
        rededgeR[r * cols + c] = raw[srcRow * rededge.width + srcCol];
      }
    }
  }

  const ndvi = new Array(cols * rows);
  const ndre = new Array(cols * rows);
  const ndwi = new Array(cols * rows);

  for (let i = 0; i < cols * rows; i++) {
    const r = redR[i];
    const n = nirR[i];
    const g = greenR[i];
    const e = rededgeR ? rededgeR[i] : Number.NaN;

    if (!Number.isFinite(r) || !Number.isFinite(n) || !Number.isFinite(g)) {
      ndvi[i] = null;
      ndre[i] = null;
      ndwi[i] = null;
      continue;
    }
    const ratio = (a, b) => (Math.abs(a + b) < 1e-9 ? 0 : (a - b) / (a + b));
    ndvi[i] = round2(clamp(ratio(n, r), -1, 1));
    ndwi[i] = round2(clamp(ratio(g, n), -1, 1));
    ndre[i] = Number.isFinite(e) ? round2(clamp(ratio(n, e), -1, 1)) : null;
  }

  const half = windowMeters / 2;
  const northWest = utmToLatLng(easting - half, northing + half, zone, true);
  const southEast = utmToLatLng(easting + half, northing - half, zone, true);

  return {
    width: cols,
    height: rows,
    resolution_m: targetRes,
    window_meters: windowMeters,
    bounds: {
      min_lat: northWest.lat,
      max_lat: southEast.lat,
      min_lng: northWest.lng,
      max_lng: southEast.lng,
    },
    ndvi,
    ndre,
    ndwi,
    scene_id: scene.id,
    captured_at: scene.date || null,
    cloud_cover_pct: scene.cloud_cover ?? null,
    source: 'stac-band-derived',
  };
}

/**
 * Real band math with a labelled fallback. Never silently substitutes the
 * heuristic for a measurement: the returned `source` says which it is, and
 * `measured_bands` says how much was actually measured.
 */
export async function computeSceneIndices(
  scene,
  { lat, lng, windowMeters = DEFAULT_WINDOW_METERS, deadlineMs = DEFAULT_SAMPLE_DEADLINE_MS } = {}
) {
  const estimated = estimateIndicesFromCloudScene(scene);

  try {
    const sampled = await sampleSceneBands(scene, { lat, lng, windowMeters, deadlineMs });
    const hasGreen = Number.isFinite(sampled.reflectances.green);
    const hasRededge = Number.isFinite(sampled.reflectances.rededge);

    const indices = computeIndicesFromBands({
      red: sampled.reflectances.red,
      nir: sampled.reflectances.nir,
      green: hasGreen ? sampled.reflectances.green : sampled.reflectances.red,
      rededge: hasRededge ? sampled.reflectances.rededge : sampled.reflectances.red,
    });

    const allBands = hasGreen && hasRededge;
    return {
      ...indices,
      source: allBands ? 'stac-band-derived' : 'stac-band-partial',
      measured_bands: sampled.measured_bands,
      reflectances: sampled.reflectances,
      pixels: sampled.pixels,
    };
  } catch (err) {
    return { ...estimated, source: 'estimated', measured_bands: [], error: err.message };
  }
}
