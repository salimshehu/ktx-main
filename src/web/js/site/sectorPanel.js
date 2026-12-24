export function initSectorToggles() {
  const panel = document.getElementById('active-sector-panel');
  const closeBtn = document.getElementById('close-sector-panel-btn');
  const workspaces = document.querySelectorAll('.sector-workspace');
  const triggers = document.querySelectorAll('.sector-slide, .sector-showcase-card');
  if (!panel) return;

  function openSector(targetId) {
    panel.hidden = false;
    workspaces.forEach((ws) => {
      ws.hidden = ws.id !== targetId;
    });
    triggers.forEach((c) => {
      c.setAttribute('aria-expanded', String(c.dataset.openSector === targetId));
    });
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function closeAll() {
    panel.hidden = true;
    workspaces.forEach((ws) => {
      ws.hidden = true;
    });
    triggers.forEach((c) => c.setAttribute('aria-expanded', 'false'));
  }

  document.querySelectorAll('[data-open-sector]').forEach((trigger) => {
    trigger.addEventListener('click', (e) => {
      if (trigger.tagName === 'A') e.preventDefault();
      openSector(trigger.dataset.openSector);
    });
  });

  closeBtn?.addEventListener('click', closeAll);
  return { openSector };
}
