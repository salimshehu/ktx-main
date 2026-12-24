import { escapeHtml } from '../core/dom.js';

const REVIEWS = [
  {
    platform: 'farmS',
    author: 'Ibrahim Musa',
    role: 'Commercial Maize Grower · Kano',
    quote: 'Walking our 14.8 ha boundary on the farmS app took ten minutes. The rain alerts and NDVI stress warnings saved our second planting.',
  },
  {
    platform: 'Tlog',
    author: 'Alh. Musa Abdullahi',
    role: 'Agro-Cargo & Fleet Coordinator · Kano',
    quote: 'Tlog dispatch engine cut our commercial haulage wait times to under 15 minutes with live fare and GPS tracking.',
  },
  {
    platform: 'techx',
    author: 'Dr. Grace Adeyemi',
    role: 'Cooperative Operations Lead',
    quote: 'techx runs completely offline at our rural collection hubs. Grain grading now takes seconds with transparent visual evidence.',
  },
  {
    platform: 'Biotx',
    author: 'Dr. Samuel Kofi',
    role: 'Agronomy & Soil Director',
    quote: 'Pairing Biotx rhizosphere inoculants with farmS dosing maps reduced our synthetic urea spend by 41% across three seasons.',
  },
];

export function initReviews() {
  const grid = document.getElementById('reviews-grid');
  const filterBtns = document.querySelectorAll('[data-rev]');
  if (!grid) return;

  function render(filter) {
    const list = filter === 'all' ? REVIEWS : REVIEWS.filter((r) => r.platform === filter);
    grid.innerHTML = list
      .map(
        (r) => `
        <article class="case-card">
          <span class="case-card__sector">${escapeHtml(r.platform)}</span>
          <p class="case-card__body" style="color: var(--ink-primary); font-size: 1rem;">&ldquo;${escapeHtml(r.quote)}&rdquo;</p>
          <div class="case-card__outcome">${escapeHtml(r.author)} &middot; ${escapeHtml(r.role)}</div>
        </article>`
      )
      .join('');
  }

  render('all');
  filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      filterBtns.forEach((b) => b.setAttribute('aria-selected', 'false'));
      btn.setAttribute('aria-selected', 'true');
      render(btn.dataset.rev);
    });
  });
}
