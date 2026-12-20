import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors.ts';
import { User } from '../models/user.model.ts';

/**
 * Gate the operator console.
 *
 * Being a platform admin grants access to tenant metadata, the shared reference libraries, and
 * management of any farm's records. Every write to a farm needs a reason and is audited with the
 * record as it was (see `adminFarmData.routes.ts` and `requireFarmAccess`).
 */
export function requirePlatformAdmin() {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.auth?.userId;
      if (req.auth?.impersonation) throw AppError.forbidden();
      if (!userId) throw AppError.unauthorized();

      const user = await User.findById(userId).select('isPlatformAdmin').lean().exec();
      if (!user?.isPlatformAdmin) throw AppError.notFound();

      next();
    } catch (err) {
      next(err);
    }
  };
}
