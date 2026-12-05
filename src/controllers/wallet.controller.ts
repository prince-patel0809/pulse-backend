import { NextFunction, Request, Response } from 'express';
import { WalletService } from '../services/wallet.service';

export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  getWallet = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.walletService.getWallet(req.user!.userId);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };

  topUp = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { amount } = req.body as { amount: number };
      const idempotencyKey = req.header('idempotency-key')?.trim() || null;
      const result = await this.walletService.topUp(req.user!.userId, amount, idempotencyKey);
      res.status(result.idempotent ? 200 : 201).json(result);
    } catch (err) {
      next(err);
    }
  };
}
