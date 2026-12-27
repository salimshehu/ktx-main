import { apiFetch } from '../core/api.js';
import { escapeHtml } from '../core/dom.js';
import { readCache, writeCache } from '../core/offline.js';
import { recommendBestCrop } from '/src/shared/cropAdvisor.js';
import { predictAndInterpretFarmHealth } from '/src/shared/farmHealthAI.js';

export function createFarmInsights(hub) {
  const farmSelect = document.getElementById('registered-farm-select');

  async function loadRegisteredFarms(selectId) {
    try {
      const res = await apiFetch('/farms');
      if (res.status === 401) {
        hub.setSignedIn(false);
        hub.cachedFarms = [];
        writeCache({ farms: [] });
        farmSelect.innerHTML = '<option value="">Sign in to view your farms</option>';
        hub.weather?.renderCropHealthSignedOut();
        await hub.weather?.loadPreviewWeather();
        return;
      }
      if (res.ok) {
        hub.setSignedIn(true);
        hub.cachedFarms = (await res.json()).farms || [];
        writeCache({ farms: hub.cachedFarms });
      }
    } catch {
      // use cachedFarms
    }

    if (!hub.cachedFarms.length) {
      farmSelect.innerHTML = '<option value="">No farms registered</option>';
      hub.weather?.renderCropHealthNoFarm();
      await hub.weather?.loadPreviewWeather();
      return;
    }
    farmSelect.innerHTML = hub.cachedFarms
      .map((f) => `<option value="${f.id}">${escapeHtml(f.farm_name)} (${escapeHtml(f.crop_type)} · ${f.area_hectares} ha)</option>`)
      .join('');
    if (selectId) farmSelect.value = String(selectId);
    await loadFarmInsights(farmSelect.value);
  }

  async function loadFarmInsights(farmId) {
    if (!farmId) return;
    hub.activeFarm = hub.cachedFarms.find((f) => String(f.id) === String(farmId)) || null;
    let d = null;

    try {
      const res = await apiFetch(`/farms/${farmId}/insights`);
      if (res.ok) {
        d = await res.json();
        const cache = readCache();
        writeCache({ insightsByFarm: { ...(cache.insightsByFarm || {}), [farmId]: d } });
      }
    } catch {
      d = (readCache().insightsByFarm || {})[farmId] || null;
    }

    if (!d && hub.activeFarm) {
      const rec = recommendBestCrop(hub.cachedHistorical, hub.activeFarm.coordinates || []);
      const offlineWeather = { temperature_c: rec.field_summary.temperature_c, rain_probability_pct: 35, humidity_pct: 55, forecast: 'Offline cached forecast' };
      const offlineAi = predictAndInterpretFarmHealth(hub.cachedSatelliteHistory, offlineWeather, hub.activeFarm.coordinates || [], hub.activeFarm.crop_type);
      d = {
        farm_name: hub.activeFarm.farm_name,
        area_hectares: hub.activeFarm.area_hectares,
        plan_tier: hub.activeFarm.plan_tier,
        centroid: rec.centroid,
        weather: offlineWeather,
        crop_health: { ndvi: 0.78, status: 'Healthy Canopy (Cached)', soil_moisture_pct: rec.field_summary.soil_moisture_pct, irrigation_advisory: 'Offline schedule', pest_risk: 'Cached advisory', agronomist_note: 'Offline mode active.' },
        crop_recommendation: rec,
        ai_health_prediction: offlineAi,
      };
    }

    await hub.navigator.loadObservations(farmId);

    if (d) {
      document.getElementById('farm-meta-bar').textContent =
        `${d.farm_name} · ${d.area_hectares} ha · GPS (${d.centroid.lat}°, ${d.centroid.lng}°) · ${d.plan_tier.toUpperCase()}`;
      document.getElementById('ins-temp').textContent = `${d.weather.temperature_c}°C · ${d.weather.rain_probability_pct}% Rain`;
      document.getElementById('ins-forecast').textContent = d.weather.forecast;
      document.getElementById('ins-ndvi').textContent = `NDVI ${d.crop_health.ndvi}`;
      document.getElementById('ins-ndvi-status').textContent = d.crop_health.status;
      document.getElementById('ins-moisture').textContent = `${d.crop_health.soil_moisture_pct}%`;
      document.getElementById('ins-irrigation').textContent = d.crop_health.irrigation_advisory;
      document.getElementById('ins-pest').textContent = d.crop_health.pest_risk;
      document.getElementById('ins-agronomist').textContent = d.crop_health.agronomist_note;

      if (d.crop_recommendation) {
        document.getElementById('ins-best-crop').textContent = `${d.crop_recommendation.recommended_crop} (${d.crop_recommendation.confidence_score}%)`;
        document.getElementById('ins-best-crop-sub').textContent = `Alt: ${d.crop_recommendation.alternative_crop} · ${d.crop_recommendation.field_summary.historical_samples} historical records`;
      }

      const ai =
        d.ai_health_prediction ||
        (hub.activeFarm
          ? predictAndInterpretFarmHealth(hub.cachedSatelliteHistory, d.weather, hub.activeFarm.coordinates || [], hub.activeFarm.crop_type, {
              observations: hub.activeObservations,
              area_hectares: hub.activeFarm.area_hectares,
            })
          : null);
      if (ai) hub.aiHealth.renderAiHealthPrediction(ai, d.weather);
      if (hub.weather) {
        writeCache({ lastWeather: { farm_id: hub.activeFarm?.id, farm_name: d.farm_name, centroid: d.centroid, weather: d.weather } });
        hub.weather.renderWeather(d.weather, {
          locationLabel: d.farm_name,
          centroid: d.centroid,
          isPreview: false,
        });
        hub.weather.renderCropHealth({
          farm: hub.activeFarm,
          cropHealth: d.crop_health,
          ai,
          observations: hub.activeObservations,
        });
      }
      hub.satellite.updateSatelliteMap(hub.activeFarm, hub.activeObservations);
      if (d.centroid) hub.satellite.loadSentinel2Scenes(d.centroid);
    } else if (hub.activeFarm) {
      hub.satellite.updateSatelliteMap(hub.activeFarm, hub.activeObservations);
    }
  }

  farmSelect?.addEventListener('change', () => loadFarmInsights(farmSelect.value));

  return { loadRegisteredFarms, loadFarmInsights };
}
