import { pool } from './pool.js';
import { SCHEMA_SQL } from './schema.js';
import { MIGRATION_SQL, SESSION_SCHEMA_SQL } from './migrations.js';
import { runSeeds } from './seed.js';

export async function initDatabase() {
  await pool.query(SCHEMA_SQL);
  await pool.query(MIGRATION_SQL);
  await pool.query(SESSION_SCHEMA_SQL);
  await runSeeds();
}

export { pool } from './pool.js';
export {
  encryptSensitiveField,
  decryptSensitiveField,
  maskIdNumber,
  hashPassword,
  verifyPassword,
  hashToken,
  ALL_ADMIN_PRIVILEGES,
} from './crypto.js';
