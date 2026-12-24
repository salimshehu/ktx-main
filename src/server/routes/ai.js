import { getAIConfig, updateAIConfig } from '../services/aiEngine.js';
import { getSatelliteSyncStatus } from '../services/satelliteSync.js';

export async function handleAiRoutes(ctx) {
  const { req, res, url, secHeaders, readJsonBody, sendJson } = ctx;

  if (req.method === 'GET' && url.pathname === '/api/ai/config') {
    sendJson(res, 200, { config: getAIConfig(), satellite_sync: getSatelliteSyncStatus() }, secHeaders);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/ai/config') {
    const body = await readJsonBody(req);
    const updated = updateAIConfig(body);
    sendJson(res, 200, { config: updated }, secHeaders);
    return true;
  }

  return false;
}
