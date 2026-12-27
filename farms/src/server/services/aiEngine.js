import { recommendCropForFarm, getPolygonCentroid } from './cropAdvisor.js';
import { predictHealthForFarm, recommendFromAIForFarm } from './farmHealthAI.js';

const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';

const aiConfig = {
  model_version: 'tx-agronomy-ai-v2.4',
  satellite_provider: 'Element84 Earth Search (Sentinel-2 L2A 10m) + Esri World Imagery (0.3m-0.5m)',
  weather_provider: 'Open-Meteo Live Weather + Soil Moisture',
  sync_interval_hours: 6,
  cloud_cover_max_pct: 35,
  auto_sync_observations: true,
  thresholds: {
    ndvi_stress: 0.58,
    ndre_nitrogen_demand: 0.45,
    ndwi_waterlog: 0.35,
    ndwi_drought: 0.08,
  },
  last_synced_at: null,
};

export function getAIConfig() {
  return {
    ...aiConfig,
    thresholds: { ...aiConfig.thresholds },
  };
}

export function updateAIConfig(patch = {}) {
  if (!patch || typeof patch !== 'object') return getAIConfig();
  if (Number.isFinite(Number(patch.sync_interval_hours))) {
    aiConfig.sync_interval_hours = Math.max(1, Math.min(24, Number(patch.sync_interval_hours)));
  }
  if (Number.isFinite(Number(patch.cloud_cover_max_pct))) {
    aiConfig.cloud_cover_max_pct = Math.max(5, Math.min(90, Number(patch.cloud_cover_max_pct)));
  }
  if (typeof patch.auto_sync_observations === 'boolean') {
    aiConfig.auto_sync_observations = patch.auto_sync_observations;
  }
  if (patch.thresholds && typeof patch.thresholds === 'object') {
    for (const key of Object.keys(aiConfig.thresholds)) {
      if (Number.isFinite(Number(patch.thresholds[key]))) {
        aiConfig.thresholds[key] = Number(patch.thresholds[key]);
      }
    }
  }
  return getAIConfig();
}

const WMO_CODE_LABELS = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Depositing rime fog',
  51: 'Light drizzle',
  53: 'Moderate drizzle',
  55: 'Dense drizzle',
  56: 'Freezing drizzle',
  57: 'Heavy freezing drizzle',
  61: 'Slight rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  66: 'Freezing rain',
  67: 'Heavy freezing rain',
  71: 'Slight snow',
  73: 'Moderate snow',
  75: 'Heavy snow',
  77: 'Snow grains',
  80: 'Light rain showers',
  81: 'Moderate rain showers',
  82: 'Violent rain showers',
  85: 'Light snow showers',
  86: 'Heavy snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with hail',
  99: 'Severe thunderstorm',
};

export function describeWmoCode(code) {
  const num = Number(code);
  if (!Number.isFinite(num)) return null;
  return WMO_CODE_LABELS[num] || (num >= 80 ? 'Showers' : num >= 50 ? 'Light precipitation' : 'Partly cloudy');
}

export function buildWeatherAlerts({
  temperature_c,
  rain_probability_pct,
  wind_speed_kmh,
  soil_moisture_pct,
  daily_forecast = [],
} = {}) {
  const alerts = [];
  if (Number.isFinite(Number(temperature_c)) && Number(temperature_c) >= 36) {
    alerts.push({
      level: 'warning',
      title: 'Heat Stress Advisory',
      message: `Temperature is ${Math.round(Number(temperature_c))}°C. Irrigate early morning or dusk to limit transpiration loss.`,
    });
  }
  if (Number.isFinite(Number(wind_speed_kmh)) && Number(wind_speed_kmh) >= 30) {
    alerts.push({
      level: 'warning',
      title: 'High Wind — Hold Spraying',
      message: `Wind is ${Math.round(Number(wind_speed_kmh))} km/h. Delay foliar spraying to prevent chemical drift.`,
    });
  }
  if (Number.isFinite(Number(soil_moisture_pct)) && Number(soil_moisture_pct) <= 20) {
    alerts.push({
      level: 'warning',
      title: 'Low Soil Moisture',
      message: `Topsoil moisture is ${Math.round(Number(soil_moisture_pct))}%. Schedule irrigation for water-sensitive crops.`,
    });
  }
  const wetDay = (Array.isArray(daily_forecast) ? daily_forecast.slice(0, 3) : []).find(
    (d) => Number(d?.rain_probability_pct) >= 60 || Number(d?.precipitation_mm) >= 15
  );
  if (wetDay) {
    alerts.push({
      level: 'alert',
      title: `Rain Window (${wetDay.date})`,
      message: `${wetDay.condition || 'Rain expected'} — ${Math.round(Number(wetDay.rain_probability_pct) || 0)}% chance, ${Number(wetDay.precipitation_mm || 0).toFixed(1)} mm. Hold irrigation and time fertilizer carefully.`,
    });
  } else if (Number.isFinite(Number(rain_probability_pct)) && Number(rain_probability_pct) >= 60) {
    alerts.push({
      level: 'alert',
      title: 'Rain Window Ahead',
      message: `${Math.round(Number(rain_probability_pct))}% rain probability right now. Hold spraying and postpone irrigation.`,
    });
  }
  return alerts;
}

function buildFallbackDailyForecast(seed, baseTemp, baseRainProb) {
  const days = [];
  const today = new Date();
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(today);
    d.setUTCDate(today.getUTCDate() + i);
    const wave = Math.sin(i * 1.15 + seed * 6.28);
    const rainProb = Math.max(5, Math.min(90, Math.round(baseRainProb + wave * 18)));
    const precipMm = rainProb >= 50 ? Number(((rainProb - 35) * 0.25).toFixed(1)) : 0;
    const code = rainProb >= 70 ? 63 : rainProb >= 50 ? 80 : rainProb >= 30 ? 2 : 0;
    const tempMax = Math.round(baseTemp + 3 + wave * 2);
    const tempMin = Math.round(baseTemp - 7 + wave * 1.5);
    days.push({
      date: d.toISOString().slice(0, 10),
      weather_code: code,
      condition: describeWmoCode(code),
      temp_max_c: tempMax,
      temp_min_c: Math.min(tempMax - 3, tempMin),
      precipitation_mm: precipMm,
      rain_probability_pct: rainProb,
      wind_speed_kmh: Math.round(10 + Math.abs(wave) * 12),
    });
  }
  return days;
}

export function fallbackWeatherForCentroid(lat, lng) {
  const seed = Math.abs(Math.sin(Number(lat) * 12.9898 + Number(lng) * 78.233));
  const rainProb = Math.round(15 + (1 - seed) * 65);
  const temp = Math.round(24 + seed * 9);
  const soilPct = Math.round(32 + seed * 24);
  const windKmh = Math.round(8 + (1 - seed) * 14);
  const code = rainProb >= 70 ? 63 : rainProb > 50 ? 80 : rainProb >= 30 ? 2 : 0;
  const dailyForecast = buildFallbackDailyForecast(seed, temp, rainProb);
  return {
    source: 'deterministic-fallback',
    temperature_c: temp,
    feels_like_c: temp + 1,
    humidity_pct: Math.round(48 + (1 - seed) * 30),
    rain_probability_pct: rainProb,
    precipitation_mm: rainProb > 55 ? Number(((rainProb - 50) * 0.2).toFixed(1)) : 0,
    wind_speed_kmh: windKmh,
    cloud_cover_pct: Math.round(15 + (1 - seed) * 60),
    weather_code: code,
    condition: describeWmoCode(code),
    soil_moisture_pct: soilPct,
    observed_at: new Date().toISOString(),
    timezone: 'UTC',
    forecast: rainProb > 50 ? 'Scattered afternoon showers expected' : 'Clear daylight · optimal spray window',
    daily_forecast: dailyForecast,
    alerts: buildWeatherAlerts({
      temperature_c: temp,
      rain_probability_pct: rainProb,
      wind_speed_kmh: windKmh,
      soil_moisture_pct: soilPct,
      daily_forecast: dailyForecast,
    }),
  };
}

function findCurrentHourIndex(hourlyTimes, currentTime) {
  if (!Array.isArray(hourlyTimes) || !hourlyTimes.length || !currentTime) return 0;
  const hourPrefix = String(currentTime).slice(0, 13);
  const idx = hourlyTimes.findIndex((t) => String(t).slice(0, 13) === hourPrefix);
  return idx >= 0 ? idx : 0;
}

export async function fetchLiveWeatherForCentroid(lat, lng, { fetchImpl = fetch } = {}) {
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) {
    return fallbackWeatherForCentroid(11.98, 8.52);
  }

  const params = new URLSearchParams({
    latitude: numLat.toFixed(4),
    longitude: numLng.toFixed(4),
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,cloud_cover',
    hourly: 'precipitation_probability,soil_moisture_0_to_1cm',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max',
    timezone: 'auto',
    forecast_days: '7',
  });
  const url = `${OPEN_METEO_URL}?${params.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
    const data = await res.json();
    const cur = data.current || {};
    const temp = cur.temperature_2m;
    const hum = cur.relative_humidity_2m;

    if (!Number.isFinite(Number(temp))) {
      throw new Error('Incomplete Open-Meteo payload');
    }

    const hourIdx = findCurrentHourIndex(data.hourly?.time, cur.time);
    const rainProb = data.hourly?.precipitation_probability?.[hourIdx] ?? data.hourly?.precipitation_probability?.[0];
    const soilRaw = data.hourly?.soil_moisture_0_to_1cm?.[hourIdx] ?? data.hourly?.soil_moisture_0_to_1cm?.[0];
    const rainPct = Number.isFinite(Number(rainProb)) ? Math.round(Number(rainProb)) : 25;
    const soilPct = Number.isFinite(Number(soilRaw))
      ? Math.max(10, Math.min(90, Math.round(Number(soilRaw) * 100)))
      : 42;
    const weatherCode = Number.isFinite(Number(cur.weather_code)) ? Number(cur.weather_code) : null;
    const condition = describeWmoCode(weatherCode) || (rainPct > 50 ? 'Rain window' : 'Clear / fair');
    const windKmh = Number.isFinite(Number(cur.wind_speed_10m)) ? Math.round(Number(cur.wind_speed_10m)) : null;
    const feelsLike = Number.isFinite(Number(cur.apparent_temperature))
      ? Math.round(Number(cur.apparent_temperature))
      : Math.round(Number(temp));
    const precipMm = Number.isFinite(Number(cur.precipitation))
      ? Number(Number(cur.precipitation).toFixed(1))
      : 0;
    const cloudCover = Number.isFinite(Number(cur.cloud_cover)) ? Math.round(Number(cur.cloud_cover)) : null;

    const dailyTimes = Array.isArray(data.daily?.time) ? data.daily.time : [];
    const dailyForecast = dailyTimes.slice(0, 7).map((dateStr, i) => {
      const code = Number.isFinite(Number(data.daily?.weather_code?.[i])) ? Number(data.daily.weather_code[i]) : null;
      return {
        date: String(dateStr),
        weather_code: code,
        condition: describeWmoCode(code) || 'Fair',
        temp_max_c: Number.isFinite(Number(data.daily?.temperature_2m_max?.[i]))
          ? Math.round(Number(data.daily.temperature_2m_max[i]))
          : Math.round(Number(temp)),
        temp_min_c: Number.isFinite(Number(data.daily?.temperature_2m_min?.[i]))
          ? Math.round(Number(data.daily.temperature_2m_min[i]))
          : Math.round(Number(temp) - 6),
        precipitation_mm: Number.isFinite(Number(data.daily?.precipitation_sum?.[i]))
          ? Number(Number(data.daily.precipitation_sum[i]).toFixed(1))
          : 0,
        rain_probability_pct: Number.isFinite(Number(data.daily?.precipitation_probability_max?.[i]))
          ? Math.round(Number(data.daily.precipitation_probability_max[i]))
          : 0,
        wind_speed_kmh: Number.isFinite(Number(data.daily?.wind_speed_10m_max?.[i]))
          ? Math.round(Number(data.daily.wind_speed_10m_max[i]))
          : null,
      };
    });

    const summary =
      rainPct > 50
        ? `Live Open-Meteo: ${condition} · rain window ahead`
        : windKmh !== null && windKmh >= 30
          ? `Live Open-Meteo: ${condition} · breezy, hold spraying`
          : `Live Open-Meteo: ${condition} · optimal field window`;

    return {
      source: 'Open-Meteo Live Cloud Weather',
      temperature_c: Math.round(Number(temp)),
      feels_like_c: feelsLike,
      humidity_pct: Number.isFinite(Number(hum)) ? Math.round(Number(hum)) : 55,
      rain_probability_pct: rainPct,
      precipitation_mm: precipMm,
      wind_speed_kmh: windKmh,
      cloud_cover_pct: cloudCover,
      weather_code: weatherCode,
      condition,
      soil_moisture_pct: soilPct,
      observed_at: cur.time || new Date().toISOString(),
      timezone: data.timezone || 'UTC',
      forecast: summary,
      daily_forecast: dailyForecast,
      alerts: buildWeatherAlerts({
        temperature_c: temp,
        rain_probability_pct: rainPct,
        wind_speed_kmh: windKmh,
        soil_moisture_pct: soilPct,
        daily_forecast: dailyForecast,
      }),
    };
  } catch {
    return fallbackWeatherForCentroid(numLat, numLng);
  } finally {
    clearTimeout(timer);
  }
}

export async function runUnifiedAIEngineForFarm(
  pool,
  farmId,
  { weatherOverride = null, latestScene = null, fetchImpl = fetch } = {}
) {
  const { rows: farmRows } = await pool.query('SELECT * FROM farms WHERE id = $1', [farmId]);
  if (!farmRows.length) return null;
  const farm = farmRows[0];
  const centroid = getPolygonCentroid(farm.coordinates || []);

  const weather = weatherOverride || (await fetchLiveWeatherForCentroid(centroid.lat, centroid.lng, { fetchImpl }));

  const [cropRec, aiHealth, aiRec] = await Promise.all([
    recommendCropForFarm(pool, farm.id),
    predictHealthForFarm(pool, farm.id, weather),
    recommendFromAIForFarm(pool, farm.id, weather),
  ]);

  let syncedObservationsAdded = 0;
  if (aiConfig.auto_sync_observations && Array.isArray(aiRec?.ai_recommendations?.attention_zones)) {
    const { rows: openObs } = await pool.query(
      "SELECT title FROM farm_observations WHERE farm_id = $1 AND status = 'open'",
      [farm.id]
    );
    const existingTitles = new Set(openObs.map((o) => String(o.title || '').toLowerCase()));

    for (const zone of aiRec.ai_recommendations.attention_zones) {
      if (zone.obs_id) continue; // already backed by a real DB observation
      const title = String(zone.zone_name || '').trim();
      if (!title || existingTitles.has(title.toLowerCase())) continue;

      await pool.query(
        `INSERT INTO farm_observations (farm_id, title, observation_type, severity, notes, lat, lng, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'open')`,
        [
          farm.id,
          title,
          zone.issue_type || 'ai_detected',
          zone.severity || 'medium',
          `${zone.easiest_effective_method || ''} | Inputs: ${(zone.input_recommendations || []).join(', ')}`.trim(),
          Number(zone.lat ?? centroid.lat),
          Number(zone.lng ?? centroid.lng),
          ]
      );
      existingTitles.add(title.toLowerCase());
      syncedObservationsAdded += 1;
    }
  }

  const projectedNdvi = Number(aiHealth?.projected_ndvi_14d || 0);
  const estimatedYield = Number(aiHealth?.yield_detection?.estimated_yield_tons_per_ha || 0);
  const healthScore = Number(aiHealth?.predicted_health_score || 0);

  const snapshot = {
    model_version: aiConfig.model_version,
    synced_at: new Date().toISOString(),
    scene_id: latestScene?.id || null,
    scene_date: latestScene?.date || null,
    cloud_cover_pct: latestScene?.cloud_cover ?? null,
    cloud_url: latestScene?.visual_url || latestScene?.thumbnail_url || null,
    weather,
    crop_recommendation: cropRec,
    ai_health_prediction: aiHealth,
    ai_recommendations: aiRec,
    synced_observations_added: syncedObservationsAdded,
  };

  await pool.query(
    `INSERT INTO farm_coengine_snapshots
      (farm_id, scene_id, recommended_crop, health_score, predicted_ndvi_14d, estimated_yield_t_ha, snapshot, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
     ON CONFLICT (farm_id) DO UPDATE SET
       scene_id = EXCLUDED.scene_id,
       recommended_crop = EXCLUDED.recommended_crop,
       health_score = EXCLUDED.health_score,
       predicted_ndvi_14d = EXCLUDED.predicted_ndvi_14d,
       estimated_yield_t_ha = EXCLUDED.estimated_yield_t_ha,
       snapshot = EXCLUDED.snapshot,
       updated_at = NOW()`,
    [
      farm.id,
      latestScene?.id || '',
      cropRec?.recommended_crop || farm.crop_type || 'Maize',
      healthScore,
      projectedNdvi,
      estimatedYield,
      JSON.stringify(snapshot),
    ]
  );

  aiConfig.last_synced_at = snapshot.synced_at;

  return {
    farm_id: farm.id,
    farm_name: farm.farm_name,
    centroid,
    weather,
    crop_recommendation: cropRec,
    ai_health_prediction: aiHealth,
    ai_recommendations: aiRec,
    synced_observations_added: syncedObservationsAdded,
    ai_config: getAIConfig(),
  };
}
