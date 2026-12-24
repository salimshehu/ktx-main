import { apiFetch } from '../core/api.js';

export function initMobileAppDownload() {
  const androidBtn = document.getElementById('btn-download-android');
  const iosBtn = document.getElementById('btn-download-ios');
  const pwaInstallBtn = document.getElementById('btn-install-pwa');
  const tabAndroid = document.getElementById('guide-tab-android');
  const tabIos = document.getElementById('guide-tab-ios');
  const stepsAndroid = document.getElementById('guide-steps-android');
  const stepsIos = document.getElementById('guide-steps-ios');
  if (!androidBtn && !iosBtn && !tabAndroid) return;

  let storeLinks = { google_play_url: '', app_store_url: '' };
  apiFetch('/mobile/links')
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      if (d) storeLinks = d;
    })
    .catch(() => {});

  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    if (pwaInstallBtn) pwaInstallBtn.hidden = false;
  });

  function selectGuide(platform) {
    const isIos = platform === 'ios';
    tabAndroid?.setAttribute('aria-selected', String(!isIos));
    tabIos?.setAttribute('aria-selected', String(isIos));
    if (stepsAndroid) stepsAndroid.hidden = isIos;
    if (stepsIos) stepsIos.hidden = !isIos;
  }

  tabAndroid?.addEventListener('click', () => selectGuide('android'));
  tabIos?.addEventListener('click', () => selectGuide('ios'));

  pwaInstallBtn?.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice.catch(() => {});
    deferredPrompt = null;
    pwaInstallBtn.hidden = true;
  });

  androidBtn?.addEventListener('click', async () => {
    if (storeLinks.google_play_url) {
      window.open(storeLinks.google_play_url, '_blank', 'noopener');
      return;
    }
    selectGuide('android');
    if (deferredPrompt) {
      deferredPrompt.prompt();
      await deferredPrompt.userChoice.catch(() => {});
      deferredPrompt = null;
      if (pwaInstallBtn) pwaInstallBtn.hidden = true;
    } else {
      document.getElementById('mobile-install-guide')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  });

  iosBtn?.addEventListener('click', () => {
    if (storeLinks.app_store_url) {
      window.open(storeLinks.app_store_url, '_blank', 'noopener');
      return;
    }
    selectGuide('ios');
    document.getElementById('mobile-install-guide')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
}
