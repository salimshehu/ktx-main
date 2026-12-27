export const API_BASE = '/api';

export async function apiFetch(path, { method = 'GET', body, headers, ...rest } = {}) {
  const init = { method, ...rest };
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
    init.headers = { 'Content-Type': 'application/json', ...(headers || {}) };
  } else if (headers) {
    init.headers = headers;
  }
  return fetch(`${API_BASE}${path}`, init);
}
