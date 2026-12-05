import fs from 'node:fs/promises';
import path from 'node:path';
import { loadEnv } from '../config/env';
import { createNeonPool } from './pool';

export async function runSeed(databaseUrl?: string): Promise<void> {
  const url = databaseUrl ?? loadEnv().databaseUrl;
  if (!url) {
    throw new Error('DATABASE_URL is required to run seed');
  }

  const pool = createNeonPool(url);
  const seedPath = path.resolve(process.cwd(), 'sql', '002_seed.sql');

  try {
    const sql = await fs.readFile(seedPath, 'utf8');
    await pool.query(sql);
    console.log('[seed] Seeded caller (+910000000001) and listener (Asha)');
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  runSeed()
    .then(() => {
      process.exit(0);
    })
    .catch((err) => {
      console.error('[seed] Failed:', err);
      process.exit(1);
    });
}
