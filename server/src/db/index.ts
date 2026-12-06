import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { LIMITS } from '../constants.js';
import * as schema from './schema.js';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL environment variable is required');
}

export const pool = new pg.Pool({
  connectionString,
  max: LIMITS.DB_POOL_MAX,
  idleTimeoutMillis: LIMITS.DB_IDLE_TIMEOUT_MS,
  connectionTimeoutMillis: LIMITS.DB_CONNECT_TIMEOUT_MS,
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err);
});

export const db = drizzle(pool, { schema });

export async function checkDbHealth(): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export async function closeDb(): Promise<void> {
  await pool.end();
}
