export function initHeroTelemetryCanvas() {
  const canvas = document.getElementById('hero-telemetry-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let width = 0;
  let height = 0;
  let phase = 0;

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width;
    height = rect.height;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function draw() {
    ctx.fillStyle = '#F4F2EA';
    ctx.fillRect(0, 0, width, height);

    const layers = 12;
    for (let i = 0; i < layers; i++) {
      const baseY = (height / (layers + 1)) * (i + 1.1);
      ctx.beginPath();
      for (let x = 0; x <= width; x += 14) {
        const y = baseY + Math.sin(x * 0.008 + phase + i * 0.45) * 16 + Math.cos(x * 0.015 - phase * 0.6 + i * 0.3) * 9;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = i === 5 || i === 9 ? 'rgba(181, 103, 52, 0.6)' : 'rgba(31, 74, 56, 0.22)';
      ctx.lineWidth = i === 5 || i === 9 ? 1.4 : 1;
      ctx.stroke();
    }

    const nodes = [
      { x: width * 0.26, y: height * 0.34, label: 'farmS' },
      { x: width * 0.66, y: height * 0.28, label: 'Tlog' },
      { x: width * 0.34, y: height * 0.66, label: 'techx' },
      { x: width * 0.68, y: height * 0.62, label: 'Biotx' },
    ];

    nodes.forEach((node, idx) => {
      const pulse = prefersReduced ? 11 : 11 + Math.sin(phase * 2 + idx) * 3.5;
      ctx.beginPath();
      ctx.arc(node.x, node.y, pulse, 0, Math.PI * 2);
      ctx.strokeStyle = idx === 1 ? 'rgba(181, 103, 52, 0.45)' : 'rgba(31, 74, 56, 0.4)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(node.x, node.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = idx === 1 ? '#B56734' : '#1F4A38';
      ctx.fill();

      ctx.font = '600 11px "IBM Plex Mono", monospace';
      ctx.fillStyle = '#181C19';
      ctx.fillText(node.label, node.x + 11, node.y + 4);
    });

    if (!prefersReduced) {
      phase += 0.012;
      requestAnimationFrame(draw);
    }
  }

  resize();
  window.addEventListener('resize', resize);
  draw();
}
