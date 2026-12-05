import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { UnauthorizedError } from '../shared/errors';
import { AuthenticatedUser } from '../shared/types';

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export function createAuthMiddleware(jwtSecret: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const header = req.header('authorization');
    if (!header || !header.startsWith('Bearer ')) {
      next(new UnauthorizedError('Missing or invalid Authorization header'));
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      next(new UnauthorizedError('Empty Bearer token'));
      return;
    }

    try {
      const payload = jwt.verify(token, jwtSecret) as jwt.JwtPayload;
      if (!payload.sub || typeof payload.phone !== 'string') {
        next(new UnauthorizedError('Invalid token payload', 'INVALID_TOKEN'));
        return;
      }

      req.user = {
        userId: String(payload.sub),
        phone: payload.phone,
      };
      next();
    } catch {
      next(new UnauthorizedError('Invalid or expired token', 'INVALID_TOKEN'));
    }
  };
}
