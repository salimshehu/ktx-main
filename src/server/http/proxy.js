import { FARM_API_URL } from '../config.js';
import { readRawBody } from './body.js';

/**
 * Proxy /api/v1/* to the farmS geospatial service.
 *
 * The browser only ever talks to the Node service, so there is one origin,
 * one TLS certificate and one session cookie. The cookie is forwarded
 * unchanged, which is what lets the geospatial service resolve the same
 * farmer identity and the same farm ownership.
 */
export async function proxyToFarmApi(ctx) {
  const { req, res, url, secHeaders, sendJson } = ctx;

  const headers = {};
  if (req.headers.cookie) headers.cookie = req.headers.cookie;
  if (req.headers.authorization) headers.authorization = req.headers.authorization;
  if (req.headers['content-type']) headers['content-type'] = req.headers['content-type'];
  if (req.headers.accept) headers.accept = req.headers.accept;

  let body;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    body = await readRawBody(req);
  }

  const target = `${FARM_API_URL}${url.pathname}${url.search}`;

  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body: body && body.length ? body : undefined,
      redirect: 'manual',
    });

    const payload = Buffer.from(await upstream.arrayBuffer());
    const outHeaders = { ...secHeaders };
    const contentType = upstream.headers.get('content-type');
    if (contentType) outHeaders['Content-Type'] = contentType;

    res.writeHead(upstream.status, outHeaders);
    res.end(payload);
  } catch (err) {
    sendJson(
      res,
      502,
      {
        error: 'The geospatial service is unavailable.',
        code: 'farm_api_unavailable',
        detail: err.message,
      },
      secHeaders
    );
  }

  return true;
}
