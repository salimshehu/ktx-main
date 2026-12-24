import crypto from 'node:crypto';
import { SESSION_SECRET } from '../config.js';

function getPiiKey() {
  const raw = process.env.PII_ENCRYPTION_KEY || SESSION_SECRET || 'tx-dev-session-secret-change-me';
  return crypto.createHash('sha256').update(String(raw)).digest();
}

export function encryptSensitiveField(plaintext) {
  const str = String(plaintext || '').trim();
  if (!str) return '';
  if (str.startsWith('enc:v1:')) return str;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getPiiKey(), iv);
  const encrypted = Buffer.concat([cipher.update(str, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptSensitiveField(value) {
  const str = String(value || '');
  if (!str.startsWith('enc:v1:')) return str;
  try {
    const [, , ivB64, tagB64, dataB64] = str.split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getPiiKey(), Buffer.from(ivB64, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return '***';
  }
}

export function maskIdNumber(value) {
  const plain = decryptSensitiveField(value);
  if (!plain) return '—';
  if (plain.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, plain.length - 4))}${plain.slice(-4)}`;
}

export const ALL_ADMIN_PRIVILEGES = [
  'view_overview',
  'view_farms',
  'view_mining',
  'view_biotech',
  'view_aiml',
  'manage_inquiries',
  'push_telemetry',
  'manage_admins',
];

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  const [salt, hashHex] = String(storedHash || '').split(':');
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}
