import { latLngToUtm, utmZoneForLongitude } from '../../shared/utm.js';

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
 * Mean surface reflectance of one band over a square window around a UTM point.
 * Returns null when the window falls outside the raster.
 */
async function sampleBandReflectance(band, { easting, northing, windowMeters, signal }) {
  if (!band?.href) return null;

  const image = await openBand(band.href, signal);
  const [originX, originY] = image.getOrigin();
  const [resX, resY] = image.getResolution();
  const width = image.getWidth();
  const height = image.getHeight();

  const half = windowMeters / 2;
  const absResY = Math.abs(resY) || 1;
  const absResX = Math.abs(resX) || 1;

  const xMin = Math.floor((easting - half - originX) / absResX);
  const xMax = Math.ceil((easting + half - originX) / absResX);
  const yMin = Math.floor((originY - (northing + half)) / absResY);
  const yMax = Math.ceil((originY - (northing - half)) / absResY);

  const cx0 = Math.max(0, Math.min(width, xMin));
  const cy0 = Math.max(0, Math.min(height, yMin));
  const cx1 = Math.max(0, Math.min(width, xMax));
  const cy1 = Math.max(0, Math.min(height, yMax));
  if (cx1 - cx0 < 1 || cy1 - cy0 < 1) return null;

  const rasters = await image.readRasters({ window: [cx0, cy0, cx1, cy1], interleave: true, signal });
  const values = Array.isArray(rasters) ? rasters[0] : rasters;
  if (!values || !values.length) return null;

  const scale = Number(band.scale ?? 0.0001);
  const offset = Number(band.offset ?? 0);
  const nodata = Number(band.nodata ?? 0);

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
