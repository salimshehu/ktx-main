import { resolveStatic, sendStaticFile } from '../http/static.js';

export async function handlePublicStatic(ctx) {
  const { req, res, url, secHeaders, sendJson } = ctx;

  // Strict 404 for any /admin* or /api/admin* path on the public domain.
  if (
    url.pathname === '/admin' ||
    url.pathname.startsWith('/admin/') ||
    url.pathname === '/admin.html' ||
    url.pathname === '/admin.js' ||
    url.pathname.startsWith('/api/admin')
  ) {
    sendJson(res, 404, { error: 'Not found' }, secHeaders);
    return true;
  }

  if (req.method !== 'GET') return false;

  if (/^\/vmines(\.html)?$/.test(url.pathname)) {
    res.writeHead(302, { Location: '/tlog', ...secHeaders });
    res.end();
    return true;
  }

  const file = resolveStatic(url.pathname, 'public');
  if (!file) return false;

  const extraHeaders =
    url.pathname === '/sw.js'
      ? { 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' }
      : {};

  await sendStaticFile(res, file, 200, { ...secHeaders, ...extraHeaders });
  return true;
}
