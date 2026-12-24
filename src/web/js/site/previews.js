export function initSectorPreviews() {
  const tlogRates = {
    passenger: { base: 700, perKm: 220, speed: 38, label: 'Tlog Passenger fare' },
    cargo: { base: 1800, perKm: 420, speed: 30, label: 'Tlog Cargo freight' },
    express: { base: 1100, perKm: 300, speed: 45, label: 'Tlog Express parcel' },
  };
  let activeTlogMode = 'passenger';
  const distanceSlider = document.getElementById('tl-distance-slider');

  function updateTlogPreview() {
    const dist = Number(distanceSlider?.value || 8);
    const rate = tlogRates[activeTlogMode] || tlogRates.passenger;
    const fare = Math.round(rate.base + dist * rate.perKm);
    const eta = Math.max(4, Math.round((dist / rate.speed) * 60 + 3));
    const dVal = document.getElementById('tl-distance-val');
    if (dVal) dVal.textContent = `${dist.toFixed(1)} km`;
    const m1 = document.getElementById('tl-m1-val');
    const s1 = document.getElementById('tl-m1-sub');
    const m2 = document.getElementById('tl-m2-val');
    if (m1) m1.textContent = `₦${fare.toLocaleString()}`;
    if (s1) s1.textContent = rate.label;
    if (m2) m2.textContent = `${eta} min`;
    const bar1 = document.getElementById('tl-bar-1');
    const bar2 = document.getElementById('tl-bar-2');
    if (bar1) bar1.style.width = `${Math.min(100, Math.round((fare / 22000) * 100))}%`;
    if (bar2) bar2.style.width = `${Math.min(100, Math.round((eta / 90) * 100))}%`;
  }

  document.querySelectorAll('[data-tlog]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-tlog]').forEach((b) => b.setAttribute('aria-selected', 'false'));
      btn.setAttribute('aria-selected', 'true');
      activeTlogMode = btn.dataset.tlog || 'passenger';
      updateTlogPreview();
    });
  });

  distanceSlider?.addEventListener('input', updateTlogPreview);

  const phSlider = document.getElementById('bx-ph-slider');
  let activeBiotxMode = 'soil';
  function updateBiotx() {
    const ph = Number(phSlider?.value || 6.8);
    document.getElementById('bx-ph-val').textContent = ph.toFixed(1);
    const optimal = activeBiotxMode === 'soil' ? 6.6 : 2.6;
    const viability = Math.max(42, Math.round(100 - Math.abs(ph - optimal) * 14));
    document.getElementById('bx-m1-val').textContent = `${viability}%`;
    const bar1 = document.getElementById('bx-bar-1');
    if (bar1) bar1.style.width = `${viability}%`;
  }
  phSlider?.addEventListener('input', updateBiotx);

  document.querySelectorAll('[data-biotx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-biotx]').forEach((b) => b.setAttribute('aria-selected', 'false'));
      btn.setAttribute('aria-selected', 'true');
      activeBiotxMode = btn.dataset.biotx;
      if (activeBiotxMode === 'soil') {
        if (phSlider) phSlider.value = '6.8';
        document.getElementById('bx-m2-val').textContent = '-41% Urea';
        document.getElementById('bx-m2-sub').textContent = 'Verified estate trials';
      } else {
        if (phSlider) phSlider.value = '2.6';
        document.getElementById('bx-m2-val').textContent = '88% Detox';
        document.getElementById('bx-m2-sub').textContent = 'Tailings bio-leaching';
      }
      updateBiotx();
    });
  });

  const techxData = {
    vision: { v1: '8 ms', s1: 'On-device TensorRT', v2: '99.1%', s2: 'Verified field precision', prompt: 'Geospatial ViT: 1.2 cm/px canopy frame ready.' },
    anomaly: { v1: '0 kbps', s1: 'Air-gapped inference', v2: '99.4%', s2: 'Equipment anomaly recall', prompt: 'Time-Series: Mill vibration stream buffered locally.' },
    grading: { v1: '11 ms', s1: 'Offline kernel grading', v2: '98.7%', s2: 'Moisture & grade accuracy', prompt: 'Grain Grading: Cooperative sample tray ready.' },
  };
  let activeTechx = 'vision';
  document.querySelectorAll('[data-techx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-techx]').forEach((b) => b.setAttribute('aria-selected', 'false'));
      btn.setAttribute('aria-selected', 'true');
      activeTechx = btn.dataset.techx;
      const d = techxData[activeTechx];
      document.getElementById('tx-m1-val').textContent = d.v1;
      document.getElementById('tx-m1-sub').textContent = d.s1;
      document.getElementById('tx-m2-val').textContent = d.v2;
      document.getElementById('tx-m2-sub').textContent = d.s2;
      document.getElementById('tx-sample-prompt').textContent = d.prompt;
    });
  });

  document.getElementById('btn-tx-run')?.addEventListener('click', () => {
    const latency = (6.2 + Math.random() * 3.4).toFixed(1);
    const conf = (97.5 + Math.random() * 2.1).toFixed(1);
    document.getElementById('tx-m1-val').textContent = `${latency} ms`;
    document.getElementById('tx-m2-val').textContent = `${conf}%`;
    document.getElementById('tx-sample-prompt').textContent = `Inference complete (${activeTechx}) — ${conf}% confidence in ${latency} ms (offline).`;
  });
}
