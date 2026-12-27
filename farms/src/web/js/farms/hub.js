import { apiFetch } from '../core/api.js';
import {
  readCache,
  writeCache,
  readSyncQueue,
  writeSyncQueue,
  updateOfflineBadge,
} from '../core/offline.js';
import { createWalkMapper } from './walkMapper.js';
import { createSatellitePanel } from './satellite.js';
import { createObservationNavigator } from './navigator.js';
import { createAiHealthPanel } from './aiHealth.js';
import { createFarmInsights } from './insights.js';
import { createWeatherDashboard } from './weather.js';

export async function initFarmerHub() {
  const canvas = document.getElementById('walk-canvas');
  const form = document.getElementById('farm-reg-form');
  const farmSelect = document.getElementById('registered-farm-select');
  if (!canvas || !form || !farmSelect) return;

  const hub = {
    points: [],
    baseLat: 11.98,
    baseLng: 8.52,
    cachedFarms: readCache().farms || [],
    cachedHistorical: readCache().historicalRecords || [],
    cachedSatelliteHistory: readCache().satelliteHistory || [],
    activeFarm: null,
    activeObservations: [],
    currentWalkerPos: null,
    gpsWatchId: null,
    updateOfflineBadge,
    queueResolveObservation(farmId, obsId) {
      const q = readSyncQueue();
      q.push({ type: 'resolve_observation', farmId, obsId });
      writeSyncQueue(q);
    },
  };

  const feedback = document.getElementById('farm-reg-feedback');
  const signinHint = document.getElementById('farm-signin-hint');

  hub.setSignedIn = (signedIn) => {
    hub.signedIn = signedIn;
    if (signinHint) signinHint.hidden = signedIn;
  };

  hub.walk = createWalkMapper(hub);
  hub.satellite = createSatellitePanel(hub);
  hub.navigator = createObservationNavigator(hub);
  hub.aiHealth = createAiHealthPanel(hub);
  hub.weather = createWeatherDashboard(hub);
  hub.insights = createFarmInsights(hub);

  hub.weather.init();
  hub.satellite.initMap();
  updateOfflineBadge();

  // Fetch & cache historical records for offline crop suitability
  try {
    const hRes = await apiFetch('/farms/historical-records');
    if (hRes.ok) {
      hub.cachedHistorical = (await hRes.json()).records || [];
      writeCache({ historicalRecords: hub.cachedHistorical });
    }
  } catch {
    // use cachedHistorical
  }

  // Fetch & cache historical satellite imagery for offline AI health prediction
  try {
    const sRes = await apiFetch('/farms/satellite-history');
    if (sRes.ok) {
      hub.cachedSatelliteHistory = (await sRes.json()).records || [];
      writeCache({ satelliteHistory: hub.cachedSatelliteHistory });
    }
  } catch {
    // use cachedSatelliteHistory
  }

  hub.walk.drawWalkCanvas();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const farmer_name = form.farmer_name.value.trim();
    const phone_number = form.phone_number.value.trim();
    const location = form.location.value.trim();
    const id_type = form.id_type.value;
    const id_number = form.id_number.value.trim();
    const farm_name = form.farm_name.value.trim();
    const crop_type = form.crop_type.value;
    const plan_tier = form.plan_tier.value;
    const area_hectares = hub.walk.computeAreaHectares(hub.points);

    if (!farmer_name || !phone_number || !location || !id_number || !farm_name || hub.points.length < 3 || area_hectares <= 0) {
      feedback.textContent = 'Please enter farmer name, phone, location, NIN/ID number, farm name, and map at least 3 GPS points.';
      feedback.classList.add('is-visible');
      return;
    }

    const coordinates = hub.points.map((p) => ({ lat: p.lat, lng: p.lng }));
    const payload = { farmer_name, phone_number, location, id_type, id_number, farm_name, crop_type, plan_tier, coordinates, area_hectares };

    try {
      const res = await apiFetch('/farms', { method: 'POST', body: payload });
      if (res.status === 401) {
        feedback.textContent = 'Please sign in or create an account before registering a farm.';
        feedback.classList.add('is-visible');
        return;
      }
      if (res.ok) {
        const saved = await res.json();
        feedback.textContent = `Registered "${farm_name}" (${area_hectares} ha) to farmS! ${id_type} (${id_number}) queued for verification.`;
        feedback.classList.add('is-visible');
        form.reset();
        hub.points = [];
        hub.walk.drawWalkCanvas();
        await hub.insights.loadRegisteredFarms(saved.farm.id);
        return;
      }
    } catch {
      // Queue offline farm registration
      const q = readSyncQueue();
      q.push({ type: 'register_farm', payload });
      writeSyncQueue(q);
      const tempId = Date.now();
      hub.cachedFarms.unshift({ id: tempId, farm_name, crop_type, plan_tier, coordinates, area_hectares });
      writeCache({ farms: hub.cachedFarms });
      updateOfflineBadge();
      feedback.textContent = `Saved "${farm_name}" offline! Will auto-sync when online.`;
      feedback.classList.add('is-visible');
      form.reset();
      hub.points = [];
      hub.walk.drawWalkCanvas();
      await hub.insights.loadRegisteredFarms(tempId);
    }
  });

  window.addEventListener('online', async () => {
    const queue = readSyncQueue();
    if (!queue.length) {
      updateOfflineBadge();
      return;
    }
    const remaining = [];
    for (const item of queue) {
      try {
        if (item.type === 'register_farm') {
          await apiFetch('/farms', { method: 'POST', body: item.payload });
        } else if (item.type === 'resolve_observation') {
          await apiFetch(`/farms/${item.farmId}/observations/${item.obsId}/resolve`, { method: 'POST' });
        }
      } catch {
        remaining.push(item);
      }
    }
    writeSyncQueue(remaining);
    updateOfflineBadge();
    await hub.insights.loadRegisteredFarms();
  });

  window.addEventListener('offline', updateOfflineBadge);

  await hub.insights.loadRegisteredFarms();
}
