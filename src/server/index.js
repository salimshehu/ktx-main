import http from 'node:http';
import { PORT, PUBLIC_DOMAIN, ADMIN_DOMAIN, assertProductionSecrets } from './config.js';
import { initDatabase, pool } from './db/index.js';
import {
  parseHostHeader,
  classifyHost,
  isOriginAllowed,
  buildSecurityHeaders,
} from './http/security.js';
import { sendJson } from './http/respond.js';
import { readJsonBody } from './http/body.js';
import { proxyToFarmApi } from './http/proxy.js';
import { startSatelliteSyncScheduler, DEFAULT_SYNC_INTERVAL_MS } from './services/satelliteSync.js';
import { handleAdminRoutes } from './routes/admin.js';
import { handlePublicStatic } from './routes/public.js';
import { handleAuthRoutes } from './routes/auth.js';
import { handleFarmsRoutes } from './routes/farms.js';
import { handleTlogRoutes } from './routes/tlog.js';
import { handleAiRoutes } from './routes/ai.js';
import { handleMiscRoutes } from './routes/misc.js';

const server = http.createServer(async (req, res) => {
  const hostname = parseHostHeader(req);
  const hostType = classifyHost(hostname);
  const url = new URL(req.url || '/', `http://${req.headers.host || PUBLIC_DOMAIN}`);
  const secHeaders = buildSecurityHeaders(hostType, req);

  if (hostType === 'unknown') {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }

  if (req.method === 'OPTIONS') {
    if (req.headers.origin) {
      const allowed =
        hostType === 'admin'
          ? isOriginAllowed(req.headers.origin, ADMIN_DOMAIN)
          : isOriginAllowed(req.headers.origin, PUBLIC_DOMAIN) || isOriginAllowed(req.headers.origin, '127.0.0.1');
      if (!allowed) {
        sendJson(res, 403, { error: 'Origin not allowed' }, secHeaders);
        return;
      }
    }
    res.writeHead(204, secHeaders);
    res.end();
    return;
  }

  const ctx = {
    req,
    res,
    url,
    hostType,
    secHeaders,
    pool,
    sendJson,
    readJsonBody,
    adminAccount: null,
    hasPrivilege: () => false,
  };

  try {
    if (hostType === 'admin') {
      if (await handleAdminRoutes(ctx)) return;
      sendJson(res, 404, { error: 'Not found' }, secHeaders);
      return;
    }

    if (await handlePublicStatic(ctx)) return;
    if (url.pathname.startsWith('/api/v1/')) {
      await proxyToFarmApi(ctx);
      return;
    }
    if (await handleAuthRoutes(ctx)) return;
    if (await handleFarmsRoutes(ctx)) return;
    if (await handleTlogRoutes(ctx)) return;
    if (await handleAiRoutes(ctx)) return;
    if (await handleMiscRoutes(ctx)) return;

    sendJson(res, 404, { error: 'Not found' }, secHeaders);
  } catch (err) {
    sendJson(res, 500, { error: err.message || 'Internal server error' }, secHeaders);
  }
});

await assertProductionSecrets();
await initDatabase();
startSatelliteSyncScheduler(pool, {
  intervalMs: Number(process.env.SAT_SYNC_INTERVAL_MS || DEFAULT_SYNC_INTERVAL_MS),
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`TX Host-Routed Server running on port ${PORT}`);
  console.log(`  Public site: http://${PUBLIC_DOMAIN}:${PORT}`);
  console.log(`  Admin console: http://${ADMIN_DOMAIN}:${PORT}`);
});
