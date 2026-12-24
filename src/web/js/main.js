import { initHeaderScroll, initMobileNav } from './site/header.js';
import { initSectorSlideshow } from './site/slideshow.js';
import { initSectorToggles } from './site/sectorPanel.js';
import { initSectorPreviews } from './site/previews.js';
import { initReviews } from './site/reviews.js';
import { initMobileAppDownload } from './site/mobileApp.js';
import { initContactForm } from './site/contact.js';
import { initHeroTelemetryCanvas } from './site/heroCanvas.js';
import { initHausaLocalization } from './i18n/hausa.js';
import { initUserRegistration } from './forms/registration.js';
import { initFarmerHub } from './farms/hub.js';
import { initTlogTRideConsole } from './tlog/tride.js';

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

document.addEventListener('DOMContentLoaded', () => {
  registerServiceWorker();
  initHeaderScroll();
  initMobileNav();
  initSectorSlideshow();
  const sectorApi = initSectorToggles();
  initHausaLocalization();
  initUserRegistration(sectorApi);
  initFarmerHub();
  initSectorPreviews();
  initReviews();
  initMobileAppDownload();
  initContactForm();
  initHeroTelemetryCanvas();
  initTlogTRideConsole();
});
