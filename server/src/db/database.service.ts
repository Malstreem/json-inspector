import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { LIMITS } from '../constants.js';
import * as schema from './schema.js';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  readonly pool: pg.Pool;
  readonly db: NodePgDatabase<typeof schema>;

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is required');
    }

    this.pool = new pg.Pool({
      connectionString,
      max: LIMITS.DB_POOL_MAX,
      idleTimeoutMillis: LIMITS.DB_IDLE_TIMEOUT_MS,
      connectionTimeoutMillis: LIMITS.DB_CONNECT_TIMEOUT_MS,
    });

    this.pool.on('error', (err) => {
      console.error('Unexpected PostgreSQL pool error:', err);
    });

    this.db = drizzle(this.pool, { schema });
  }

  async checkHealth(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
