import { NextFunction, Request, Response } from 'express';
import { DataStore } from '../repositories/interfaces';

export class HealthController {
  constructor(private readonly store: DataStore) {}

  check = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ok = await this.store.ping();
      res.status(ok ? 200 : 503).json({
        status: ok ? 'ok' : 'degraded',
        database: ok ? 'connected' : 'unavailable',
      });
    } catch (err) {
      next(err);
    }
  };
}
