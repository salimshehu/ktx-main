import { apiFetch } from '../core/api.js';
import { escapeHtml } from '../core/dom.js';
import { readCache, writeCache } from '../core/offline.js';
import { getNavigationGuidance } from '/src/shared/fieldNavigator.js';

export function createObservationNavigator(hub) {
  const obsSelect = document.getElementById('obs-select');
  const obsCanvas = document.getElementById('obs-nav-canvas');
  const obsGuidanceEl = document.getElementById('obs-nav-guidance');
  const obsDetailsEl = document.getElementById('obs-nav-details');
  const btnObsGps = document.getElementById('btn-obs-gps');
  const btnObsSim = document.getElementById('btn-obs-sim');
  const btnObsResolve = document.getElementById('btn-obs-resolve');
  const obsCtx = obsCanvas?.getContext('2d');

  function drawObsMap() {
    if (!obsCtx || !obsCanvas) return;
    obsCtx.fillStyle = '#FAF9F5';
    obsCtx.fillRect(0, 0, obsCanvas.width, obsCanvas.height);

    if (!hub.activeFarm || !Array.isArray(hub.activeFarm.coordinates) || hub.activeFarm.coordinates.length < 3) return;

    const allPts = [...hub.activeFarm.coordinates, ...hub.activeObservations, ...(hub.currentWalkerPos ? [hub.currentWalkerPos] : [])];
    const lats = allPts.map((p) => Number(p.lat));
    const lngs = allPts.map((p) => Number(p.lng));
    const minLat = Math.min(...lats) - 0.0006;
    const maxLat = Math.max(...lats) + 0.0006;
    const minLng = Math.min(...lngs) - 0.0006;
    const maxLng = Math.max(...lngs) + 0.0006;

    const project = (pt) => ({
      x: 24 + ((Number(pt.lng) - minLng) / Math.max(0.0001, maxLng - minLng)) * (obsCanvas.width - 48),
      y: obsCanvas.height - 24 - ((Number(pt.lat) - minLat) / Math.max(0.0001, maxLat - minLat)) * (obsCanvas.height - 48),
    });

    // Draw farm polygon
    obsCtx.beginPath();
    hub.activeFarm.coordinates.forEach((c, idx) => {
      const p = project(c);
      if (idx === 0) obsCtx.moveTo(p.x, p.y);
      else obsCtx.lineTo(p.x, p.y);
    });
    obsCtx.closePath();
    obsCtx.fillStyle = 'rgba(31, 74, 56, 0.1)';
    obsCtx.fill();
    obsCtx.strokeStyle = '#1F4A38';
    obsCtx.lineWidth = 2;
    obsCtx.stroke();

    const selectedId = Number(obsSelect?.value);
    const targetObs = hub.activeObservations.find((o) => o.id === selectedId);

    // Draw line from walker to target observation
    if (hub.currentWalkerPos && targetObs) {
      const wP = project(hub.currentWalkerPos);
      const tP = project(targetObs);
      obsCtx.beginPath();
      obsCtx.setLineDash([5, 4]);
      obsCtx.moveTo(wP.x, wP.y);
      obsCtx.lineTo(tP.x, tP.y);
      obsCtx.strokeStyle = '#B56734';
      obsCtx.lineWidth = 2;
      obsCtx.stroke();
      obsCtx.setLineDash([]);
    }

    // Draw observations
    hub.activeObservations.forEach((o) => {
      const p = project(o);
      obsCtx.beginPath();
      obsCtx.arc(p.x, p.y, o.id === selectedId ? 7 : 5, 0, Math.PI * 2);
      obsCtx.fillStyle = o.status === 'resolved' ? '#676E69' : '#B56734';
      obsCtx.fill();
    });

    // Draw farmer walker position
    if (hub.currentWalkerPos) {
      const wP = project(hub.currentWalkerPos);
      obsCtx.beginPath();
      obsCtx.arc(wP.x, wP.y, 6, 0, Math.PI * 2);
      obsCtx.fillStyle = '#1F4A38';
      obsCtx.fill();
      obsCtx.strokeStyle = '#FFFFFF';
      obsCtx.lineWidth = 2;
      obsCtx.stroke();
    }
  }

  function updateNavGuidance(headingDeg) {
    if (!obsSelect || !obsGuidanceEl || !obsDetailsEl) return;
    const selectedId = Number(obsSelect.value);
    const target = hub.activeObservations.find((o) => o.id === selectedId);
    if (!target || !hub.currentWalkerPos) {
      obsGuidanceEl.textContent = 'No open observations for this farm.';
      obsDetailsEl.textContent = '—';
      drawObsMap();
      return;
    }
    const nav = getNavigationGuidance(hub.currentWalkerPos, target, {
      headingDeg,
      polygon: hub.activeFarm?.coordinates || [],
    });
    obsGuidanceEl.textContent = nav.instruction;
    obsDetailsEl.textContent = `${target.observation_type.toUpperCase()} · Severity: ${target.severity} · ${target.notes}`;
    drawObsMap();
  }

  async function loadObservations(farmId) {
    if (!obsSelect) return;
    let obs = [];
    try {
      const res = await apiFetch(`/farms/${farmId}/observations`);
      if (res.ok) {
        obs = (await res.json()).observations || [];
        const cache = readCache();
        writeCache({ observationsByFarm: { ...(cache.observationsByFarm || {}), [farmId]: obs } });
      }
    } catch {
      obs = (readCache().observationsByFarm || {})[farmId] || [];
    }

    hub.activeObservations = obs;
    if (!obs.length) {
      obsSelect.innerHTML = '<option value="">No observations</option>';
      updateNavGuidance();
      return;
    }

    obsSelect.innerHTML = obs
      .map((o) => `<option value="${o.id}">${escapeHtml(o.title)} [${o.status.toUpperCase()}]</option>`)
      .join('');

    if (hub.activeFarm?.coordinates?.length) {
      hub.currentWalkerPos = { ...hub.activeFarm.coordinates[0] };
    }
    updateNavGuidance();
  }

  obsSelect?.addEventListener('change', () => updateNavGuidance());

  btnObsSim?.addEventListener('click', () => {
    const target = hub.activeObservations.find((o) => o.id === Number(obsSelect?.value));
    if (!target || !hub.currentWalkerPos) return;
    hub.currentWalkerPos = {
      lat: hub.currentWalkerPos.lat + (Number(target.lat) - hub.currentWalkerPos.lat) * 0.4,
      lng: hub.currentWalkerPos.lng + (Number(target.lng) - hub.currentWalkerPos.lng) * 0.4,
    };
    updateNavGuidance();
  });

  btnObsGps?.addEventListener('click', () => {
    if (!navigator.geolocation) {
      btnObsSim?.click();
      return;
    }
    if (hub.gpsWatchId != null) navigator.geolocation.clearWatch(hub.gpsWatchId);
    hub.gpsWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        hub.currentWalkerPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        updateNavGuidance(pos.coords.heading);
      },
      () => btnObsSim?.click(),
      { enableHighAccuracy: true, timeout: 4000 }
    );
  });

  btnObsResolve?.addEventListener('click', async () => {
    const obsId = Number(obsSelect?.value);
    if (!hub.activeFarm || !obsId) return;
    try {
      const res = await apiFetch(`/farms/${hub.activeFarm.id}/observations/${obsId}/resolve`, { method: 'POST' });
      if (res.ok) {
        await loadObservations(hub.activeFarm.id);
        return;
      }
    } catch {
      // Queue offline resolution
      hub.queueResolveObservation(hub.activeFarm.id, obsId);
      hub.activeObservations = hub.activeObservations.map((o) => (o.id === obsId ? { ...o, status: 'resolved' } : o));
      hub.updateOfflineBadge();
      updateNavGuidance();
    }
  });

  return { drawObsMap, updateNavGuidance, loadObservations };
}
