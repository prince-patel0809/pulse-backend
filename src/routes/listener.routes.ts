import { RequestHandler, Router } from 'express';
import { ListenerController } from '../controllers/listener.controller';

export function createListenerRouter(
  controller: ListenerController,
  requireAuth: RequestHandler,
): Router {
  const router = Router();
  router.use(requireAuth);
  router.get('/', controller.listListeners);
  return router;
}
