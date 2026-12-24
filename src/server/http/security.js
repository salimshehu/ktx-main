import crypto from 'node:crypto';
import { ADMIN_DOMAIN, PUBLIC_DOMAIN, SESSION_SECRET, IS_PRODUCTION } from '../config.js';

export function parseHostHeader(req) {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  return rawHost.split(',')[0].split(':')[0].trim().toLowerCase();
}

export function isHttpsRequest(req) {
  return IS_PRODUCTION || req.headers['x-forwarded-proto'] === 'https';
}

export function classifyHost(hostname) {
  if (hostname === ADMIN_DOMAIN || hostname.startsWith('admin.')) {
    return 'admin';
  }
  if (hostname === PUBLIC_DOMAIN || hostname === '127.0.0.1') {
    return 'public';
  }
  return 'unknown';
}

export function isOriginAllowed(origin, expectedHostname) {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    return parsed.hostname.toLowerCase() === expectedHostname;
  } catch {
    return false;
  }
}

export function checkCsrfOrigin(req, expectedHostname) {
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  if (origin) {
    return isOriginAllowed(origin, expectedHostname);
  }
  if (referer) {
    return isOriginAllowed(referer, expectedHostname);
  }
  return true;
}

export function parseCookies(cookieHeader = '') {
  const out = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const raw = part.slice(idx + 1).trim();
      try {
        out[key] = decodeURIComponent(raw);
      } catch {
        out[key] = raw;
      }
    }
  }
  return out;
}

export function signSessionToken(username) {
  const payload = Buffer.from(
    JSON.stringify({ user: username, exp: Date.now() + 1000 * 60 * 60 * 8 })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token) {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

const rateBuckets = new Map();

export function getClientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket?.remoteAddress || 'unknown';
}

export function checkRateLimit(bucketKey, maxHits, windowMs) {
  const now = Date.now();
  const entry = rateBuckets.get(bucketKey);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  entry.count += 1;
  if (entry.count > maxHits) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function buildSecurityHeaders(hostType, req) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://unpkg.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: blob: https://server.arcgisonline.com https://clarity.maptiles.arcgis.com https://tiles.maps.eox.at https://tile.openstreetmap.org https://*.amazonaws.com",
      "connect-src 'self' https://server.arcgisonline.com https://clarity.maptiles.arcgis.com https://tiles.maps.eox.at https://tile.openstreetmap.org",
      `frame-ancestors ${hostType === 'admin' ? "'none'" : "'self'"}`,
    ].join('; '),
  };
  if (isHttpsRequest(req)) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  const origin = req.headers.origin;

  if (hostType === 'admin') {
    headers['X-Robots-Tag'] = 'noindex, nofollow';
    headers['X-Frame-Options'] = 'DENY';
    if (origin && isOriginAllowed(origin, ADMIN_DOMAIN)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Credentials'] = 'true';
      headers['Vary'] = 'Origin';
    }
  } else if (hostType === 'public') {
    headers['X-Frame-Options'] = 'SAMEORIGIN';
    if (origin && (isOriginAllowed(origin, PUBLIC_DOMAIN) || isOriginAllowed(origin, '127.0.0.1'))) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Vary'] = 'Origin';
    }
  }

  headers['Access-Control-Allow-Methods'] = 'GET, POST, PATCH, DELETE, OPTIONS';
  headers['Access-Control-Allow-Headers'] = 'Content-Type';
  return headers;
}
