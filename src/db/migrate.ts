import fs from 'node:fs/promises';
import path from 'node:path';
import { loadEnv } from '../config/env';
import { createNeonPool } from './pool';

export async function runMigrations(databaseUrl?: string): Promise<void> {
  const url = databaseUrl ?? loadEnv().databaseUrl;
  if (!url) {
    throw new Error('DATABASE_URL is required to run migrations');
  }

  const pool = createNeonPool(url);
  const sqlDir = path.resolve(process.cwd(), 'sql');

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const files = (await fs.readdir(sqlDir))
      .filter((f) => f.endsWith('.sql') && !f.includes('seed'))
      .sort();

    for (const file of files) {
      const existing = await pool.query(
        'SELECT 1 FROM schema_migrations WHERE filename = $1',
        [file],
      );
      if (existing.rowCount && existing.rowCount > 0) {
        console.log(`[migrate] Skipping already applied ${file}`);
        continue;
      }

      const sql = await fs.readFile(path.join(sqlDir, file), 'utf8');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.log(`[migrate] Applied ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  runMigrations()
    .then(() => {
      console.log('[migrate] Done');
      process.exit(0);
    })
    .catch((err) => {
      console.error('[migrate] Failed:', err);
      process.exit(1);
    });
}
