import { Router, type Request } from 'express';
import type { Model } from 'mongoose';
import { z } from 'zod';
import { HEALTH_EVENT_TYPES, MILK_ROUTES, ROLES, ROUTES, SPECIES } from '@nasl/shared';
import { AppError } from '../errors.ts';
import { parse, pathParam, userIdOf } from '../http/validate.ts';
import { recordAudit } from '../models/auditLog.model.ts';
import { Animal } from '../models/animal.model.ts';
import type { TenantDocument } from '../models/base.ts';
import {
  Abortion,
  Birth,
  CHECK_METHODS,
  CHECK_RESULTS,
  MATING_METHODS,
  Mating,
  PregnancyCheck,
  Weaning,
} from '../models/breeding.model.ts';
import { Farm } from '../models/farm.model.ts';
import { EXPENSE_CATEGORIES, FeedLog, Transaction } from '../models/finance.model.ts';
import { Group } from '../models/group.model.ts';
import { HealthEvent } from '../models/health.model.ts';
import { DOSE_UNITS, InventoryItem } from '../models/inventory.model.ts';
import { Membership } from '../models/membership.model.ts';
import { MilkCollection, MilkDisposition, MilkTestDay } from '../models/milk.model.ts';
import { Movement } from '../models/movement.model.ts';
import { User } from '../models/user.model.ts';
import { WEIGHT_METHODS, Weight } from '../models/weight.model.ts';
import { TenantRepository } from '../repositories/tenantRepository.ts';
import { BreedingService } from '../services/breeding.service.ts';

/**
 * The operator console's write access to a farm's records.
 *
 * New records are created through the farm's own validated routes (see `requireFarmAccess`), so
 * this router covers only what no farm role can do: correct or remove a record already on file,
 * and manage the farm itself and its members. Every change needs a reason and writes the full
 * record before and after to the audit log, which is how the original stays on file.
 *
 * Fields that drive a safety rule are deliberately not editable. A treatment's date, product and
 * withdrawal dates cannot be changed, and a treatment cannot be deleted while its withdrawal is
 * running: a wrong entry can widen a restriction, never end one early. A mistaken treatment that
 * has expired can be deleted and entered again.
 */

const reason = z.string().trim().min(3).max(300);
const isoDate = z.string().date('Use a valid YYYY-MM-DD date');
const text = (max: number) => z.string().trim().max(max).nullable();
const money = z.number().min(0).max(10_000_000);

type DamRecord = TenantDocument & { damId?: string };
type AnimalRecord = TenantDocument & { animalId?: string };
interface CollectionSpec {
  model: Model<TenantDocument>;
  /** Field the records are listed by, newest first. */
  sortBy: string;
  /** Editable fields, or null when records are changed only through the farm routes. */
  edit: z.ZodObject<z.ZodRawShape> | null;
  /** Fields of `edit` holding YYYY-MM-DD strings to be stored as dates. */
  dates?: string[];
  /** Deletion is handled by the farm routes (animals, pens), which apply their own rules. */
  deleteThroughFarmRoutes?: boolean;
  /** Derived state to rebuild after a record changes. */
  after?: 'repro' | 'lastWeight';
}

const spec = (value: Omit<CollectionSpec, 'model'> & { model: unknown }) => value as CollectionSpec;

const COLLECTIONS: Record<string, CollectionSpec> = {
  animals: spec({ model: Animal, sortBy: 'createdAt', edit: null, deleteThroughFarmRoutes: true }),
  groups: spec({ model: Group, sortBy: 'createdAt', edit: null, deleteThroughFarmRoutes: true }),
  movements: spec({
    model: Movement,
    sortBy: 'date',
    edit: z.object({ date: isoDate, reason: text(200) }),
    dates: ['date'],
  }),
  matings: spec({
    model: Mating,
    sortBy: 'startDate',
    // The start date fixes the expected due date, so a wrong one is deleted and recorded again.
    edit: z.object({
      method: z.enum(MATING_METHODS),
      endDate: isoDate.nullable(),
      sireUncertain: z.boolean(),
      notes: text(300),
    }),
    dates: ['endDate'],
    after: 'repro',
  }),
  pregnancyChecks: spec({
    model: PregnancyCheck,
    sortBy: 'date',
    edit: z.object({
      date: isoDate,
      method: z.enum(CHECK_METHODS),
      result: z.enum(CHECK_RESULTS),
      fetusCount: z.number().int().min(0).max(6).nullable(),
    }),
    dates: ['date'],
    after: 'repro',
  }),
  births: spec({
    model: Birth,
    sortBy: 'date',
    edit: z.object({
      date: isoDate,
      assisted: z.boolean(),
      difficulty: z.number().int().min(1).max(4),
      mothering: z.number().int().min(1).max(5).nullable(),
      notes: text(300),
    }),
    dates: ['date'],
    after: 'repro',
  }),
  weanings: spec({
    model: Weaning,
    sortBy: 'date',
    edit: z.object({ date: isoDate }),
    dates: ['date'],
    after: 'repro',
  }),
  abortions: spec({
    model: Abortion,
    sortBy: 'date',
    edit: z.object({ date: isoDate, suspectedCause: text(200) }),
    dates: ['date'],
    after: 'repro',
  }),
  healthEvents: spec({
    model: HealthEvent,
    sortBy: 'date',
    edit: z.object({
      type: z.enum(HEALTH_EVENT_TYPES),
      doseValue: z.number().min(0).max(1000).nullable(),
      doseUnit: text(16),
      route: z.enum(ROUTES).nullable(),
      batchNo: text(40),
      administeredBy: z.string().trim().min(1).max(80),
      cost: z.number().min(0).max(100_000).nullable(),
      notes: text(300),
    }),
  }),
  weights: spec({
    model: Weight,
    sortBy: 'date',
    edit: z.object({
      date: isoDate,
      kg: z.number().min(0.1).max(200),
      method: z.enum(WEIGHT_METHODS),
    }),
    dates: ['date'],
    after: 'lastWeight',
  }),
  transactions: spec({
    model: Transaction,
    sortBy: 'date',
    edit: z.object({
      date: isoDate,
      amount: money,
      category: z.enum(EXPENSE_CATEGORIES).nullable(),
      counterparty: text(120),
      note: text(300),
      paid: z.boolean(),
    }),
    dates: ['date'],
  }),
  feedLogs: spec({
    model: FeedLog,
    sortBy: 'date',
    edit: z.object({
      date: isoDate,
      feedType: z.string().trim().min(1).max(60),
      qtyKg: z.number().min(0).max(100_000),
      cost: money.nullable(),
    }),
    dates: ['date'],
  }),
  milkTestDays: spec({
    model: MilkTestDay,
    sortBy: 'date',
    edit: z.object({ date: isoDate, kg: z.number().min(0).max(20) }),
    dates: ['date'],
  }),
  milkCollections: spec({
    model: MilkCollection,
    sortBy: 'date',
    edit: z.object({
      date: isoDate,
      session: z.enum(['morning', 'evening', 'day']),
      qtyKg: z.number().min(0).max(100_000),
      note: text(200),
    }),
    dates: ['date'],
  }),
  milkDispositions: spec({
    model: MilkDisposition,
    sortBy: 'date',
    edit: z.object({
      date: isoDate,
      route: z.enum(MILK_ROUTES),
      milkKg: z.number().min(0).max(100_000),
      outputKg: z.number().min(0).max(100_000).nullable(),
      revenue: z.number().min(0).nullable(),
      paid: z.boolean(),
      buyer: text(120),
      note: text(200),
    }),
    dates: ['date'],
  }),
  inventory: spec({
    model: InventoryItem,
    sortBy: 'createdAt',
    edit: z.object({
      batchNo: z.string().trim().min(1).max(40),
      expiry: isoDate,
      qtyRemaining: z.number().min(0).max(100_000),
      unit: z.enum(DOSE_UNITS),
      unitCost: z.number().min(0).max(100_000).nullable(),
      supplier: text(120),
    }),
    dates: ['expiry'],
  }),
};

export const ADMIN_RECORD_COLLECTIONS = Object.keys(COLLECTIONS);

const listQuery = z.object({
  deleted: z.enum(['exclude', 'only']).default('exclude'),
  animalId: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  skip: z.coerce.number().int().min(0).default(0),
});

const farmPatch = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    country: z.string().length(2).optional(),
    currency: z.string().length(3).optional(),
    timezone: z.string().min(1).max(64).optional(),
    species: z.array(z.enum(SPECIES)).min(1).optional(),
    calendarPreference: z.enum(['hijri', 'gregorian']).optional(),
    reason,
  })
  .strict();

const MEMBER_ROLES = ROLES.filter((role) => role !== 'owner') as [string, ...string[]];
const memberInput = z
  .object({
    identifier: z.string().trim().toLowerCase().min(3).max(254),
    role: z.enum(MEMBER_ROLES),
    expiresAt: isoDate.nullable().optional(),
    reason,
  })
  .strict();
const memberPatch = z
  .object({
    role: z.enum(MEMBER_ROLES).optional(),
    status: z.enum(['active', 'revoked']).optional(),
    expiresAt: isoDate.nullable().optional(),
    reason,
  })
  .strict();

function collectionOf(req: Request): CollectionSpec & { name: string } {
  const name = pathParam(req, 'collection');
  const found = Object.hasOwn(COLLECTIONS, name) ? COLLECTIONS[name] : undefined;
  if (!found) throw AppError.notFound('Unknown record type');
  return { ...found, name };
}

/** Any farm, deleted or not: the console must be able to see and restore a deleted one. */
async function loadFarm(farmId: string) {
  const farm = await Farm.findById(farmId).exec();
  if (!farm) throw AppError.notFound('Farm not found');
  return farm;
}

async function liveFarm(farmId: string) {
  const farm = await loadFarm(farmId);
  if (farm.deletedAt) throw AppError.conflict('Restore this farm before changing it.');
  return farm;
}

export function adminFarmDataRoutes(production: boolean): Router {
  const router = Router({ mergeParams: true });
  const breeding = new BreedingService(production);

  const rebuild = async (spec: CollectionSpec, farmId: string, record: TenantDocument) => {
    if (spec.after === 'repro') {
      const damId = (record as DamRecord).damId;
      if (damId && (await new TenantRepository(Animal).exists(farmId, { _id: damId })))
        await breeding.recomputeRepro(farmId, damId);
    }
    if (spec.after === 'lastWeight') {
      const animalId = (record as AnimalRecord).animalId;
      if (!animalId) return;
      const latest = await new TenantRepository(Weight).findOne(farmId, { animalId } as never, {
        sort: { date: -1, createdAt: -1, _id: -1 },
      });
      await new TenantRepository(Animal).updateById(farmId, animalId, {
        $set: { lastWeightKg: latest?.kg ?? null },
      });
    }
  };

  // ---------------------------------------------------------------- farm --

  router.patch('/', async (req, res) => {
    const farmId = pathParam(req, 'farmId');
    const { reason: why, ...changes } = parse(farmPatch, req.body);
    if (Object.keys(changes).length === 0) throw AppError.badRequest('Nothing to change.');
    const farm = await liveFarm(farmId);
    const before = Object.fromEntries(
      Object.keys(changes).map((key) => [key, farm.get(key) as unknown]),
    );
    farm.set(changes);
    await farm.save();
    await recordAudit({
      actorId: userIdOf(req),
      action: 'farm.update',
      targetType: 'farm',
      targetId: farmId,
      reason: why,
      before,
      after: changes,
    });
    res.json({ id: farm._id, name: farm.name });
  });

  /**
   * Delete a farm. Its members lose access and it leaves every list, but nothing is erased: the
   * records stay, and restoring the farm gives back exactly the access this deletion took away.
   */
  router.post('/delete', async (req, res) => {
    const farmId = pathParam(req, 'farmId');
    const input = parse(z.object({ reason, confirmName: z.string() }).strict(), req.body);
    const farm = await liveFarm(farmId);
    if (input.confirmName.trim() !== farm.name)
      throw AppError.badRequest('Type the farm name exactly to confirm.', {
        reason: 'confirmName',
      });
    const revoked = await Membership.find({ farmId, status: 'active' }).select('_id').lean();
    await Membership.updateMany(
      { _id: { $in: revoked.map((m) => m._id) } },
      { $set: { status: 'revoked', revokedWithFarm: true } },
    );
    farm.deletedAt = new Date();
    await farm.save();
    await recordAudit({
      actorId: userIdOf(req),
      action: 'farm.delete',
      targetType: 'farm',
      targetId: farmId,
      reason: input.reason,
      after: { deletedAt: farm.deletedAt, revokedMemberships: revoked.map((m) => m._id) },
    });
    res.status(204).end();
  });

  router.post('/restore', async (req, res) => {
    const farmId = pathParam(req, 'farmId');
    const input = parse(z.object({ reason }).strict(), req.body);
    const farm = await loadFarm(farmId);
    if (!farm.deletedAt) throw AppError.conflict('This farm is not deleted.');
    const restored = await Membership.updateMany(
      { farmId, status: 'revoked', revokedWithFarm: true },
      { $set: { status: 'active', revokedWithFarm: false } },
    );
    const before = { deletedAt: farm.deletedAt };
    farm.deletedAt = null;
    await farm.save();
    await recordAudit({
      actorId: userIdOf(req),
      action: 'farm.restore',
      targetType: 'farm',
      targetId: farmId,
      reason: input.reason,
      before,
      after: { restoredMemberships: restored.modifiedCount },
    });
    res.status(204).end();
  });

  // ------------------------------------------------------------- members --

  router.post('/members', async (req, res) => {
    const farmId = pathParam(req, 'farmId');
    const input = parse(memberInput, req.body);
    const farm = await liveFarm(farmId);
    const user = await User.findOne({
      ...(input.identifier.includes('@')
        ? { email: input.identifier }
        : { username: input.identifier }),
      status: 'approved',
      isPlatformAdmin: { $ne: true },
    })
      .select('_id')
      .lean();
    if (!user) throw AppError.badRequest('Choose an approved farm user.');
    if (user._id === farm.ownerUserId) throw AppError.conflict('This user already owns the farm.');
    const existing = await Membership.findOne({ farmId, userId: user._id }).lean();
    if (existing?.status === 'active')
      throw AppError.conflict('This user is already a member of the farm.');
    const values = {
      role: input.role,
      status: 'active' as const,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
      revokedWithFarm: false,
      invitedBy: userIdOf(req),
    };
    const membership = await Membership.findOneAndUpdate(
      { farmId, userId: user._id },
      { $set: values, $setOnInsert: { farmId, userId: user._id } },
      { upsert: true, new: true },
    ).lean();
    await recordAudit({
      actorId: userIdOf(req),
      action: 'farm.member.add',
      targetType: 'farm',
      targetId: farmId,
      reason: input.reason,
      before: existing ? { role: existing.role, status: existing.status } : null,
      after: { userId: user._id, role: values.role, expiresAt: values.expiresAt },
    });
    res.status(201).json({ userId: membership?.userId, role: membership?.role });
  });

  router.patch('/members/:userId', async (req, res) => {
    const farmId = pathParam(req, 'farmId');
    const userId = pathParam(req, 'userId');
    const { reason: why, expiresAt, ...input } = parse(memberPatch, req.body);
    const farm = await liveFarm(farmId);
    // The owner's membership follows ownership, which has its own audited transfer.
    if (userId === farm.ownerUserId)
      throw AppError.conflict('Change the owner instead of editing their membership.');
    const existing = await Membership.findOne({ farmId, userId }).lean();
    if (!existing) throw AppError.notFound('Member not found');
    const changes = {
      ...input,
      ...(expiresAt === undefined ? {} : { expiresAt: expiresAt ? new Date(expiresAt) : null }),
    };
    if (Object.keys(changes).length === 0) throw AppError.badRequest('Nothing to change.');
    await Membership.updateOne({ _id: existing._id }, { $set: changes });
    await recordAudit({
      actorId: userIdOf(req),
      action: 'farm.member.update',
      targetType: 'farm',
      targetId: farmId,
      reason: why,
      before: {
        userId,
        role: existing.role,
        status: existing.status,
        expiresAt: existing.expiresAt,
      },
      after: { userId, ...changes },
    });
    res.json({ userId, ...changes });
  });

  // ------------------------------------------------------------- records --

  router.get('/records/:collection', async (req, res) => {
    const farmId = pathParam(req, 'farmId');
    const spec = collectionOf(req);
    const query = parse(listQuery, req.query);
    await loadFarm(farmId);
    const repository = new TenantRepository(spec.model);
    const filter = {
      ...(query.deleted === 'only' ? { deletedAt: { $ne: null } } : {}),
      ...(query.animalId ? { $or: [{ animalId: query.animalId }, { damId: query.animalId }] } : {}),
    };
    const [records, total] = await Promise.all([
      repository.find(farmId, filter as never, {
        sort: { [spec.sortBy]: -1, _id: 1 },
        skip: query.skip,
        limit: query.limit,
      }),
      repository.count(farmId, filter as never),
    ]);
    res.json({
      records: records.map(({ _id, farmId: _farm, ...rest }) => ({ id: _id, ...rest })),
      total,
      editable: spec.edit ? Object.keys(spec.edit.shape) : [],
      deleteThroughFarmRoutes: spec.deleteThroughFarmRoutes === true,
    });
  });

  router.patch('/records/:collection/:recordId', async (req, res) => {
    const farmId = pathParam(req, 'farmId');
    const recordId = pathParam(req, 'recordId');
    const spec = collectionOf(req);
    if (!spec.edit) throw AppError.badRequest('Edit this record from its own page.');
    const input = parse(
      z.object({ reason, changes: spec.edit.partial().strict() }).strict(),
      req.body,
    );
    const changes: Record<string, unknown> = { ...input.changes };
    for (const key of spec.dates ?? [])
      if (typeof changes[key] === 'string') changes[key] = new Date(changes[key]);
    if (Object.keys(changes).length === 0) throw AppError.badRequest('Nothing to change.');
    await liveFarm(farmId);
    const repository = new TenantRepository(spec.model);
    const before = await repository.findById(farmId, recordId);
    if (!before) throw AppError.notFound('Record not found');
    const after = await repository.updateById(farmId, recordId, { $set: changes } as never);
    if (!after) throw AppError.notFound('Record not found');
    await rebuild(spec, farmId, after);
    await recordAudit({
      actorId: userIdOf(req),
      action: `farm.record.update`,
      targetType: spec.name,
      targetId: recordId,
      reason: input.reason,
      before,
      after,
    });
    const { _id, farmId: _farm, ...rest } = after;
    res.json({ id: _id, ...rest });
  });

  router.post('/records/:collection/:recordId/delete', async (req, res) => {
    const farmId = pathParam(req, 'farmId');
    const recordId = pathParam(req, 'recordId');
    const spec = collectionOf(req);
    if (spec.deleteThroughFarmRoutes)
      throw AppError.badRequest('Delete this record from its own page.');
    const input = parse(z.object({ reason }).strict(), req.body);
    await liveFarm(farmId);
    const repository = new TenantRepository(spec.model);
    const record = await repository.findById(farmId, recordId);
    if (!record) throw AppError.notFound('Record not found');
    if (spec.model === (HealthEvent as unknown)) {
      const event = record as TenantDocument & {
        withholdMeatUntil?: Date | null;
        withholdMilkUntil?: Date | null;
      };
      const now = Date.now();
      if (
        (event.withholdMeatUntil && event.withholdMeatUntil.getTime() > now) ||
        (event.withholdMilkUntil && event.withholdMilkUntil.getTime() > now)
      )
        throw AppError.conflict(
          'This treatment’s withdrawal period is still running, so it cannot be deleted.',
          { reason: 'activeWithdrawal' },
        );
    }
    await repository.softDelete(farmId, recordId);
    await rebuild(spec, farmId, record);
    await recordAudit({
      actorId: userIdOf(req),
      action: 'farm.record.delete',
      targetType: spec.name,
      targetId: recordId,
      reason: input.reason,
      before: record,
    });
    res.status(204).end();
  });

  router.post('/records/:collection/:recordId/restore', async (req, res) => {
    const farmId = pathParam(req, 'farmId');
    const recordId = pathParam(req, 'recordId');
    const spec = collectionOf(req);
    const input = parse(z.object({ reason }).strict(), req.body);
    await liveFarm(farmId);
    const restored = await new TenantRepository(spec.model).restore(farmId, recordId);
    if (!restored) throw AppError.notFound('Record not found');
    await rebuild(spec, farmId, restored);
    await recordAudit({
      actorId: userIdOf(req),
      action: 'farm.record.restore',
      targetType: spec.name,
      targetId: recordId,
      reason: input.reason,
      after: { farmId, deletedAt: null },
    });
    res.status(204).end();
  });

  return router;
}
