import cors from 'cors';
import express, { Express } from 'express';
import helmet from 'helmet';
import { EnvConfig } from './config/env';
import { AuthController } from './controllers/auth.controller';
import { CallController } from './controllers/call.controller';
import { HealthController } from './controllers/health.controller';
import { ListenerController } from './controllers/listener.controller';
import { WalletController } from './controllers/wallet.controller';
import { createAuthMiddleware } from './middleware/auth.middleware';
import { errorMiddleware } from './middleware/error.middleware';
import { DataStore } from './repositories/interfaces';
import { createApiRouter } from './routes';
import { AuthService } from './services/auth.service';
import { CallService } from './services/call.service';
import { ListenerService } from './services/listener.service';
import { WalletService } from './services/wallet.service';
import { Clock, SystemClock } from './shared/clock';

export interface AppDependencies {
  store: DataStore;
  env: EnvConfig;
  clock?: Clock;
}

export function createApp({ store, env, clock = new SystemClock() }: AppDependencies): Express {
  const app = express();

  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: '64kb' }));

  const authService = new AuthService(store, env, clock);
  const walletService = new WalletService(store, clock);
  const listenerService = new ListenerService(store);
  const callService = new CallService(store, clock);

  const requireAuth = createAuthMiddleware(env.jwtSecret);

  const apiRouter = createApiRouter({
    requireAuth,
    healthController: new HealthController(store),
    authController: new AuthController(authService),
    walletController: new WalletController(walletService),
    listenerController: new ListenerController(listenerService),
    callController: new CallController(callService),
  });

  app.use('/', apiRouter);

  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: 'Route not found',
      },
    });
  });

  app.use(errorMiddleware);

  return app;
}
