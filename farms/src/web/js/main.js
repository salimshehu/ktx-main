import { initHeaderScroll, initMobileNav } from './site/header.js';
import { initMobileAppDownload } from './site/mobileApp.js';
import { initHausaLocalization } from './i18n/hausa.js';
import { initUserRegistration } from './forms/registration.js';
import { initFarmerHub } from './farms/hub.js';

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

document.addEventListener('DOMContentLoaded', () => {
  registerServiceWorker();
  initHeaderScroll();
  initMobileNav();
  initHausaLocalization();
  initUserRegistration();
  initFarmerHub();
  initMobileAppDownload();
});
