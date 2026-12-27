import { getAIConfig, updateAIConfig } from '../services/aiEngine.js';
import { getSatelliteSyncStatus } from '../services/satelliteSync.js';
import { resolveAdminSession } from '../http/session.js';

export async function handleAiRoutes(ctx) {
  const { req, res, url, secHeaders, readJsonBody, sendJson } = ctx;

  if (req.method === 'GET' && url.pathname === '/api/ai/config') {
    sendJson(res, 200, { config: getAIConfig(), satellite_sync: getSatelliteSyncStatus() }, secHeaders);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/ai/config') {
    // The AI configuration is process-wide, so only an operator may change it.
    const admin = await resolveAdminSession(req);
    if (!admin) {
      sendJson(res, 403, { error: 'Admin privileges are required to change the AI configuration.' }, secHeaders);
      return true;
    }
    const body = await readJsonBody(req);
    const updated = updateAIConfig(body);
    sendJson(res, 200, { config: updated }, secHeaders);
    return true;
  }

  return false;
}
