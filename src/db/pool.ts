import { Pool } from 'pg';

export function createNeonPool(databaseUrl: string): Pool {
  const usesNeonOrSsl =
    databaseUrl.includes('neon.tech') || databaseUrl.includes('sslmode=require');

  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: usesNeonOrSsl ? { rejectUnauthorized: false } : undefined,
  });

  pool.on('error', (err) => {
    console.error('[neon-pool] Unexpected idle client error:', err.message);
  });

  return pool;
}

export async function checkDatabaseHealth(pool: Pool): Promise<boolean> {
  const result = await pool.query('SELECT 1 AS ok');
  return result.rows[0]?.ok === 1;
}
