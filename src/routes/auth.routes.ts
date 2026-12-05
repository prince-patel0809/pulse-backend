import { Router } from 'express';
import { z } from 'zod';
import { AuthController } from '../controllers/auth.controller';
import { validateBody } from '../middleware/validate.middleware';

const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, 'Phone must be in E.164 format (e.g. +910000000001)');

const requestOtpSchema = z.object({
  phone: phoneSchema,
});

const verifyOtpSchema = z.object({
  phone: phoneSchema,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'OTP code must be a 6-digit string'),
});

export function createAuthRouter(controller: AuthController): Router {
  const router = Router();
  router.post('/otp/request', validateBody(requestOtpSchema), controller.requestOtp);
  router.post('/otp/verify', validateBody(verifyOtpSchema), controller.verifyOtp);
  return router;
}
