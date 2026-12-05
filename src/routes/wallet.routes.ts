import { RequestHandler, Router } from 'express';
import { z } from 'zod';
import { WalletController } from '../controllers/wallet.controller';
import { validateBody } from '../middleware/validate.middleware';

const topupSchema = z.object({
  amount: z
    .number()
    .int('Amount must be a whole integer in INR')
    .min(1, 'Minimum top-up amount is ₹1')
    .max(100_000, 'Maximum single top-up amount is ₹100,000'),
});

export function createWalletRouter(
  controller: WalletController,
  requireAuth: RequestHandler,
): Router {
  const router = Router();
  router.use(requireAuth);
  router.get('/', controller.getWallet);
  router.post('/topups', validateBody(topupSchema), controller.topUp);
  return router;
}
