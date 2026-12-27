import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAIConfig,
  updateAIConfig,
  fetchLiveWeatherForCentroid,
  runUnifiedAIEngineForFarm,
} from '../../src/server/services/aiEngine.js';

test('getAIConfig and updateAIConfig clamp and persist configuration', () => {
  const updated = updateAIConfig({
    sync_interval_hours: 4,
    cloud_cover_max_pct: 25,
    auto_sync_observations: true,
    thresholds: { ndvi_stress: 0.6 },
  });
  assert.equal(updated.sync_interval_hours, 4);
  assert.equal(updated.cloud_cover_max_pct, 25);
  assert.equal(updated.thresholds.ndvi_stress, 0.6);

  const restored = updateAIConfig({ sync_interval_hours: 6, cloud_cover_max_pct: 35, thresholds: { ndvi_stress: 0.58 } });
  assert.equal(restored.sync_interval_hours, 6);
  assert.equal(getAIConfig().model_version, 'tx-agronomy-ai-v2.4');
});

test('fetchLiveWeatherForCentroid parses Open-Meteo current conditions, 7-day forecast, alerts, and falls back offline', async () => {
  const mockOk = async () => ({
    ok: true,
    json: async () => ({
      timezone: 'Africa/Lagos',
      current: {
        time: '2026-12-27T10:00',
        temperature_2m: 31.4,
        apparent_temperature: 33.1,
        relative_humidity_2m: 44,
        precipitation: 0,
        weather_code: 2,
        wind_speed_10m: 34.2,
        cloud_cover: 35,
      },
      hourly: {
        time: ['2026-12-27T09:00', '2026-12-27T10:00'],
        precipitation_probability: [5, 15],
        soil_moisture_0_to_1cm: [0.4, 0.36],
      },
      daily: {
        time: ['2026-12-27', '2026-12-28'],
        weather_code: [2, 80],
        temperature_2m_max: [33.4, 30.2],
        temperature_2m_min: [18.1, 19.5],
        precipitation_sum: [0, 18.4],
        precipitation_probability_max: [15, 75],
        wind_speed_10m_max: [28.0, 22.0],
      },
    }),
  });
  const live = await fetchLiveWeatherForCentroid(11.98, 8.52, { fetchImpl: mockOk });
  assert.equal(live.source, 'Open-Meteo Live Cloud Weather');
  assert.equal(live.temperature_c, 31);
  assert.equal(live.feels_like_c, 33);
  assert.equal(live.humidity_pct, 44);
  assert.equal(live.rain_probability_pct, 15);
  assert.equal(live.soil_moisture_pct, 36);
  assert.equal(live.wind_speed_kmh, 34);
  assert.equal(live.cloud_cover_pct, 35);
  assert.equal(live.condition, 'Partly cloudy');
  assert.equal(live.timezone, 'Africa/Lagos');
  assert.equal(live.daily_forecast.length, 2);
  assert.equal(live.daily_forecast[1].condition, 'Light rain showers');
  assert.equal(live.daily_forecast[1].precipitation_mm, 18.4);
  assert.ok(live.alerts.some((a) => a.title.includes('High Wind')));
  assert.ok(live.alerts.some((a) => a.title.includes('Rain Window')));

  const mockFail = async () => {
    throw new Error('Offline');
  };
  const fb = await fetchLiveWeatherForCentroid(11.98, 8.52, { fetchImpl: mockFail });
  assert.equal(fb.source, 'deterministic-fallback');
  assert.ok(Number.isFinite(fb.temperature_c));
  assert.equal(fb.daily_forecast.length, 7);
  assert.ok(Array.isArray(fb.alerts));
});

test('runUnifiedAIEngineForFarm runs all co-engines, syncs observations, and saves snapshot', async () => {
  const queries = [];
  const mockPool = {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes('FROM farms WHERE id = $1')) {
        return {
          rows: [
            {
              id: 7,
              farm_name: 'Kano Unified Plot',
              crop_type: 'Maize',
              area_hectares: 3.5,
              coordinates: [
                { lat: 11.981, lng: 8.52 },
                { lat: 11.984, lng: 8.524 },
                { lat: 11.98, lng: 8.524 },
              ],
            },
          ],
        };
      }
      if (sql.includes('FROM field_historical_records')) {
        return {
          rows: [
            {
              lat: 11.98,
              lng: 8.52,
              crop_type: 'Maize',
              soil_moisture_pct: 42,
              nitrogen_ppm: 58,
              phosphorus_ppm: 30,
              potassium_ppm: 45,
              ph: 6.3,
              rainfall_mm: 760,
              temperature_c: 29,
              yield_tons_per_ha: 5.0,
            },
          ],
        };
      }
      if (sql.includes('FROM satellite_imagery_history')) {
        return {
          rows: [
            {
              lat: 11.98,
              lng: 8.52,
              captured_at: '2026-12-01',
              season: 'Dry',
              crop_cultivated: 'Maize',
              ndvi: 0.48,
              ndre: 0.34,
              ndwi: 0.05,
              cloud_cover_pct: 5,
              land_surface_temp_c: 33,
              health_label: 'Stressed',
            },
          ],
        };
      }
      if (sql.includes('FROM farm_observations')) {
        return { rows: [] };
      }
      return { rows: [] };
    },
  };

  const mockWeatherFetch = async () => ({
    ok: true,
    json: async () => ({
      current: { temperature_2m: 34, relative_humidity_2m: 38 },
      hourly: { precipitation_probability: [10], soil_moisture_0_to_1cm: [0.22] },
    }),
  });

  const res = await runUnifiedAIEngineForFarm(mockPool, 7, { fetchImpl: mockWeatherFetch });
  assert.equal(res.farm_id, 7);
  assert.equal(res.weather.source, 'Open-Meteo Live Cloud Weather');
  assert.ok(res.crop_recommendation);
  assert.ok(res.ai_health_prediction);
  assert.ok(res.ai_recommendations);
  assert.ok(res.synced_observations_added >= 1);

  const obsInsert = queries.find((q) => q.sql.includes('INSERT INTO farm_observations'));
  assert.ok(obsInsert);
  const snapUpsert = queries.find((q) => q.sql.includes('INSERT INTO farm_coengine_snapshots'));
  assert.ok(snapUpsert);
});
