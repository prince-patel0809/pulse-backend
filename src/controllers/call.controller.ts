import { NextFunction, Request, Response } from 'express';
import { CallService } from '../services/call.service';

export class CallController {
  constructor(private readonly callService: CallService) {}

  startCall = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { listener_id } = req.body as { listener_id: string };
      const idempotencyKey = req.header('idempotency-key')?.trim() || null;
      const result = await this.callService.startCall(
        req.user!.userId,
        listener_id,
        idempotencyKey,
      );
      res.status(result.idempotent ? 200 : 201).json(result);
    } catch (err) {
      next(err);
    }
  };

  heartbeat = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params as { id: string };
      const result = await this.callService.heartbeat(req.user!.userId, id);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };

  endCall = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = req.params as { id: string };
      const result = await this.callService.endCall(req.user!.userId, id);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };
}
