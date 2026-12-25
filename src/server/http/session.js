import crypto from 'node:crypto';
import { pool } from '../db/pool.js';
import { hashToken } from '../db/crypto.js';
import { parseCookies, verifySessionToken, isHttpsRequest } from './security.js';

export const USER_SESSION_COOKIE = 'tx_user_session';
export const USER_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const USER_SESSION_MAX_AGE = Math.floor(USER_SESSION_TTL_MS / 1000);

/** Resolve the admin console session (stateless HMAC token). */
export async function resolveAdminSession(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  const session = verifySessionToken(cookies.tx_admin_session);
  if (!session) return null;
  const { rows } = await pool.query(
    'SELECT id, username, full_name, role, assigned_function, privileges, is_active FROM admin_accounts WHERE username = $1 AND is_active = true',
    [session.user]
  );
  return rows[0] || null;
}

/**
 * Issue a farmer session. The raw token is only ever returned here; the
 * database stores its hash so a database leak cannot be replayed as a login.
 */
export async function createUserSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + USER_SESSION_TTL_MS);
  await pool.query('INSERT INTO user_sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)', [
    userId,
    hashToken(token),
    expiresAt,
  ]);
  await pool.query('DELETE FROM user_sessions WHERE expires_at <= NOW()');
  return { token, expiresAt };
}

export function userSessionCookie(token, req) {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${USER_SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${USER_SESSION_MAX_AGE}${secure}`;
}

export function clearUserSessionCookie(req) {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${USER_SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`;
}

export async function destroyUserSession(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  const token = cookies[USER_SESSION_COOKIE];
  if (!token) return false;
  const { rowCount } = await pool.query('DELETE FROM user_sessions WHERE token_hash = $1', [hashToken(token)]);
  return rowCount > 0;
}

/** Resolve the farmer session on a request, or null when there is none. */
export async function resolveUserSession(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  const token = cookies[USER_SESSION_COOKIE];
  if (!token) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.full_name, u.phone_number, u.email, u.location, u.id_type,
            u.id_verification_status, u.selected_services, u.hausa_dialect, u.preferred_language
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
    [hashToken(token)]
  );
  return rows[0] || null;
}

/**
 * Load a farm and confirm the session owns it.
 * Returns { status, farm, user } where status is 'ok', 'unauthenticated',
 * 'not_found' or 'forbidden'.
 */
export async function resolveOwnedFarm(req, farmId) {
  const user = await resolveUserSession(req);
  if (!user) return { status: 'unauthenticated', user: null, farm: null };

  const { rows } = await pool.query(
    'SELECT id, farm_name, crop_type, plan_tier, coordinates, area_hectares, owner_user_id FROM farms WHERE id = $1',
    [farmId]
  );
  if (!rows.length) return { status: 'not_found', user, farm: null };

  const farm = rows[0];
  if (farm.owner_user_id === null || farm.owner_user_id !== user.id) {
    return { status: 'forbidden', user, farm };
  }
  return { status: 'ok', user, farm };
}
