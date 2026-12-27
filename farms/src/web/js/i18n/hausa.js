import { detectNigerianLanguage, UI_TRANSLATIONS } from '/src/shared/hausaLocalization.js';

let currentLanguage = 'en';
let detectedDialectInfo = {
  detected: false,
  state: null,
  region: null,
  languageCode: 'en',
  languageName: 'English',
  dialect: null,
  greeting: null,
};

export function getCurrentLanguage() {
  return currentLanguage;
}

export function applyLanguage(lang) {
  currentLanguage = lang;
  const dict = UI_TRANSLATIONS[lang] || UI_TRANSLATIONS.en;

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n;
    if (dict[key]) el.textContent = dict[key];
  });

  const farmSubmit = document.getElementById('farm-submit-btn');
  if (farmSubmit) farmSubmit.textContent = dict.farmSubmit;
  const insightsH = document.querySelector('#farm-insights-panel h2');
  if (insightsH) insightsH.textContent = dict.insightsTitle;
  const obsH = document.querySelector('#obs-navigator-card h2');
  if (obsH) obsH.textContent = dict.obsTitle;
  const btnGps = document.getElementById('btn-obs-gps');
  if (btnGps) btnGps.textContent = dict.takeMeThere;
  const btnSim = document.getElementById('btn-obs-sim');
  if (btnSim) btnSim.textContent = dict.simWalkStep;
  const btnRes = document.getElementById('btn-obs-resolve');
  if (btnRes) btnRes.textContent = dict.markResolved;

  const langName = detectedDialectInfo.languageName || 'Local Language';
  const dialectLabel = detectedDialectInfo.dialect ? ` (${detectedDialectInfo.dialect})` : '';
  const toggleText = currentLanguage !== 'en' ? 'Switch to English' : `Switch to ${langName}${dialectLabel}`;
  const b1 = document.getElementById('btn-toggle-hausa');
  const b2 = document.getElementById('btn-toggle-hausa-ws');
  if (b1) b1.textContent = toggleText;
  if (b2) b2.textContent = toggleText;
}

export function updateDialectDetection(locationStr) {
  const info = detectNigerianLanguage(locationStr);
  detectedDialectInfo = info;

  const regBanner = document.getElementById('hausa-lang-banner');
  const regText = document.getElementById('hausa-lang-text');
  const wsBanner = document.getElementById('farms-lang-banner');
  const wsText = document.getElementById('farms-lang-text');

  if (info.detected) {
    const msg = `${info.state} (${info.region}) detected · Native Language: ${info.dialect}. ${info.greeting}`;
    if (regBanner && regText) {
      regText.textContent = msg;
      regBanner.style.display = 'flex';
    }
    if (wsBanner && wsText) {
      wsText.textContent = `${info.state} (${info.dialect})`;
      wsBanner.style.display = 'flex';
    }
    applyLanguage(currentLanguage);
  } else {
    if (regBanner) regBanner.style.display = 'none';
    if (wsBanner) wsBanner.style.display = 'none';
  }
}

export function initHausaLocalization() {
  const userLoc = document.getElementById('user-location');
  const farmLoc = document.getElementById('farm-location');
  const toggle1 = document.getElementById('btn-toggle-hausa');
  const toggle2 = document.getElementById('btn-toggle-hausa-ws');

  userLoc?.addEventListener('input', () => updateDialectDetection(userLoc.value));
  farmLoc?.addEventListener('input', () => updateDialectDetection(farmLoc.value));

  const onToggle = () => {
    const targetCode = detectedDialectInfo.languageCode && detectedDialectInfo.languageCode !== 'en'
      ? detectedDialectInfo.languageCode
      : 'ha';
    applyLanguage(currentLanguage === 'en' ? targetCode : 'en');
  };
  toggle1?.addEventListener('click', onToggle);
  toggle2?.addEventListener('click', onToggle);
}
