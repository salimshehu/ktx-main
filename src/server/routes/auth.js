import { pool, encryptSensitiveField } from '../db/index.js';
import { detectNigerianLanguage } from '../../shared/hausaLocalization.js';
import { checkRateLimit, getClientIp } from '../http/security.js';

export const ALLOWED_SERVICES = ['farmS', 'Tlog', 'Biotx', 'techx'];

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

    const rl = checkRateLimit(`pub-reg:${getClientIp(req)}`, 30, 5 * 60 * 1000);
    if (!rl.allowed) {
      sendJson(res, 429, { error: 'Too many registration requests.' }, { ...secHeaders, 'Retry-After': String(rl.retryAfterSec) });
      return true;
    }

    const langInfo = detectNigerianLanguage(location);
    const preferredLanguage = body.preferred_language || 'en';
    const encryptedId = encryptSensitiveField(idNumber);

    const { rows } = await pool.query(
      `INSERT INTO users (full_name, phone_number, email, location, id_type, id_number, id_verification_status, selected_services, hausa_dialect, preferred_language)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7::jsonb, $8, $9)
       RETURNING id, full_name, phone_number, email, location, id_type, id_verification_status, selected_services, hausa_dialect, preferred_language, created_at`,
      [fullName, phoneNumber, email, location, idType, encryptedId, JSON.stringify(selectedServices), langInfo.dialect || '', preferredLanguage]
    );
    sendJson(res, 201, { user: rows[0], language_detection: langInfo, status: 'registered' }, secHeaders);
    return true;
  }

  return false;
}
