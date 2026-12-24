import pg from 'pg';
import { DATABASE_URL, IS_PRODUCTION } from '../config.js';

const { Pool } = pg;

const USE_DB_SSL =
  process.env.DATABASE_SSL === 'true' ||
  (IS_PRODUCTION && process.env.DATABASE_SSL !== 'false');

export const pool = new Pool({
  connectionString: DATABASE_URL,
  ...(USE_DB_SSL ? { ssl: { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' } } : {}),
  connectionTimeoutMillis: 5000,
  max: Number(process.env.DB_POOL_MAX || 10),
});
