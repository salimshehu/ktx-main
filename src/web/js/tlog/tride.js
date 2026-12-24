import { apiFetch } from '../core/api.js';
import { escapeHtml } from '../core/dom.js';

const PRESETS = {
  kano: { pickup: 'Dawakin Tofa Agro Hub', dropoff: 'Kano Dawanau Grain Market', pLat: 11.9812, pLng: 8.5201, dLat: 12.045, dLng: 8.481 },
  abuja: { pickup: 'Abuja Wuse II Terminal', dropoff: 'Garki Area 11 Hub', pLat: 9.0765, pLng: 7.4799, dLat: 9.0358, dLng: 7.4951 },
  lagos: { pickup: 'Ikeja Logistics Hub', dropoff: 'Apapa Port Terminal', pLat: 6.6018, pLng: 3.3515, dLat: 6.4488, dLng: 3.359 },
};

export function initTlogTRideConsole() {
  const form = document.getElementById('tride-booking-form');
  const listEl = document.getElementById('tride-dispatches-list');
  if (!form || !listEl) return;

  const presetSel = document.getElementById('tride-route-preset');
  const pickupInput = document.getElementById('tride-pickup');
  const dropoffInput = document.getElementById('tride-dropoff');
  const pLatInput = document.getElementById('tride-pickup-lat');
  const pLngInput = document.getElementById('tride-pickup-lng');
  const dLatInput = document.getElementById('tride-dropoff-lat');
  const dLngInput = document.getElementById('tride-dropoff-lng');
  const quoteBtn = document.getElementById('btn-tride-quote');
  const quoteValEl = document.getElementById('tride-quote-val');
  const quoteSubEl = document.getElementById('tride-quote-sub');
  const refreshBtn = document.getElementById('btn-tride-refresh');
  const feedbackEl = document.getElementById('tride-feedback');

  async function refreshQuote() {
    try {
      const res = await apiFetch('/tlog/quote', {
        method: 'POST',
        body: {
          ride_type: form.ride_type.value,
          pickup_lat: Number(pLatInput.value),
          pickup_lng: Number(pLngInput.value),
          dropoff_lat: Number(dLatInput.value),
          dropoff_lng: Number(dLngInput.value),
        },
      });
      if (!res.ok) return;
      const q = await res.json();
      if (quoteValEl) quoteValEl.textContent = `₦${Number(q.estimated_fare_ngn).toLocaleString()} · ${q.eta_minutes} min ETA`;
      if (quoteSubEl) quoteSubEl.textContent = `${q.service_label} · ${q.distance_km} km GPS route`;
    } catch {
      // ignore offline
    }
  }

  presetSel?.addEventListener('change', () => {
    const p = PRESETS[presetSel.value];
    if (!p) return;
    pickupInput.value = p.pickup;
    dropoffInput.value = p.dropoff;
    pLatInput.value = String(p.pLat);
    pLngInput.value = String(p.pLng);
    dLatInput.value = String(p.dLat);
    dLngInput.value = String(p.dLng);
    refreshQuote();
  });

  form.ride_type?.addEventListener('change', refreshQuote);
  quoteBtn?.addEventListener('click', refreshQuote);

  async function loadDispatches() {
    try {
      const res = await apiFetch('/tlog/dispatches');
      if (!res.ok) throw new Error('Failed to load');
      const data = await res.json();
      const rows = data.dispatches || [];
      if (!rows.length) {
        listEl.innerHTML = '<div class="insight-tile" style="font-size: 0.86rem;">No Tlog dispatches yet. Book one on the left!</div>';
        return;
      }
      listEl.innerHTML = rows
        .map((d) => {
          const nextStatus = d.status === 'dispatched' ? 'en_route' : d.status === 'en_route' ? 'completed' : null;
          const nextLabel = d.status === 'dispatched' ? 'Mark En Route' : d.status === 'en_route' ? 'Complete' : '';
          return `
            <div class="insight-tile" style="display: grid; gap: 0.35rem;">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap;">
                <span class="insight-tile__label">${escapeHtml(d.ride_type.toUpperCase())} · ${escapeHtml(d.vehicle_plate)}</span>
                <span class="app-badge" style="padding: 0.2rem 0.55rem; font-size: 0.7rem;">${escapeHtml(d.status.toUpperCase())}</span>
              </div>
              <div style="font-weight: 600; font-size: 0.94rem; color: var(--ink-primary);">
                ${escapeHtml(d.pickup_location)} &rarr; ${escapeHtml(d.dropoff_location)}
              </div>
              <div class="insight-tile__sub">
                Rider: ${escapeHtml(d.rider_name)} · Captain: ${escapeHtml(d.driver_name)} · ${d.distance_km} km (${d.eta_minutes} min) · ₦${Number(d.estimated_fare_ngn).toLocaleString()}
              </div>
              ${
                nextStatus
                  ? `<div style="margin-top: 0.25rem;">
                      <button type="button" class="btn-sm" data-tride-id="${d.id}" data-tride-next="${nextStatus}">${nextLabel}</button>
                    </div>`
                  : ''
              }
            </div>`;
        })
        .join('');

      listEl.querySelectorAll('[data-tride-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.trideId;
          const status = btn.dataset.trideNext;
          const r = await apiFetch(`/tlog/dispatches/${id}/status`, {
            method: 'POST',
            body: { status },
          });
          if (r.ok) loadDispatches();
        });
      });
    } catch {
      listEl.innerHTML = '<div class="insight-tile" style="font-size: 0.86rem;">Tlog fleet offline. Reconnect to sync dispatches.</div>';
    }
  }

  refreshBtn?.addEventListener('click', loadDispatches);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rider_name = form.rider_name.value.trim();
    const phone_number = form.phone_number.value.trim();
    const pickup_location = pickupInput.value.trim();
    const dropoff_location = dropoffInput.value.trim();
    if (!rider_name || !pickup_location || !dropoff_location) {
      if (feedbackEl) {
        feedbackEl.textContent = 'Please enter rider/shipper name, pickup, and dropoff locations.';
        feedbackEl.classList.add('is-visible');
      }
      return;
    }

    try {
      const res = await apiFetch('/tlog/dispatches', {
        method: 'POST',
        body: {
          ride_type: form.ride_type.value,
          rider_name,
          phone_number,
          pickup_location,
          dropoff_location,
          pickup_lat: Number(pLatInput.value),
          pickup_lng: Number(pLngInput.value),
          dropoff_lat: Number(dLatInput.value),
          dropoff_lng: Number(dLngInput.value),
        },
      });
      if (res.ok) {
        const data = await res.json();
        if (feedbackEl) {
          feedbackEl.textContent = `Dispatched ${data.dispatch.vehicle_plate} (${data.dispatch.driver_name}) · Fare ₦${Number(data.dispatch.estimated_fare_ngn).toLocaleString()} · ETA ${data.dispatch.eta_minutes} min.`;
          feedbackEl.classList.add('is-visible');
        }
        form.rider_name.value = '';
        await loadDispatches();
      }
    } catch {
      if (feedbackEl) {
        feedbackEl.textContent = 'Unable to reach Tlog dispatch server.';
        feedbackEl.classList.add('is-visible');
      }
    }
  });

  refreshQuote();
  loadDispatches();
}
