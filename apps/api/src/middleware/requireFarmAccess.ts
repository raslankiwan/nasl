import type { NextFunction, Request, Response } from 'express';
import { can, type Permission, type Role } from '@nasl/shared';
import { auditMutation } from '../auth/impersonation.ts';
import { AppError } from '../errors.ts';
import { Farm } from '../models/farm.model.ts';
import { Membership } from '../models/membership.model.ts';
import { User } from '../models/user.model.ts';

/** Header carrying an administrator's reason for changing a farm they are not a member of. */
export const ADMIN_REASON_HEADER = 'x-nasl-admin-reason';

/**
 * Authorise the caller against the farm in the route, then attach the membership.
 *
 * Every farm-scoped route mounts this, and every handler downstream reads `req.membership.farmId`
 * rather than the raw path parameter — so the value that reaches the repository is one the server
 * has verified, not one the client supplied.
 */
export function requireFarmAccess(permission: Permission) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.auth?.userId;
      if (!userId) throw AppError.unauthorized();

      // Express types a route parameter as `string | string[]`; a repeated :farmId is nonsense here.
      const param = req.params.farmId;
      const farmId = typeof param === 'string' ? param : undefined;
      if (!farmId) throw AppError.badRequest('Missing farm');

      const membership = await Membership.findOne({ farmId, userId, status: 'active' })
        .lean()
        .exec();

      if (!membership) {
        if (await adminFarmAccess(req, res, farmId, userId)) {
          next();
          return;
        }
        // A caller with no membership must not be able to tell an existing farm from a missing one.
        throw AppError.forbidden();
      }

      if (membership.expiresAt && membership.expiresAt.getTime() < Date.now()) {
        throw AppError.forbidden('Your access to this farm has expired.');
      }

      if (!can(membership.role as Role, permission)) {
        throw AppError.forbidden('Your role does not allow this.');
      }

      req.membership = { farmId, role: membership.role };
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * A platform administrator managing a farm from the operator console.
 *
 * They act with owner permissions on that farm alone, through the same validated routes a farmer
 * uses, so withdrawal gates, numbering and repro replay all still apply. Reads are unaudited, as
 * the support view was; every write must carry a reason and is audited before and after dispatch.
 * Never available inside a support session, which is already bound to one user's permissions.
 */
async function adminFarmAccess(req: Request, res: Response, farmId: string, userId: string) {
  if (req.auth?.impersonation) return false;
  const admin = await User.exists({ _id: userId, isPlatformAdmin: true, status: 'approved' });
  if (!admin) return false;
  const farm = await Farm.exists({ _id: farmId, deletedAt: null });
  if (!farm) throw AppError.notFound('Farm not found');
  req.membership = { farmId, role: 'owner' };
  res.set('Cache-Control', 'no-store');
  if (['GET', 'HEAD'].includes(req.method)) return true;
  const header = req.headers[ADMIN_REASON_HEADER];
  let reason = '';
  try {
    reason = typeof header === 'string' ? decodeURIComponent(header).trim() : '';
  } catch {
    reason = '';
  }
  if (reason.length < 3 || reason.length > 300)
    throw AppError.badRequest('Give a reason for this change.', { reason: 'adminReasonRequired' });
  await auditMutation(req, res, {
    actorId: userId,
    action: 'farm.admin.change',
    targetType: 'farm',
    targetId: farmId,
    reason,
    context: {},
  });
  return true;
}
