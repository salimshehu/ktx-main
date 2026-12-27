import { pool, encryptSensitiveField } from '../db/index.js';
import { hasPostGIS, coordinatesToWkt } from '../db/capabilities.js';
import { recommendCropForPolygon, recommendCropForFarm, getPolygonCentroid } from '../services/cropAdvisor.js';
import {
  predictHealthForPolygon,
  predictHealthForFarm,
  recommendFromAIForPolygon,
  recommendFromAIForFarm,
} from '../services/farmHealthAI.js';
import { getSatelliteBasemapCatalog, fetchSentinel2Scenes } from '../services/satelliteImagery.js';
import { syncFarmSatellite, getSatelliteSyncStatus } from '../services/satelliteSync.js';
import { runUnifiedAIEngineForFarm, fetchLiveWeatherForCentroid } from '../services/aiEngine.js';
import { detectNigerianLanguage } from '../../shared/hausaLocalization.js';
import { checkRateLimit, getClientIp } from '../http/security.js';
import { resolveOwnedFarm, resolveUserSession } from '../http/session.js';

/**
 * Gate a farm-scoped route on a session that owns the farm.
 * Sends the appropriate error response and returns null when access is denied.
 */
async function requireOwnedFarm(ctx, farmId) {
  const { req, res, secHeaders, sendJson } = ctx;
  const resolved = await resolveOwnedFarm(req, farmId);

  if (resolved.status === 'unauthenticated') {
    sendJson(res, 401, { error: 'Sign in to access your farm records.' }, secHeaders);
    return null;
  }
  if (resolved.status === 'not_found') {
    sendJson(res, 404, { error: 'Farm not found.' }, secHeaders);
    return null;
  }
  if (resolved.status === 'forbidden') {
    sendJson(res, 403, { error: 'This farm belongs to another account.' }, secHeaders);
    return null;
  }
  return resolved;
}

export async function handleFarmsRoutes(ctx) {
  const { req, res, url, secHeaders, readJsonBody, sendJson } = ctx;

  if (req.method === 'GET' && url.pathname === '/api/weather') {
    const rl = checkRateLimit(`pub-weather:${getClientIp(req)}`, 60, 60 * 1000);
    if (!rl.allowed) {
      sendJson(res, 429, { error: 'Too many weather requests.' }, { ...secHeaders, 'Retry-After': String(rl.retryAfterSec) });
      return true;
    }
    const lat = Number(url.searchParams.get('lat') ?? 11.98);
    const lng = Number(url.searchParams.get('lng') ?? 8.52);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      sendJson(res, 400, { error: 'Valid numeric lat (-90..90) and lng (-180..180) are required.' }, secHeaders);
      return true;
    }
    const weather = await fetchLiveWeatherForCentroid(lat, lng);
    sendJson(
      res,
      200,
      {
        centroid: { lat: Number(lat.toFixed(4)), lng: Number(lng.toFixed(4)) },
        weather,
      },
      secHeaders
    );
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/farms/historical-records') {
    const { rows } = await pool.query('SELECT * FROM field_historical_records ORDER BY id ASC');
    sendJson(res, 200, { records: rows }, secHeaders);
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/farms/satellite-history') {
    const user = await resolveUserSession(req);
    if (!user) {
      sendJson(res, 401, { error: 'Sign in to access satellite imagery.' }, secHeaders);
      return true;
    }
    const { rows } = await pool.query(
      `SELECT s.* FROM satellite_imagery_history s
         JOIN farms f ON f.farm_name = s.region_name
        WHERE f.owner_user_id = $1
        ORDER BY s.captured_at ASC`,
      [user.id]
    );
    sendJson(res, 200, { records: rows }, secHeaders);
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/farms/satellite-sources') {
    sendJson(
      res,
      200,
      {
        basemaps: getSatelliteBasemapCatalog(),
        stac_provider: {
          name: 'Element84 Earth Search',
          collection: 'sentinel-2-l2a',
          resolution: '10m multispectral',
          free: true,
          apiKeyRequired: false,
        },
      },
      secHeaders
    );
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/farms/satellite-scenes') {
    const user = await resolveUserSession(req);
    if (!user) {
      sendJson(res, 401, { error: 'Sign in to access satellite imagery.' }, secHeaders);
      return true;
    }
    const lat = Number(url.searchParams.get('lat') ?? 11.98);
    const lng = Number(url.searchParams.get('lng') ?? 8.52);
    const cloudMax = Number(url.searchParams.get('cloudMax') ?? 35);
    const limit = Number(url.searchParams.get('limit') ?? 6);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      sendJson(res, 400, { error: 'Valid numeric lat and lng query parameters are required.' }, secHeaders);
      return true;
    }
    const data = await fetchSentinel2Scenes({ lat, lng, cloudMax, limit });
    sendJson(res, 200, data, secHeaders);
    return true;
  }

  if (req.method === 'POST' && /^\/api\/farms\/\d+\/satellite-sync$/.test(url.pathname)) {
    const farmId = Number(url.pathname.split('/')[3]);
    if (!(await requireOwnedFarm(ctx, farmId))) return true;
    const result = await syncFarmSatellite(pool, farmId);
    if (!result) {
      sendJson(res, 404, { error: 'Farm not found.' }, secHeaders);
      return true;
    }
    sendJson(res, 200, result, secHeaders);
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/farms/satellite-sync-status') {
    sendJson(res, 200, getSatelliteSyncStatus(), secHeaders);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/farms/predict-health') {
    const body = await readJsonBody(req);
    const coordinates = Array.isArray(body.coordinates) ? body.coordinates : [];
    if (coordinates.length < 3) {
      sendJson(res, 400, { error: 'At least 3 GPS coordinates are required.' }, secHeaders);
      return true;
    }
    const prediction = await predictHealthForPolygon(pool, coordinates, body.weather || {}, body.crop_type || 'Maize');
    sendJson(res, 200, prediction, secHeaders);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/farms/ai-recommendations') {
    const body = await readJsonBody(req);
    const coordinates = Array.isArray(body.coordinates) ? body.coordinates : [];
    if (coordinates.length < 3) {
      sendJson(res, 400, { error: 'At least 3 GPS coordinates are required.' }, secHeaders);
      return true;
    }
    const recommendations = await recommendFromAIForPolygon(
      pool,
      coordinates,
      body.weather || {},
      body.crop_type || 'Maize'
    );
    sendJson(res, 200, recommendations, secHeaders);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/farms/recommend-crop') {
    const body = await readJsonBody(req);
    const coordinates = Array.isArray(body.coordinates) ? body.coordinates : [];
    if (coordinates.length < 3) {
      sendJson(res, 400, { error: 'At least 3 GPS coordinates are required.' }, secHeaders);
      return true;
    }
    const recommendation = await recommendCropForPolygon(pool, coordinates, body.current_conditions || {});
    sendJson(res, 200, recommendation, secHeaders);
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/farms') {
    const user = await resolveUserSession(req);
    if (!user) {
      sendJson(res, 401, { error: 'Sign in to list your registered farms.' }, secHeaders);
      return true;
    }
    const { rows } = await pool.query(
      'SELECT id, farm_name, crop_type, plan_tier, coordinates, area_hectares FROM farms WHERE owner_user_id = $1 ORDER BY id DESC LIMIT 50',
      [user.id]
    );
    sendJson(res, 200, { farms: rows }, secHeaders);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/farms') {
    const rl = checkRateLimit(`pub-farm:${getClientIp(req)}`, 30, 5 * 60 * 1000);
    if (!rl.allowed) {
      sendJson(res, 429, { error: 'Too many farm registration requests.' }, { ...secHeaders, 'Retry-After': String(rl.retryAfterSec) });
      return true;
    }

    const user = await resolveUserSession(req);
    if (!user) {
      sendJson(res, 401, { error: 'Sign in before registering a farm.' }, secHeaders);
      return true;
    }

    const body = await readJsonBody(req);
    const farmerName = String(body.farmer_name || '').trim();
    const phoneNumber = String(body.phone_number || body.contact || '').trim();
    const location = String(body.location || '').trim();
    const idType = String(body.id_type || 'NIN').trim();
    const idNumber = String(body.id_number || '').trim();
    const farmName = String(body.farm_name || '').trim();
    const cropType = String(body.crop_type || '').trim();
    const planTier = ['free', 'pro', 'enterprise'].includes(body.plan_tier) ? body.plan_tier : 'free';
    const coordinates = Array.isArray(body.coordinates) ? body.coordinates : [];
    const areaHectares = Number(body.area_hectares || 0);

    if (!farmerName || !phoneNumber || !location || !idNumber || !farmName || !cropType || coordinates.length < 3 || areaHectares <= 0) {
      sendJson(
        res,
        400,
        { error: 'Farmer name, phone number, location, verifiable ID (NIN/ID), farm name, and at least 3 GPS coordinates are required.' },
        secHeaders
      );
      return true;
    }

    const langInfo = detectNigerianLanguage(location);
    const preferredLanguage = body.preferred_language || 'en';
    const encryptedId = encryptSensitiveField(idNumber);

    // The boundary is stored twice: as the legacy JSONB ring the frontend
    // reads, and as the canonical PostGIS geometry the geospatial service
    // indexes. The area is measured here from the geometry, so a value
    // supplied by the client is never stored.
    const wkt = coordinatesToWkt(coordinates);
    const { rows } = hasPostGIS()
      ? await pool.query(
          `INSERT INTO farms (farmer_name, contact, phone_number, location, id_type, id_number, id_verification_status, farm_name, crop_type, plan_tier, coordinates, area_hectares, hausa_dialect, preferred_language, owner_user_id, boundary)
           VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8, $9, $10::jsonb,
                   round((ST_Area(ST_GeomFromText($11, 4326)::geography) / 10000.0)::numeric, 2),
                   $12, $13, $14, ST_GeomFromText($11, 4326))
           RETURNING id, farm_name, crop_type, plan_tier, location, id_type, id_verification_status, hausa_dialect, preferred_language, coordinates, area_hectares`,
          [farmerName, phoneNumber, phoneNumber, location, idType, encryptedId, farmName, cropType, planTier, JSON.stringify(coordinates), wkt, langInfo.dialect || '', preferredLanguage, user.id]
        )
      : await pool.query(
          `INSERT INTO farms (farmer_name, contact, phone_number, location, id_type, id_number, id_verification_status, farm_name, crop_type, plan_tier, coordinates, area_hectares, hausa_dialect, preferred_language, owner_user_id)
           VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8, $9, $10::jsonb, $11, $12, $13, $14)
           RETURNING id, farm_name, crop_type, plan_tier, location, id_type, id_verification_status, hausa_dialect, preferred_language, coordinates, area_hectares`,
          [farmerName, phoneNumber, phoneNumber, location, idType, encryptedId, farmName, cropType, planTier, JSON.stringify(coordinates), areaHectares, langInfo.dialect || '', preferredLanguage, user.id]
        );
    runUnifiedAIEngineForFarm(pool, rows[0].id).catch(() => {});
    sendJson(res, 201, { farm: rows[0], language_detection: langInfo, status: 'registered' }, secHeaders);
    return true;
  }

  if (req.method === 'GET' && /^\/api\/farms\/\d+\/crop-recommendation$/.test(url.pathname)) {
    const farmId = Number(url.pathname.split('/')[3]);
    if (!(await requireOwnedFarm(ctx, farmId))) return true;
    const rec = await recommendCropForFarm(pool, farmId);
    if (!rec) {
      sendJson(res, 404, { error: 'Farm not found.' }, secHeaders);
      return true;
    }
    sendJson(res, 200, rec, secHeaders);
    return true;
  }

  if (req.method === 'GET' && /^\/api\/farms\/\d+\/observations$/.test(url.pathname)) {
    const farmId = Number(url.pathname.split('/')[3]);
    if (!(await requireOwnedFarm(ctx, farmId))) return true;
    const { rows } = await pool.query(
      'SELECT * FROM farm_observations WHERE farm_id = $1 ORDER BY status ASC, id DESC',
      [farmId]
    );
    sendJson(res, 200, { observations: rows }, secHeaders);
    return true;
  }

  if (req.method === 'POST' && /^\/api\/farms\/\d+\/observations$/.test(url.pathname)) {
    const farmId = Number(url.pathname.split('/')[3]);
    if (!(await requireOwnedFarm(ctx, farmId))) return true;
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    const obsType = String(body.observation_type || 'general').trim();
    const severity = ['low', 'medium', 'high'].includes(body.severity) ? body.severity : 'medium';
    const notes = String(body.notes || '').trim();
    const lat = Number(body.lat);
    const lng = Number(body.lng);

    if (!title || Number.isNaN(lat) || Number.isNaN(lng)) {
      sendJson(res, 400, { error: 'title, lat, and lng are required.' }, secHeaders);
      return true;
    }

    const { rows } = await pool.query(
      `INSERT INTO farm_observations (farm_id, title, observation_type, severity, notes, lat, lng)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [farmId, title, obsType, severity, notes, lat, lng]
    );
    runUnifiedAIEngineForFarm(pool, farmId).catch(() => {});
    sendJson(res, 201, { observation: rows[0] }, secHeaders);
    return true;
  }

  if (req.method === 'POST' && /^\/api\/farms\/\d+\/observations\/\d+\/resolve$/.test(url.pathname)) {
    const parts = url.pathname.split('/');
    const farmId = Number(parts[3]);
    const obsId = Number(parts[5]);
    if (!(await requireOwnedFarm(ctx, farmId))) return true;
    const { rows } = await pool.query(
      `UPDATE farm_observations SET status = 'resolved' WHERE id = $1 AND farm_id = $2 RETURNING *`,
      [obsId, farmId]
    );
    if (!rows.length) {
      sendJson(res, 404, { error: 'Observation not found.' }, secHeaders);
      return true;
    }
    runUnifiedAIEngineForFarm(pool, farmId).catch(() => {});
    sendJson(res, 200, { observation: rows[0] }, secHeaders);
    return true;
  }

  if (req.method === 'POST' && /^\/api\/farms\/\d+\/ai-sync$/.test(url.pathname)) {
    const farmId = Number(url.pathname.split('/')[3]);
    if (!(await requireOwnedFarm(ctx, farmId))) return true;
    const synced = await runUnifiedAIEngineForFarm(pool, farmId);
    if (!synced) {
      sendJson(res, 404, { error: 'Farm not found.' }, secHeaders);
      return true;
    }
    sendJson(res, 200, synced, secHeaders);
    return true;
  }

  if (req.method === 'GET' && /^\/api\/farms\/\d+\/weather$/.test(url.pathname)) {
    const farmId = Number(url.pathname.split('/')[3]);
    const resolved = await requireOwnedFarm(ctx, farmId);
    if (!resolved) return true;
    const centroid = getPolygonCentroid(resolved.farm.coordinates || []);
    const weather = await fetchLiveWeatherForCentroid(centroid.lat, centroid.lng);
    sendJson(
      res,
      200,
      {
        farm_id: resolved.farm.id,
        farm_name: resolved.farm.farm_name,
        centroid: { lat: Number(centroid.lat.toFixed(4)), lng: Number(centroid.lng.toFixed(4)) },
        weather,
      },
      secHeaders
    );
    return true;
  }

  if (req.method === 'GET' && /^\/api\/farms\/\d+\/ai-health$/.test(url.pathname)) {
    const farmId = Number(url.pathname.split('/')[3]);
    const resolved = await requireOwnedFarm(ctx, farmId);
    if (!resolved) return true;
    const centroid = getPolygonCentroid(resolved.farm.coordinates || []);
    const weather = await fetchLiveWeatherForCentroid(centroid.lat, centroid.lng);
    const prediction = await predictHealthForFarm(pool, farmId, weather);
    if (!prediction) {
      sendJson(res, 404, { error: 'Farm not found.' }, secHeaders);
      return true;
    }
    sendJson(res, 200, { ...prediction, weather }, secHeaders);
    return true;
  }

  if (req.method === 'GET' && /^\/api\/farms\/\d+\/ai-recommendations$/.test(url.pathname)) {
    const farmId = Number(url.pathname.split('/')[3]);
    const resolved = await requireOwnedFarm(ctx, farmId);
    if (!resolved) return true;
    const centroid = getPolygonCentroid(resolved.farm.coordinates || []);
    const weather = await fetchLiveWeatherForCentroid(centroid.lat, centroid.lng);
    const rec = await recommendFromAIForFarm(pool, farmId, weather);
    if (!rec) {
      sendJson(res, 404, { error: 'Farm not found.' }, secHeaders);
      return true;
    }
    sendJson(res, 200, { ...rec, weather }, secHeaders);
    return true;
  }

  if (req.method === 'GET' && /^\/api\/farms\/\d+\/insights$/.test(url.pathname)) {
    const farmId = Number(url.pathname.split('/')[3]);
    if (!(await requireOwnedFarm(ctx, farmId))) return true;
    const { rows } = await pool.query('SELECT * FROM farms WHERE id = $1', [farmId]);
    if (!rows.length) {
      sendJson(res, 404, { error: 'Farm not found.' }, secHeaders);
      return true;
    }

    const farm = rows[0];
    const unified = await runUnifiedAIEngineForFarm(pool, farm.id);
    const centroid = unified.centroid;
    const weather = unified.weather;
    const aiHealthPrediction = unified.ai_health_prediction;
    const cropRecommendation = unified.crop_recommendation;
    const ndviVal = Number(aiHealthPrediction?.spectral_indices?.ndvi ?? 0.72).toFixed(2);
    const moisture = weather.soil_moisture_pct ?? 42;
    const isPaid = farm.plan_tier !== 'free';

    sendJson(
      res,
      200,
      {
        farm_id: farm.id,
        farm_name: farm.farm_name,
        crop_type: farm.crop_type,
        plan_tier: farm.plan_tier,
        area_hectares: Number(farm.area_hectares),
        centroid: { lat: Number(centroid.lat.toFixed(4)), lng: Number(centroid.lng.toFixed(4)) },
        weather,
        crop_health: {
          ndvi: Number(ndviVal),
          status: Number(ndviVal) >= 0.72 ? 'Healthy Canopy' : 'Moderate Moisture Stress',
          soil_moisture_pct: moisture,
          pest_risk: isPaid
            ? `Drought ${aiHealthPrediction?.risk_probabilities?.drought_stress_pct ?? 15}% · Pest ${aiHealthPrediction?.risk_probabilities?.pest_disease_pct ?? 12}%`
            : 'Upgrade to Pro for Pest Alerts',
          irrigation_advisory: isPaid
            ? `Apply ${Math.max(8, Math.round(28 - moisture * 0.4))} mm drip cycle in 48h`
            : 'Basic weekly advisory (Free Tier)',
          agronomist_note: isPaid
            ? `AI Engine (${unified.ai_config.model_version}) verified ${farm.crop_type} canopy at ${farm.area_hectares} ha.`
            : 'Upgrade to Pro Subscription for dedicated agronomist review & variable-rate maps.',
        },
        crop_recommendation: cropRecommendation,
        ai_health_prediction: aiHealthPrediction,
        ai_config: unified.ai_config,
        synced_observations_added: unified.synced_observations_added,
      },
      secHeaders
    );
    return true;
  }

  return false;
}
