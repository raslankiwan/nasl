import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@nasl/shared';
import type { Config } from '../config.ts';
import { AppError } from '../errors.ts';
import { parse } from '../http/validate.ts';
import { recordAudit } from '../models/auditLog.model.ts';
import { PasswordReset } from '../models/passwordReset.model.ts';
import { User } from '../models/user.model.ts';
import { requireVerificationMailer } from './emailVerification.ts';
import { hashPassword } from './passwords.ts';
import { mongoRateLimitStore } from './rateLimitStore.ts';
import { revokeAllForUser } from './tokens.ts';
import type { VerificationMailer } from './verificationEmail.ts';

const TTL_MS = 15 * 60_000;
const COOLDOWN_MS = 60_000;
const MAX_ATTEMPTS = 5;

/** Domain-separated from email verification so a code for one can never satisfy the other. */
function codeHash(challenge: string, code: string, secret: string) {
  return createHmac('sha256', secret).update(`password-reset:${challenge}:${code}`).digest('hex');
}

/**
 * Accounts that may reset by email. A seeded administrator with no password yet must use their
 * setup link, and a rejected registration has nothing to sign in to.
 */
const resettable = { passwordHash: { $type: 'string' }, status: { $ne: 'rejected' } };

/** Replace an account's password and end every session it has. */
export async function setPassword(userId: string, password: string) {
  const passwordHash = await hashPassword(password);
  const changed = await User.updateOne({ _id: userId }, { $set: { passwordHash } });
  if (!changed.matchedCount) throw AppError.notFound('User not found');
  // An outstanding emailed code must not outlive the password it was meant to replace.
  await PasswordReset.deleteMany({ userId });
  await revokeAllForUser(userId);
}

export function passwordResetRoutes(config: Config, send?: VerificationMailer) {
  const router = Router();
  router.use(
    rateLimit({
      windowMs: 15 * 60_000,
      limit: 30,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      store: mongoRateLimitStore('password-reset-ip'),
      handler: (_req, res) => {
        res.status(429).json({ error: { code: 'rate_limited', message: 'Try again later.' } });
      },
    }),
  );

  router.post('/forgot', async (req, res) => {
    const { email } = parse(
      z.object({ email: z.string().trim().toLowerCase().email().max(254) }).strict(),
      req.body,
    );
    requireVerificationMailer(send);
    // Identical public response for unknown, ineligible and throttled accounts, and for a failed
    // delivery: the form must not reveal which addresses have an account.
    let resetId: string = randomUUID();
    const user = await User.findOne({ email, ...resettable }).lean();
    if (user) {
      const now = new Date();
      const challengeId = randomUUID();
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      let issued = false;
      try {
        await PasswordReset.findOneAndUpdate(
          { userId: user._id, sentAt: { $lte: new Date(now.getTime() - COOLDOWN_MS) } },
          {
            $set: {
              challengeId,
              codeHash: codeHash(challengeId, code, config.JWT_SECRET),
              attempts: 0,
              sentAt: now,
              expiresAt: new Date(now.getTime() + TTL_MS),
            },
          },
          { upsert: true, new: true },
        );
        issued = true;
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        // Within the cooldown: keep the code already in the user's inbox working.
        resetId =
          (await PasswordReset.findOne({ userId: user._id }).lean())?.challengeId ?? resetId;
      }
      if (issued) {
        try {
          await send({
            id: challengeId,
            email: user.email,
            code,
            locale: user.locale,
            purpose: 'reset',
          });
          resetId = challengeId;
        } catch {
          await PasswordReset.deleteOne({ userId: user._id, challengeId });
        }
      }
    }
    res.json({ resetId });
  });

  router.post('/reset', async (req, res) => {
    const { resetId, code, password } = parse(
      z
        .object({
          resetId: z.string().uuid(),
          code: z.string().regex(/^\d{6}$/),
          password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
        })
        .strict(),
      req.body,
    );
    const invalid = () =>
      new AppError('reset_invalid', 'This code is invalid or expired. Request a new code.');
    const candidate = await PasswordReset.findOneAndUpdate(
      { challengeId: resetId, expiresAt: { $gt: new Date() }, attempts: { $lt: MAX_ATTEMPTS } },
      { $inc: { attempts: 1 } },
      { new: true },
    ).lean();
    if (
      !candidate ||
      !timingSafeEqual(
        Buffer.from(candidate.codeHash, 'hex'),
        Buffer.from(codeHash(resetId, code, config.JWT_SECRET), 'hex'),
      )
    )
      throw invalid();
    const consumed = await PasswordReset.findOneAndDelete({
      _id: candidate._id,
      challengeId: resetId,
      expiresAt: { $gt: new Date() },
    });
    if (!consumed) throw invalid();
    const user = await User.findOne({ _id: candidate.userId, ...resettable }).lean();
    if (!user) throw invalid();
    await setPassword(user._id, password);
    await recordAudit({
      actorId: user._id,
      action: 'user.password.reset_by_email',
      targetType: 'user',
      targetId: user._id,
    });
    res.json({ reset: true });
  });
  return router;
}
