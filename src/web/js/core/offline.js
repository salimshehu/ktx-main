export const CACHE_KEY = 'farms_offline_cache_v1';
export const SYNC_QUEUE_KEY = 'farms_sync_queue_v1';

export function readCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
  } catch {
    return {};
  }
}

export function writeCache(patch) {
  try {
    const next = { ...readCache(), ...patch };
    localStorage.setItem(CACHE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function readSyncQueue() {
  try {
    return JSON.parse(localStorage.getItem(SYNC_QUEUE_KEY) || '[]');
  } catch {
    return [];
  }
}

export function writeSyncQueue(queue) {
  try {
    localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // ignore
  }
}

export function updateOfflineBadge() {
  const el = document.getElementById('offline-status-bar');
  if (!el) return;
  const qLen = readSyncQueue().length;
  if (navigator.onLine) {
    el.textContent = qLen ? `Online · Syncing (${qLen})` : 'Online · Offline Cache Ready';
  } else {
    el.textContent = `Offline Mode · ${qLen} queued`;
  }
}
