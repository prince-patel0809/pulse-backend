import { NextFunction, Request, Response } from 'express';
import { ListenerService } from '../services/listener.service';

export class ListenerController {
  constructor(private readonly listenerService: ListenerService) {}

  listListeners = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const listeners = await this.listenerService.listListeners();
      res.status(200).json({ listeners });
    } catch (err) {
      next(err);
    }
  };
}
