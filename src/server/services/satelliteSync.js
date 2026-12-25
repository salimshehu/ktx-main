import { fetchSentinel2Scenes } from './satelliteImagery.js';
import { runUnifiedAIEngineForFarm } from './aiEngine.js';
import { computeSceneIndices } from './satelliteIndices.js';

export const DEFAULT_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours

const syncState = {
  storage_mode: 'cloud-streamed-no-local-download',
  interval_ms: DEFAULT_SYNC_INTERVAL_MS,
  running: false,
  last_run_at: null,
  next_run_at: null,
  farms_synced: 0,
  new_passes_ingested: 0,
  co_engines_updated: 0,
  measured_passes: 0,
  estimated_passes: 0,
  last_error: null,
};

export function getSatelliteSyncStatus() {
  return {
    ...syncState,
    interval_hours: Number((syncState.interval_ms / (60 * 60 * 1000)).toFixed(2)),
  };
}

export function computeFarmCentroid(coordinates = []) {
  const valid = (Array.isArray(coordinates) ? coordinates : []).filter(
    (c) => Number.isFinite(Number(c?.lat)) && Number.isFinite(Number(c?.lng))
  );
  if (!valid.length) return { lat: 11.98, lng: 8.52 };
  const lat = valid.reduce((s, c) => s + Number(c.lat), 0) / valid.length;
  const lng = valid.reduce((s, c) => s + Number(c.lng), 0) / valid.length;
  return { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
}

function seasonFromDate(dateStr) {
  const m = Number(String(dateStr || '').slice(5, 7));
  if (m >= 6 && m <= 9) return 'Wet';
  if (m >= 10 && m <= 11) return 'Harvest';
  return 'Dry';
}

/**
 * Ingest the latest Sentinel-2 pass for one farm.
 * Returns null when the farm already has that scene recorded.
 */
async function ingestLatestSceneForFarm(pool, farm, { cloudMax, fetchImpl, stacCache, bandCache }) {
  const centroid = computeFarmCentroid(farm.coordinates);
  const zoneKey = `${centroid.lat.toFixed(2)},${centroid.lng.toFixed(2)}`;

  let stacRes = stacCache.get(zoneKey);
  if (!stacRes) {
    stacRes = await fetchSentinel2Scenes({
      lat: centroid.lat,
      lng: centroid.lng,
      cloudMax,
      limit: 3,
      fetchImpl,
    });
    stacCache.set(zoneKey, stacRes);
  }

  const latestScene = (stacRes.scenes || [])[0] || null;
  if (!latestScene) return null;

  const regionName = farm.farm_name || zoneKey;
  const { rows: existing } = await pool.query(
    'SELECT id FROM satellite_imagery_history WHERE scene_id = $1 AND region_name = $2 LIMIT 1',
    [latestScene.id, regionName]
  );
  if (existing.length) return { scene: latestScene, ingested: false };

  // Band rasters are expensive to read, so reuse the sample for farms that
  // sit within roughly the same hundred metres of a scene.
  const sampleKey = `${latestScene.id}:${centroid.lat.toFixed(3)}:${centroid.lng.toFixed(3)}`;
  let indices = bandCache.get(sampleKey);
  if (!indices) {
    indices = await computeSceneIndices(latestScene, {
      lat: centroid.lat,
      lng: centroid.lng,
    });
    bandCache.set(sampleKey, indices);
  }

  const cloudUrl = latestScene.visual_url || latestScene.thumbnail_url || '';
  await pool.query(
    `INSERT INTO satellite_imagery_history
      (region_name, lat, lng, captured_at, season, crop_cultivated, ndvi, ndre, ndwi, cloud_cover_pct, land_surface_temp_c, health_label, scene_id, cloud_url, index_source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      regionName,
      centroid.lat,
      centroid.lng,
      latestScene.date || new Date().toISOString().slice(0, 10),
      seasonFromDate(latestScene.date),
      farm.crop_type || 'Maize',
      indices.ndvi,
      indices.ndre,
      indices.ndwi,
      latestScene.cloud_cover ?? 10,
      30,
      indices.health_label,
      latestScene.id,
      cloudUrl,
      indices.source,
    ]
  );

  return { scene: latestScene, ingested: true, indices };
}

/**
 * Sync a single farm on demand. Used by the farm owner, so it only touches
 * that farm's own records.
 */
export async function syncFarmSatellite(pool, farmId, { fetchImpl = fetch, cloudMax = 35 } = {}) {
  const { rows } = await pool.query(
    'SELECT id, farm_name, location, crop_type, coordinates, area_hectares FROM farms WHERE id = $1',
    [farmId]
  );
  if (!rows.length) return null;

  const farm = rows[0];
  const result = await ingestLatestSceneForFarm(pool, farm, {
    cloudMax,
    fetchImpl,
    stacCache: new Map(),
    bandCache: new Map(),
  });

  await runUnifiedAIEngineForFarm(pool, farm.id, { latestScene: result?.scene, fetchImpl });

  return {
    ok: true,
    farm_id: farm.id,
    scene_id: result?.scene?.id || null,
    new_pass_ingested: Boolean(result?.ingested),
    index_source: result?.indices?.source || 'estimated',
    measured_bands: result?.indices?.measured_bands || [],
  };
}

export async function syncSatelliteAndCoEngines(pool, { fetchImpl = fetch, cloudMax = 35 } = {}) {
  if (syncState.running) {
    return { skipped: true, reason: 'sync-already-in-progress', status: getSatelliteSyncStatus() };
  }
  syncState.running = true;
  syncState.last_error = null;

  let farmsSynced = 0;
  let newPassesIngested = 0;
  let coEnginesUpdated = 0;
  let measuredPasses = 0;
  let estimatedPasses = 0;

  try {
    const { rows: farms } = await pool.query(
      'SELECT id, farm_name, location, crop_type, coordinates, area_hectares FROM farms ORDER BY id ASC'
    );

    const stacCacheByZone = new Map();
    const bandCacheByScenePosition = new Map();

    for (const farm of farms) {
      farmsSynced += 1;
      const result = await ingestLatestSceneForFarm(pool, farm, {
        cloudMax,
        fetchImpl,
        stacCache: stacCacheByZone,
        bandCache: bandCacheByScenePosition,
      });
      if (result?.ingested) {
        newPassesIngested += 1;
        if (result.indices.source === 'stac-band-derived' || result.indices.source === 'stac-band-partial') {
          measuredPasses += 1;
        } else {
          estimatedPasses += 1;
        }
      }

      // Refresh all co-engines & auto-sync field observations using the unified AI engine
      await runUnifiedAIEngineForFarm(pool, farm.id, { latestScene: result?.scene, fetchImpl });
      coEnginesUpdated += 1;
    }

    const now = new Date();
    syncState.last_run_at = now.toISOString();
    syncState.next_run_at = new Date(now.getTime() + syncState.interval_ms).toISOString();
    syncState.farms_synced = farmsSynced;
    syncState.new_passes_ingested = newPassesIngested;
    syncState.co_engines_updated = coEnginesUpdated;
    syncState.measured_passes = measuredPasses;
    syncState.estimated_passes = estimatedPasses;

    return {
      ok: true,
      storage_mode: syncState.storage_mode,
      farms_synced: farmsSynced,
      new_passes_ingested: newPassesIngested,
      co_engines_updated: coEnginesUpdated,
      measured_passes: measuredPasses,
      estimated_passes: estimatedPasses,
      synced_at: syncState.last_run_at,
    };
  } catch (err) {
    syncState.last_error = err.message;
    throw err;
  } finally {
    syncState.running = false;
  }
}

export function startSatelliteSyncScheduler(pool, { intervalMs = DEFAULT_SYNC_INTERVAL_MS } = {}) {
  const safeInterval = Math.max(60 * 1000, Number(intervalMs) || DEFAULT_SYNC_INTERVAL_MS);
  syncState.interval_ms = safeInterval;
  syncState.next_run_at = new Date(Date.now() + 5000).toISOString();

  const bootTimer = setTimeout(() => {
    syncSatelliteAndCoEngines(pool).catch((err) => {
      syncState.last_error = err.message;
    });
  }, 5000);
  if (typeof bootTimer.unref === 'function') bootTimer.unref();

  const periodicTimer = setInterval(() => {
    syncSatelliteAndCoEngines(pool).catch((err) => {
      syncState.last_error = err.message;
    });
  }, safeInterval);
  if (typeof periodicTimer.unref === 'function') periodicTimer.unref();

  return { bootTimer, periodicTimer };
}
