import { RequestHandler, Router } from 'express';
import { z } from 'zod';
import { CallController } from '../controllers/call.controller';
import { validateBody, validateParams } from '../middleware/validate.middleware';

const startCallSchema = z.object({
  listener_id: z.string().uuid('listener_id must be a valid UUID'),
});

const callIdParamsSchema = z.object({
  id: z.string().uuid('Call id must be a valid UUID'),
});

export function createCallRouter(
  controller: CallController,
  requireAuth: RequestHandler,
): Router {
  const router = Router();
  router.use(requireAuth);
  router.post('/', validateBody(startCallSchema), controller.startCall);
  router.post('/:id/heartbeat', validateParams(callIdParamsSchema), controller.heartbeat);
  router.post('/:id/end', validateParams(callIdParamsSchema), controller.endCall);
  return router;
}
