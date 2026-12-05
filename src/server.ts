import { createApp } from './app';
import { loadEnv } from './config/env';
import { createNeonPool } from './db/pool';
import { PostgresDataStore } from './repositories/postgres.repository';

async function bootstrap(): Promise<void> {
  const env = loadEnv();
  if (!env.databaseUrl) {
    throw new Error(
      'DATABASE_URL environment variable is required. Ensure you created a .env file (cp .env.example .env) with your Neon PostgreSQL connection string.',
    );
  }

  const pool = createNeonPool(env.databaseUrl);
  const store = new PostgresDataStore(pool);

  // Fail fast if Neon Postgres is unreachable
  await store.ping();

  const app = createApp({ store, env });
  const server = app.listen(env.port, () => {
    console.log(`[pulse-backend] Listening on http://localhost:${env.port} (${env.nodeEnv})`);
  });

  const shutdown = async (signal: string) => {
    console.log(`[pulse-backend] Received ${signal}, shutting down gracefully...`);
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('[pulse-backend] Fatal startup error:', err);
  process.exit(1);
});
