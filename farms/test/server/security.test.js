import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_ADMIN_PRIVILEGES,
  hashPassword,
  verifyPassword,
  encryptSensitiveField,
  decryptSensitiveField,
  maskIdNumber,
} from '../../src/server/db/index.js';

test('hashPassword and verifyPassword use salted scrypt and verify accurately', () => {
  const hash1 = hashPassword('SuperSecret#2026');
  const hash2 = hashPassword('SuperSecret#2026');

  assert.notEqual(hash1, hash2); // unique random salt per hash
  assert.ok(hash1.includes(':'));
  assert.equal(verifyPassword('SuperSecret#2026', hash1), true);
  assert.equal(verifyPassword('WrongPassword', hash1), false);
  assert.equal(verifyPassword('SuperSecret#2026', 'malformed'), false);
});

test('encryptSensitiveField, decryptSensitiveField, and maskIdNumber protect PII', () => {
  const nin = '12345678901';
  const encrypted = encryptSensitiveField(nin);

  assert.ok(encrypted.startsWith('enc:v1:'));
  assert.notEqual(encrypted, nin);
  assert.equal(decryptSensitiveField(encrypted), nin);
  assert.equal(maskIdNumber(encrypted), '*******8901');
  assert.equal(maskIdNumber(''), '—');
  assert.equal(encryptSensitiveField(encrypted), encrypted); // idempotent
});

test('ALL_ADMIN_PRIVILEGES includes all expected granular permissions', () => {
  for (const priv of [
    'view_overview',
    'view_farms',
    'view_mining',
    'view_biotech',
    'view_aiml',
    'manage_inquiries',
    'push_telemetry',
    'manage_admins',
  ]) {
    assert.ok(ALL_ADMIN_PRIVILEGES.includes(priv), `missing privilege ${priv}`);
  }
});
