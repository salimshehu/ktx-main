import { pool, encryptSensitiveField, hashPassword, verifyPassword } from '../db/index.js';
import { detectNigerianLanguage } from '../../shared/hausaLocalization.js';
import { checkRateLimit, getClientIp } from '../http/security.js';
import {
  createUserSession,
  destroyUserSession,
  userSessionCookie,
  clearUserSessionCookie,
  resolveUserSession,
} from '../http/session.js';

export const ALLOWED_SERVICES = ['farmS', 'Tlog', 'Biotx', 'techx', 'Vmines'];

const MIN_PASSWORD_LENGTH = 8;

function publicUser(row) {
  return {
    id: row.id,
    full_name: row.full_name,
    phone_number: row.phone_number,
    email: row.email,
    location: row.location,
    id_type: row.id_type,
    id_verification_status: row.id_verification_status,
    selected_services: row.selected_services,
    hausa_dialect: row.hausa_dialect,
    preferred_language: row.preferred_language,
  };
}

export async function handleAuthRoutes(ctx) {
  const { req, res, url, secHeaders, readJsonBody, sendJson } = ctx;

  if (req.method === 'POST' && url.pathname === '/api/users/register') {
    const body = await readJsonBody(req);
    const fullName = String(body.full_name || '').trim();
    const phoneNumber = String(body.phone_number || '').trim();
    const email = String(body.email || '').trim();
    const location = String(body.location || '').trim();
    const idType = String(body.id_type || 'NIN').trim();
    const idNumber = String(body.id_number || '').trim();
    const password = String(body.password || '');
    const selectedServices = Array.isArray(body.selected_services)
      ? body.selected_services.filter((s) => ALLOWED_SERVICES.includes(s))
      : [];

    if (!fullName || !phoneNumber || !location || !idNumber || selectedServices.length === 0) {
      sendJson(
        res,
        400,
        { error: 'Full name, phone number, location, verifiable ID, and at least one selected service are required.' },
        secHeaders
      );
      return true;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      sendJson(
        res,
        400,
        { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` },
        secHeaders
      );
      return true;
    }

    const rl = checkRateLimit(`pub-reg:${getClientIp(req)}`, 30, 5 * 60 * 1000);
    if (!rl.allowed) {
      sendJson(res, 429, { error: 'Too many registration requests.' }, { ...secHeaders, 'Retry-After': String(rl.retryAfterSec) });
      return true;
    }

    const langInfo = detectNigerianLanguage(location);
    const preferredLanguage = body.preferred_language || 'en';
    const encryptedId = encryptSensitiveField(idNumber);

    const { rows } = await pool.query(
      `INSERT INTO users (full_name, phone_number, email, location, id_type, id_number, id_verification_status, selected_services, hausa_dialect, preferred_language, password_hash)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7::jsonb, $8, $9, $10)
       RETURNING id, full_name, phone_number, email, location, id_type, id_verification_status, selected_services, hausa_dialect, preferred_language, created_at`,
      [fullName, phoneNumber, email, location, idType, encryptedId, JSON.stringify(selectedServices), langInfo.dialect || '', preferredLanguage, hashPassword(password)]
    );

    const user = rows[0];
    const session = await createUserSession(user.id);
    sendJson(
      res,
      201,
      { user: publicUser(user), language_detection: langInfo, status: 'registered' },
      { ...secHeaders, 'Set-Cookie': userSessionCookie(session.token, req) }
    );
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/login') {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`user-login:${ip}`, 10, 15 * 60 * 1000);
    if (!rl.allowed) {
      sendJson(
        res,
        429,
        { error: 'Too many sign-in attempts. Try again later.' },
        { ...secHeaders, 'Retry-After': String(rl.retryAfterSec) }
      );
      return true;
    }

    const body = await readJsonBody(req);
    const phoneNumber = String(body.phone_number || '').trim();
    const password = String(body.password || '');

    if (!phoneNumber || !password) {
      sendJson(res, 400, { error: 'Phone number and password are required.' }, secHeaders);
      return true;
    }

    const { rows } = await pool.query(
      'SELECT * FROM users WHERE phone_number = $1 LIMIT 1',
      [phoneNumber]
    );
    const user = rows[0];
    const valid = user && user.password_hash && verifyPassword(password, user.password_hash);

    if (!valid) {
      sendJson(res, 401, { error: 'Invalid phone number or password.' }, secHeaders);
      return true;
    }

    const session = await createUserSession(user.id);
    sendJson(
      res,
      200,
      { authenticated: true, user: publicUser(user) },
      { ...secHeaders, 'Set-Cookie': userSessionCookie(session.token, req) }
    );
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/auth/logout') {
    await destroyUserSession(req);
    sendJson(res, 200, { authenticated: false }, { ...secHeaders, 'Set-Cookie': clearUserSessionCookie(req) });
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/auth/me') {
    const user = await resolveUserSession(req);
    if (!user) {
      sendJson(res, 401, { authenticated: false }, secHeaders);
      return true;
    }
    sendJson(res, 200, { authenticated: true, user: publicUser(user) }, secHeaders);
    return true;
  }

  return false;
}
