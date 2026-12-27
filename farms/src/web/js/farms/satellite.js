import { apiFetch } from '../core/api.js';
import { escapeHtml } from '../core/dom.js';

const SAT_LAYERS = {
  'esri-world-imagery': {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Maxar Vivid (0.3m–0.5m)',
    maxZoom: 19,
    label: 'Esri World Imagery (0.3m–0.5m HD)',
  },
  'esri-clarity': {
    url: 'https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri Clarity (0.3m Ortho)',
    maxZoom: 19,
    label: 'Esri Clarity (0.3m Sharp Ortho)',
  },
  'sentinel2-cloudless': {
    url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2021_3857/default/g/{z}/{y}/{x}.jpg',
    attribution: 'Sentinel-2 cloudless &copy; EOX / ESA Copernicus (10m)',
    maxZoom: 15,
    label: 'Copernicus Sentinel-2 Cloudless (10m)',
  },
  'osm-reference': {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
    label: 'OpenStreetMap Reference',
  },
};

export function createSatellitePanel(hub) {
  const satMapEl = document.getElementById('sat-map');
  const satLayerSelect = document.getElementById('sat-layer-select');
  const satMapMetaEl = document.getElementById('sat-map-meta');
  const satScenesStripEl = document.getElementById('sat-scenes-strip');
  const btnSyncSentinel = document.getElementById('btn-sync-sentinel');

  let satMap = null;
  let satTileLayer = null;
  let satOverlayGroup = null;

  function setSatBaseLayer(layerKey) {
    if (!satMap || !window.L) return;
    const cfg = SAT_LAYERS[layerKey] || SAT_LAYERS['esri-world-imagery'];
    if (satTileLayer) satMap.removeLayer(satTileLayer);
    satTileLayer = window.L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    }).addTo(satMap);
    if (satMapMetaEl) {
      satMapMetaEl.textContent = `Active feed: ${cfg.label} · Free & keyless`;
    }
  }

  function initMap() {
    if (!satMapEl || !window.L) return;
    satMap = window.L.map(satMapEl, { zoomControl: true }).setView([hub.baseLat, hub.baseLng], 15);
    satOverlayGroup = window.L.layerGroup().addTo(satMap);
    setSatBaseLayer(satLayerSelect?.value || 'esri-world-imagery');
    satLayerSelect?.addEventListener('change', () => setSatBaseLayer(satLayerSelect.value));
  }

  function updateSatelliteMap(farm, observations = []) {
    if (!satMap || !satOverlayGroup || !window.L) return;
    satOverlayGroup.clearLayers();
    const coords = (farm?.coordinates || []).filter((c) => Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng)));
    if (coords.length >= 3) {
      const latLngs = coords.map((c) => [Number(c.lat), Number(c.lng)]);
      const poly = window.L.polygon(latLngs, {
        color: '#10b981',
        weight: 2.5,
        fillColor: '#10b981',
        fillOpacity: 0.16,
      }).addTo(satOverlayGroup);
      poly.bindPopup(`<strong>${escapeHtml(farm.farm_name || 'Farm Plot')}</strong><br/>${farm.area_hectares || '—'} ha · ${escapeHtml(farm.crop_type || '')}`);
      satMap.fitBounds(poly.getBounds(), { padding: [28, 28], maxZoom: 18 });
    } else if (coords.length > 0) {
      satMap.setView([Number(coords[0].lat), Number(coords[0].lng)], 16);
    }

    for (const obs of observations) {
      if (!Number.isFinite(Number(obs.lat)) || !Number.isFinite(Number(obs.lng))) continue;
      const color = obs.severity === 'high' ? '#ef4444' : obs.severity === 'medium' ? '#f59e0b' : '#38bdf8';
      window.L.circleMarker([Number(obs.lat), Number(obs.lng)], {
        radius: 6,
        color: '#ffffff',
        weight: 1.5,
        fillColor: color,
        fillOpacity: 0.92,
      })
        .bindPopup(`<strong>${escapeHtml(obs.title || 'Observation')}</strong><br/>${escapeHtml(obs.observation_type || '')} (${escapeHtml(obs.severity || 'low')})`)
        .addTo(satOverlayGroup);
    }
    setTimeout(() => satMap.invalidateSize(), 120);
  }

  async function loadSentinel2Scenes(centroid) {
    if (!satScenesStripEl || !centroid) return;
    const lat = Number(centroid.lat);
    const lng = Number(centroid.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    satScenesStripEl.innerHTML = '<div class="insight-tile" style="font-size: 0.82rem; color: var(--ink-secondary);">Querying Element84 Earth Search (Sentinel-2 L2A 10m)...</div>';
    try {
      const res = await apiFetch(`/farms/satellite-scenes?lat=${lat}&lng=${lng}&cloudMax=35&limit=4`);
      if (!res.ok) throw new Error('STAC request failed');
      const data = await res.json();
      const scenes = data.scenes || [];
      if (!scenes.length) {
        satScenesStripEl.innerHTML = `<div class="insight-tile" style="font-size: 0.82rem; color: var(--ink-secondary);">No recent cloud-free Sentinel-2 scenes cached (${escapeHtml(data.source || 'offline')}). High-res Esri basemap remains active.</div>`;
        return;
      }
      satScenesStripEl.innerHTML = scenes
        .map(
          (sc) => `
          <div class="insight-tile" style="display: grid; gap: 0.35rem;">
            ${sc.thumbnail_url ? `<img src="${escapeHtml(sc.thumbnail_url)}" alt="Sentinel-2 pass ${escapeHtml(sc.date)}" style="width: 100%; height: 96px; object-fit: cover; border-radius: 4px;" loading="lazy" />` : ''}
            <div class="insight-tile__label">${escapeHtml(sc.date)} · ${escapeHtml(sc.platform)}</div>
            <div style="font-size: 0.84rem; font-weight: 600; color: var(--ink-primary);">Cloud: ${sc.cloud_cover ?? '—'}% · ${sc.resolution_m}m</div>
            <div class="insight-tile__sub">Tile ${escapeHtml(sc.mgrs_tile)} · Sun ${sc.sun_elevation ?? '—'}&deg;</div>
          </div>`
        )
        .join('');
    } catch {
      satScenesStripEl.innerHTML = '<div class="insight-tile" style="font-size: 0.82rem; color: var(--ink-secondary);">Sentinel-2 STAC offline; using cached local indices &amp; Esri tiles.</div>';
    }
  }

  btnSyncSentinel?.addEventListener('click', async () => {
    const farmId = hub.activeFarm?.id;
    if (!farmId) {
      if (satMapMetaEl) satMapMetaEl.textContent = 'Select a farm before syncing a Sentinel-2 pass.';
      return;
    }
    const origText = btnSyncSentinel.textContent;
    btnSyncSentinel.disabled = true;
    btnSyncSentinel.textContent = 'Syncing Cloud + Co-Engines...';
    try {
      const syncRes = await apiFetch(`/farms/${farmId}/satellite-sync`, { method: 'POST' });
      if (syncRes.ok) {
        const syncData = await syncRes.json();
        if (satMapMetaEl) {
          const source = syncData.index_source === 'stac-band-derived'
            ? 'measured from Sentinel-2 bands'
            : syncData.index_source === 'stac-band-partial'
              ? 'partly measured'
              : 'estimated';
          satMapMetaEl.textContent =
            `Scene ${syncData.scene_id || '—'} · indices ${source}` +
            (syncData.new_pass_ingested ? ' · new pass ingested' : ' · latest pass already stored');
        }
        await hub.insights.loadFarmInsights(farmId);
      }
    } catch {
      // fallback to scene preview refresh
    } finally {
      btnSyncSentinel.disabled = false;
      btnSyncSentinel.textContent = origText;
    }
    const coords = hub.activeFarm?.coordinates || [];
    const centroid = coords.length
      ? {
          lat: coords.reduce((s, c) => s + Number(c.lat), 0) / coords.length,
          lng: coords.reduce((s, c) => s + Number(c.lng), 0) / coords.length,
        }
      : { lat: hub.baseLat, lng: hub.baseLng };
    loadSentinel2Scenes(centroid);
  });

  return { initMap, setSatBaseLayer, updateSatelliteMap, loadSentinel2Scenes };
}
