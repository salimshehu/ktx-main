import { apiFetch } from '../core/api.js';
import { recommendBestCrop } from '/src/shared/cropAdvisor.js';

export function createWalkMapper(hub) {
  const canvas = document.getElementById('walk-canvas');
  const pointsCountEl = document.getElementById('walk-points-count');
  const areaDisplayEl = document.getElementById('walk-area-display');
  const cropPreviewEl = document.getElementById('walk-crop-preview');
  const simBtn = document.getElementById('btn-sim-walk');
  const gpsBtn = document.getElementById('btn-device-gps');
  const clearBtn = document.getElementById('btn-clear-walk');
  const ctx = canvas.getContext('2d');

  function computeAreaHectares(pts) {
    if (pts.length < 3) return 0;
    let area = 0;
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length;
      area += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
    }
    const sqMeters = Math.abs(area / 2) * (2.2 * 2.2);
    return Number((sqMeters / 10000).toFixed(2));
  }

  async function updatePolygonCropPreview() {
    if (!cropPreviewEl) return;
    if (hub.points.length < 3) {
      cropPreviewEl.textContent = 'Map >= 3 boundary points to preview historical crop suitability.';
      return;
    }
    const coordinates = hub.points.map((p) => ({ lat: p.lat, lng: p.lng }));
    let rec = null;
    try {
      const res = await apiFetch('/farms/recommend-crop', {
        method: 'POST',
        body: { coordinates },
      });
      if (res.ok) rec = await res.json();
    } catch {
      // Offline fallback using cached historical records
    }
    if (!rec) {
      rec = recommendBestCrop(hub.cachedHistorical, coordinates);
    }
    cropPreviewEl.textContent = `Recommended: ${rec.recommended_crop} (${rec.confidence_score}% match · Alt: ${rec.alternative_crop})`;
  }

  function drawWalkCanvas() {
    ctx.fillStyle = '#FAF9F5';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = 'rgba(31, 74, 56, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 40; x < canvas.width; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
      ctx.stroke();
    }
    for (let y = 35; y < canvas.height; y += 35) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }

    if (hub.points.length > 0) {
      ctx.beginPath();
      ctx.moveTo(hub.points[0].x, hub.points[0].y);
      for (let i = 1; i < hub.points.length; i++) ctx.lineTo(hub.points[i].x, hub.points[i].y);
      if (hub.points.length >= 3) {
        ctx.closePath();
        ctx.fillStyle = 'rgba(31, 74, 56, 0.14)';
        ctx.fill();
      }
      ctx.strokeStyle = '#1F4A38';
      ctx.lineWidth = 2;
      ctx.stroke();

      hub.points.forEach((p, idx) => {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = idx === 0 ? '#B56734' : '#1F4A38';
        ctx.fill();
      });
    }

    const ha = computeAreaHectares(hub.points);
    pointsCountEl.textContent = `${hub.points.length} points`;
    areaDisplayEl.textContent = `${ha.toFixed(2)} ha`;
    updatePolygonCropPreview();
  }

  function addPoint(x, y, latOverride, lngOverride) {
    const lat = latOverride ?? Number((hub.baseLat + (canvas.height - y) * 0.00004).toFixed(5));
    const lng = lngOverride ?? Number((hub.baseLng + x * 0.00004).toFixed(5));
    hub.points.push({ x, y, lat, lng });
    drawWalkCanvas();
  }

  canvas.addEventListener('click', (e) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    addPoint((e.clientX - rect.left) * scaleX, (e.clientY - rect.top) * scaleY);
  });

  simBtn?.addEventListener('click', () => {
    hub.points = [];
    const cx = canvas.width / 2 + (Math.random() * 40 - 20);
    const cy = canvas.height / 2 + (Math.random() * 20 - 10);
    const rx = 120 + Math.random() * 40;
    const ry = 55 + Math.random() * 20;
    for (let i = 0; i < 5; i++) {
      const angle = (i / 5) * Math.PI * 2;
      const jitter = 0.85 + Math.random() * 0.3;
      addPoint(cx + Math.cos(angle) * rx * jitter, cy + Math.sin(angle) * ry * jitter);
    }
  });

  gpsBtn?.addEventListener('click', () => {
    if (!navigator.geolocation) {
      simBtn?.click();
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const idx = hub.points.length;
        addPoint(100 + (idx * 90) % 340, 60 + ((idx * 55) % 110), Number(pos.coords.latitude.toFixed(5)), Number(pos.coords.longitude.toFixed(5)));
      },
      () => simBtn?.click(),
      { timeout: 3000 }
    );
  });

  clearBtn?.addEventListener('click', () => {
    hub.points = [];
    drawWalkCanvas();
  });

  return { computeAreaHectares, updatePolygonCropPreview, drawWalkCanvas, addPoint };
}
