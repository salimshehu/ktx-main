import { apiFetch } from '../core/api.js';
import { escapeHtml } from '../core/dom.js';
import { readCache, writeCache } from '../core/offline.js';

function weatherIcon(code) {
  const n = Number(code);
  if (!Number.isFinite(n)) return '&#9729;';
  if (n === 0 || n === 1) return '&#9728;';
  if (n === 2) return '&#9925;';
  if (n === 3 || n === 45 || n === 48) return '&#9729;';
  if (n >= 95) return '&#9928;';
  if (n >= 51 && n <= 86) return '&#127783;';
  return '&#9925;';
}

function formatDayLabel(dateStr, index) {
  if (index === 0) return 'Today';
  const parsed = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return String(dateStr || '—');
  return parsed.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function formatObservedTime(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr).replace('T', ' ').slice(0, 16);
  return d.toLocaleString('en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function createWeatherDashboard(hub) {
  const els = {
    sourceBadge: document.getElementById('dash-weather-source'),
    locationLabel: document.getElementById('dash-weather-location'),
    temp: document.getElementById('dash-weather-temp'),
    condition: document.getElementById('dash-weather-condition'),
    metrics: document.getElementById('dash-weather-metrics'),
    refreshBtn: document.getElementById('btn-refresh-weather'),
    cropStatus: document.getElementById('dash-crop-status'),
    cropScore: document.getElementById('dash-crop-score'),
    cropNdvi: document.getElementById('dash-crop-ndvi'),
    cropMeta: document.getElementById('dash-crop-meta'),
    cropRisks: document.getElementById('dash-crop-risks'),
    forecastNdvi: document.getElementById('dash-forecast-ndvi'),
    forecastNote: document.getElementById('dash-forecast-note'),
    alertsList: document.getElementById('dash-weather-alerts'),
    forecastStrip: document.getElementById('dash-forecast-strip'),
  };

  let lastWeather = null;
  let lastCentroid = null;
  let lastLocationLabel = '';

  function renderWeather(weather, { locationLabel = '', centroid = null, isPreview = false } = {}) {
    if (!els.temp || !weather) return;
    lastWeather = weather;
    if (centroid) lastCentroid = centroid;
    if (locationLabel) lastLocationLabel = locationLabel;

    const isLive = String(weather.source || '').toLowerCase().includes('open-meteo');
    if (els.sourceBadge) {
      els.sourceBadge.textContent = isLive ? 'LIVE · Open-Meteo' : 'OFFLINE · Cached/Fallback';
      els.sourceBadge.className = `live-badge ${isLive ? 'live-badge--ok' : 'live-badge--warn'}`;
    }

    if (els.locationLabel) {
      const coordsText = lastCentroid ? ` (${lastCentroid.lat}°, ${lastCentroid.lng}°)` : '';
      const timeText = weather.observed_at ? ` · Updated ${formatObservedTime(weather.observed_at)}` : '';
      const prefix = isPreview ? 'Preview: ' : '';
      els.locationLabel.textContent = `${prefix}${lastLocationLabel || 'Field Location'}${coordsText}${timeText}`;
    }

    const tempVal = Number.isFinite(Number(weather.temperature_c)) ? `${Math.round(Number(weather.temperature_c))}°C` : '—';
    els.temp.innerHTML = `${weatherIcon(weather.weather_code)} ${escapeHtml(tempVal)}`;

    if (els.condition) {
      const feels = Number.isFinite(Number(weather.feels_like_c)) ? ` · Feels ${Math.round(Number(weather.feels_like_c))}°C` : '';
      els.condition.textContent = `${weather.condition || weather.forecast || 'Clear'}${feels}`;
    }

    if (els.metrics) {
      const items = [
        ['Humidity', Number.isFinite(Number(weather.humidity_pct)) ? `${Math.round(Number(weather.humidity_pct))}%` : '—'],
        ['Rain Chance', Number.isFinite(Number(weather.rain_probability_pct)) ? `${Math.round(Number(weather.rain_probability_pct))}%` : '—'],
        ['Rainfall Now', Number.isFinite(Number(weather.precipitation_mm)) ? `${Number(weather.precipitation_mm).toFixed(1)} mm` : '—'],
        ['Wind', Number.isFinite(Number(weather.wind_speed_kmh)) ? `${Math.round(Number(weather.wind_speed_kmh))} km/h` : '—'],
        ['Cloud Cover', Number.isFinite(Number(weather.cloud_cover_pct)) ? `${Math.round(Number(weather.cloud_cover_pct))}%` : '—'],
        ['Soil Moisture', Number.isFinite(Number(weather.soil_moisture_pct)) ? `${Math.round(Number(weather.soil_moisture_pct))}%` : '—'],
      ];
      els.metrics.innerHTML = items
        .map(
          ([label, val]) =>
            `<div class="live-metric"><span class="live-metric__label">${escapeHtml(label)}</span><strong class="live-metric__val">${escapeHtml(val)}</strong></div>`
        )
        .join('');
    }

    if (els.forecastNote) {
      els.forecastNote.textContent = weather.forecast || 'No outlook summary available.';
    }

    if (els.alertsList) {
      const alerts = Array.isArray(weather.alerts) ? weather.alerts : [];
      if (!alerts.length) {
        els.alertsList.innerHTML = '<div class="live-alert live-alert--info">No weather hazards flagged for the next 72 hours.</div>';
      } else {
        els.alertsList.innerHTML = alerts
          .map(
            (a) =>
              `<div class="live-alert live-alert--${escapeHtml(a.level || 'info')}"><strong>${escapeHtml(a.title)}:</strong> ${escapeHtml(a.message)}</div>`
          )
          .join('');
      }
    }

    if (els.forecastStrip) {
      const days = Array.isArray(weather.daily_forecast) ? weather.daily_forecast : [];
      if (!days.length) {
        els.forecastStrip.innerHTML =
          '<div class="insight-tile" style="font-size: 0.82rem; color: var(--ink-secondary);">Daily forecast unavailable offline. Reconnect and refresh weather.</div>';
      } else {
        els.forecastStrip.innerHTML = days
          .map((d, i) => {
            const wind = Number.isFinite(Number(d.wind_speed_kmh)) ? `${Math.round(Number(d.wind_speed_kmh))} km/h` : '—';
            return `
              <div class="forecast-day${i === 0 ? ' forecast-day--today' : ''}">
                <div class="forecast-day__date">${escapeHtml(formatDayLabel(d.date, i))}</div>
                <div class="forecast-day__icon" aria-hidden="true">${weatherIcon(d.weather_code)}</div>
                <div class="forecast-day__cond">${escapeHtml(d.condition || 'Fair')}</div>
                <div class="forecast-day__temps"><strong>${escapeHtml(String(d.temp_max_c))}°</strong> / ${escapeHtml(String(d.temp_min_c))}°</div>
                <div class="forecast-day__meta">Rain ${escapeHtml(String(d.rain_probability_pct ?? 0))}% · ${escapeHtml(Number(d.precipitation_mm || 0).toFixed(1))} mm</div>
                <div class="forecast-day__meta">Wind ${escapeHtml(wind)}</div>
              </div>
            `;
          })
          .join('');
      }
    }
  }

  function renderCropHealth({ farm = null, cropHealth = null, ai = null, observations = [] } = {}) {
    if (!els.cropScore) return;
    if (!farm || (!cropHealth && !ai)) {
      return;
    }

    const score = Number(ai?.predicted_health_score);
    const hasScore = Number.isFinite(score);
    const statusText = ai?.predicted_status || cropHealth?.status || 'Monitoring Active';
    const ndviNow = ai?.spectral_indices?.ndvi ?? cropHealth?.ndvi ?? '—';
    const ndreNow = ai?.spectral_indices?.ndre;
    const ndwiNow = ai?.spectral_indices?.ndwi;

    els.cropScore.textContent = hasScore ? `${score}/100` : `NDVI ${ndviNow}`;
    if (els.cropStatus) {
      els.cropStatus.textContent = statusText;
      els.cropStatus.className = `live-badge ${
        !hasScore || score >= 75 ? 'live-badge--ok' : score >= 55 ? 'live-badge--warn' : 'live-badge--danger'
      }`;
    }

    if (els.cropNdvi) {
      const sourceLabel =
        ai?.spectral_source === 'stac-band-derived'
          ? 'measured'
          : ai?.spectral_source === 'stac-band-partial'
            ? 'partly measured'
            : 'estimated';
      els.cropNdvi.textContent =
        ndreNow !== undefined && ndwiNow !== undefined
          ? `NDVI ${ndviNow} · NDRE ${ndreNow} · NDWI ${ndwiNow} (${sourceLabel})`
          : `NDVI ${ndviNow} · ${farm.crop_type || 'Crop'} · ${farm.area_hectares || 0} ha`;
    }

    if (els.cropMeta) {
      const openObs = (Array.isArray(observations) ? observations : []).filter((o) => o.status === 'open').length;
      const yieldText = ai?.yield_detection
        ? `${ai.yield_detection.estimated_yield_tons_per_ha} t/ha est.`
        : 'Yield pending';
      els.cropMeta.textContent = `${farm.farm_name} (${farm.crop_type}) · ${yieldText} · ${openObs} open alert${openObs === 1 ? '' : 's'}`;
    }

    if (els.cropRisks) {
      if (ai?.risk_probabilities) {
        const r = ai.risk_probabilities;
        els.cropRisks.textContent = `Drought ${r.drought_stress_pct}% · Nutrient ${r.nutrient_stress_pct}% · Pest ${r.pest_disease_pct}%`;
      } else {
        els.cropRisks.textContent = cropHealth?.pest_risk || 'Select farm for full risk breakdown';
      }
    }

    if (els.forecastNdvi) {
      els.forecastNdvi.textContent =
        ai?.projected_ndvi_14d !== undefined ? `14-Day NDVI: ${ai.projected_ndvi_14d}` : '14-Day NDVI: —';
    }
  }

  function renderCropHealthPlaceholder(badgeText, headline, detail, ctaHtml = '') {
    if (!els.cropScore) return;
    if (els.cropStatus) {
      els.cropStatus.textContent = badgeText;
      els.cropStatus.className = 'live-badge live-badge--info';
    }
    els.cropScore.textContent = headline;
    if (els.cropNdvi) els.cropNdvi.textContent = detail;
    if (els.cropMeta) els.cropMeta.innerHTML = ctaHtml;
    if (els.cropRisks) els.cropRisks.textContent = 'Select a registered farm to load Drought, Nutrient & Pest risks.';
    if (els.forecastNdvi) els.forecastNdvi.textContent = '14-Day NDVI: —';
  }

  function renderCropHealthSignedOut() {
    renderCropHealthPlaceholder(
      'SIGN IN REQUIRED',
      'Your Crop Health',
      'Sign in and select a farm to view live NDVI, health score, yield estimate, and 14-day crop forecast.',
      '<a href="/register?service=farmS" style="color: var(--accent-pine); font-weight: 600;">Sign in or create a free account &rarr;</a>'
    );
  }

  function renderCropHealthNoFarm() {
    renderCropHealthPlaceholder(
      'NO FARM SELECTED',
      'Register a Farm',
      'Walk and register a farm boundary below to start live satellite crop health monitoring.',
      '<a href="#farm-reg-form" style="color: var(--accent-pine); font-weight: 600;">Map your farm boundary below &rarr;</a>'
    );
  }

  function syncLegacyWeatherTiles(weather) {
    if (!weather) return;
    const tempEl = document.getElementById('ins-temp');
    const forecastEl = document.getElementById('ins-forecast');
    const moistureEl = document.getElementById('ins-moisture');
    if (tempEl && Number.isFinite(Number(weather.temperature_c))) {
      tempEl.textContent = `${weather.temperature_c}°C · ${weather.rain_probability_pct ?? 0}% Rain`;
    }
    if (forecastEl && weather.forecast) {
      forecastEl.textContent = weather.forecast;
    }
    if (moistureEl && Number.isFinite(Number(weather.soil_moisture_pct))) {
      moistureEl.textContent = `${weather.soil_moisture_pct}%`;
    }
  }

  async function loadPreviewWeather(lat = hub.baseLat || 11.98, lng = hub.baseLng || 8.52) {
    try {
      const res = await apiFetch(`/weather?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`);
      if (res.ok) {
        const data = await res.json();
        writeCache({ lastWeather: data });
        renderWeather(data.weather, {
          locationLabel: 'Kano Region',
          centroid: data.centroid,
          isPreview: true,
        });
        return data.weather;
      }
    } catch {
      const cached = readCache().lastWeather;
      if (cached?.weather) {
        renderWeather(cached.weather, {
          locationLabel: 'Kano Region (Cached)',
          centroid: cached.centroid,
          isPreview: true,
        });
        return cached.weather;
      }
    }
    return null;
  }

  async function refreshWeather() {
    if (els.refreshBtn) {
      els.refreshBtn.disabled = true;
      els.refreshBtn.textContent = 'Refreshing...';
    }
    try {
      if (hub.activeFarm?.id) {
        const res = await apiFetch(`/farms/${hub.activeFarm.id}/weather`);
        if (res.ok) {
          const data = await res.json();
          writeCache({ lastWeather: data });
          renderWeather(data.weather, {
            locationLabel: data.farm_name || hub.activeFarm.farm_name,
            centroid: data.centroid,
            isPreview: false,
          });
          syncLegacyWeatherTiles(data.weather);
          return;
        }
      }
      await loadPreviewWeather();
    } catch {
      if (lastWeather) {
        renderWeather(lastWeather, { locationLabel: lastLocationLabel, centroid: lastCentroid });
      }
    } finally {
      if (els.refreshBtn) {
        els.refreshBtn.disabled = false;
        els.refreshBtn.textContent = 'Refresh Weather';
      }
    }
  }

  function init() {
    const cached = readCache().lastWeather;
    if (cached?.weather) {
      renderWeather(cached.weather, {
        locationLabel: cached.farm_name || 'Kano Region',
        centroid: cached.centroid,
        isPreview: !cached.farm_id,
      });
    }
    els.refreshBtn?.addEventListener('click', refreshWeather);
  }

  return {
    init,
    renderWeather,
    renderCropHealth,
    renderCropHealthSignedOut,
    renderCropHealthNoFarm,
    loadPreviewWeather,
    refreshWeather,
  };
}
