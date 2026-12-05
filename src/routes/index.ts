import { RequestHandler, Router } from 'express';
import { AuthController } from '../controllers/auth.controller';
import { CallController } from '../controllers/call.controller';
import { HealthController } from '../controllers/health.controller';
import { ListenerController } from '../controllers/listener.controller';
import { WalletController } from '../controllers/wallet.controller';
import { createAuthRouter } from './auth.routes';
import { createCallRouter } from './call.routes';
import { createListenerRouter } from './listener.routes';
import { createWalletRouter } from './wallet.routes';

export interface RouteDependencies {
  requireAuth: RequestHandler;
  healthController: HealthController;
  authController: AuthController;
  walletController: WalletController;
  listenerController: ListenerController;
  callController: CallController;
}

export function createApiRouter(deps: RouteDependencies): Router {
  const router = Router();

  router.get('/health', deps.healthController.check);
  router.use('/auth', createAuthRouter(deps.authController));
  router.use('/wallet', createWalletRouter(deps.walletController, deps.requireAuth));
  router.use('/listeners', createListenerRouter(deps.listenerController, deps.requireAuth));
  router.use('/calls', createCallRouter(deps.callController, deps.requireAuth));

  return router;
}
