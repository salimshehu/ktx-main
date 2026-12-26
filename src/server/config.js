import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const ROOT_DIR = join(__dirname, '..', '..');

const envPath = join(ROOT_DIR, '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      if (!(key in process.env)) process.env[key] = value;
    }
  }
}

export const NODE_ENV = process.env.NODE_ENV || 'development';
export const IS_PRODUCTION = NODE_ENV === 'production';
export const PORT = Number(process.env.PORT || 8080);
export const PUBLIC_DOMAIN = (process.env.PUBLIC_DOMAIN || 'localhost').toLowerCase();
export const ADMIN_DOMAIN = (process.env.ADMIN_DOMAIN || 'admin.localhost').toLowerCase();
export const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'tx_admin_pass';
export const SESSION_SECRET = process.env.SESSION_SECRET || 'tx-dev-session-secret-change-me';
export const DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://tx_user:tx_pass@localhost:5432/tx_limited';

/**
 * Base URL of the farmS geospatial service. The Node service proxies
 * /api/v1/* here, so the browser sees a single origin and a single session.
 */
export const FARM_API_URL = (
  process.env.FARM_API_URL || 'http://127.0.0.1:8081'
).replace(/\/+$/, '');

/**
 * Honour X-Forwarded-Host / X-Forwarded-For only when a trusted reverse proxy
 * is in front of the app. Without this the header decides which entire
 * surface (public vs admin) is exposed.
 */
export const TRUST_PROXY = process.env.TRUST_PROXY === 'true';

export function assertProductionSecrets() {
  if (!IS_PRODUCTION) return;
  if (SESSION_SECRET === 'tx-dev-session-secret-change-me' || ADMIN_PASSWORD === 'tx_admin_pass') {
    console.error('FATAL: Set strong SESSION_SECRET and ADMIN_PASSWORD in production.');
    process.exit(1);
  }
}
