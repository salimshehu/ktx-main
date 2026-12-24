import { pool } from './pool.js';
import { getClientIp } from '../http/security.js';

export async function recordAuditLog(actor, action, targetType, targetId, details, req) {
  try {
    await pool.query(
      `INSERT INTO admin_audit_logs (actor_username, action, target_type, target_id, details, ip_address)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [
        String(actor || 'system'),
        String(action),
        String(targetType || ''),
        String(targetId || ''),
        JSON.stringify(details || {}),
        getClientIp(req),
      ]
    );
  } catch {
    // non-fatal audit write
  }
}
