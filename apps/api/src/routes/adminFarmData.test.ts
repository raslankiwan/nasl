import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { AuditLog } from '../models/auditLog.model.ts';
import { Animal } from '../models/animal.model.ts';
import { Farm } from '../models/farm.model.ts';
import { HealthEvent } from '../models/health.model.ts';
import { Membership } from '../models/membership.model.ts';
import { VetProduct } from '../models/vetProduct.model.ts';
import { Weight } from '../models/weight.model.ts';
import { clearDatabase, startTestMongo, stopTestMongo } from '../testing/mongo.ts';
import {
  api,
  fixtureUsername,
  makePlatformAdmin,
  signIn,
  signInWithFarm,
  testApp,
  withServer,
} from '../testing/harness.ts';

before(async () => {
  await startTestMongo();
});
after(async () => {
  await stopTestMongo();
});
beforeEach(async () => {
  await clearDatabase();
});

const iso = (d: Date) => d.toISOString().slice(0, 10);
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86_400_000));
const REASON = { 'x-nasl-admin-reason': encodeURIComponent('طلب المالك') };

async function setup(url: string) {
  const { session, farmId } = await signInWithFarm(url, 'farmowner', 'North farm');
  const staff = await signIn(url, 'operator', 'Operator');
  await makePlatformAdmin(staff.user.id);
  return {
    farmId,
    owner: api(url, session.accessToken),
    ownerId: session.user.id,
    admin: api(url, staff.accessToken),
    adminId: staff.user.id,
  };
}

describe('administrator farm access', () => {
  test('reads freely, writes only with a reason, and audits the write under the admin', async () => {
    await withServer(testApp(), async (url) => {
      const { farmId, admin, adminId } = await setup(url);
      assert.equal((await admin.get(`/v1/farms/${farmId}/animals`)).status, 200);

      const body = { species: 'sheep', sex: 'female', name: 'Admin entry' };
      const refused = await admin.post(`/v1/farms/${farmId}/animals`, body);
      assert.equal(refused.status, 400);

      const created = await admin
        .withHeaders(REASON)
        .post<{ id: string }>(`/v1/farms/${farmId}/animals`, body);
      assert.equal(created.status, 201);
      const intent = await AuditLog.findOne({ action: 'farm.admin.change.requested' }).lean();
      assert.equal(intent?.actorId, adminId);
      assert.equal(intent?.targetId, farmId);
      assert.equal(intent?.reason, 'طلب المالك');
      const outcome = await AuditLog.findOne({ action: 'farm.admin.change.completed' }).lean();
      assert.equal((outcome?.after as { status: number }).status, 201);
    });
  });

  test('farm users without membership still cannot reach another farm', async () => {
    await withServer(testApp(), async (url) => {
      const { farmId } = await setup(url);
      const stranger = await signIn(url, 'stranger');
      const client = api(url, stranger.accessToken).withHeaders(REASON);
      assert.equal((await client.get(`/v1/farms/${farmId}/animals`)).status, 403);
    });
  });
});

describe('administrator record corrections', () => {
  test('edits a weighing, keeps the original in the audit log and rebuilds the last weight', async () => {
    await withServer(testApp(), async (url) => {
      const { farmId, owner, admin } = await setup(url);
      const animal = await owner.post<{ id: string }>(`/v1/farms/${farmId}/animals`, {
        species: 'sheep',
        sex: 'female',
      });
      await owner.post(`/v1/farms/${farmId}/weights`, {
        animalId: animal.body.id,
        date: daysAgo(1),
        kg: 40,
      });
      const weight = await Weight.findOne({ farmId }).lean();

      const edited = await admin.patch(`/v1/admin/farms/${farmId}/records/weights/${weight!._id}`, {
        reason: 'Scale misread',
        changes: { kg: 42.5 },
      });
      assert.equal(edited.status, 200);
      assert.equal((await Animal.findById(animal.body.id).lean())?.lastWeightKg, 42.5);
      const audit = await AuditLog.findOne({ action: 'farm.record.update' }).lean();
      assert.equal((audit?.before as { kg: number }).kg, 40);

      const unknownField = await admin.patch(
        `/v1/admin/farms/${farmId}/records/weights/${weight!._id}`,
        { reason: 'Try farm', changes: { farmId: 'other' } },
      );
      assert.equal(unknownField.status, 400);

      const removed = await admin.post(
        `/v1/admin/farms/${farmId}/records/weights/${weight!._id}/delete`,
        { reason: 'Wrong animal' },
      );
      assert.equal(removed.status, 204);
      assert.equal((await Animal.findById(animal.body.id).lean())?.lastWeightKg, null);
      const listed = await admin.get<{ total: number }>(
        `/v1/admin/farms/${farmId}/records/weights?deleted=only`,
      );
      assert.equal(listed.body.total, 1);

      const restored = await admin.post(
        `/v1/admin/farms/${farmId}/records/weights/${weight!._id}/restore`,
        { reason: 'Right animal after all' },
      );
      assert.equal(restored.status, 204);
      assert.equal((await Animal.findById(animal.body.id).lean())?.lastWeightKg, 42.5);
    });
  });

  test('a treatment inside its withdrawal cannot be deleted, and its withdrawal is not editable', async () => {
    await withServer(testApp(), async (url) => {
      const { farmId, owner, admin } = await setup(url);
      const product = await VetProduct.create({
        nameAr: 'أوكسي تتراسيكلين',
        nameEn: 'Oxytetracycline 20%',
        kind: 'antibiotic',
        withdrawalMeatDays: 28,
        withdrawalMilkDays: 7,
        source: 'Manufacturer datasheet',
      });
      const animal = await owner.post<{ id: string }>(`/v1/farms/${farmId}/animals`, {
        species: 'sheep',
        sex: 'female',
      });
      await owner.post(`/v1/farms/${farmId}/health/treatments`, {
        animalIds: [animal.body.id],
        date: iso(new Date()),
        type: 'treatment',
        productId: product._id,
        administeredBy: 'Vet',
      });
      const event = await HealthEvent.findOne({ farmId }).lean();
      const path = `/v1/admin/farms/${farmId}/records/healthEvents/${event!._id}`;

      const removed = await admin.post<{ error: { details: { reason: string } } }>(
        `${path}/delete`,
        { reason: 'Mistake' },
      );
      assert.equal(removed.status, 409);
      assert.equal(removed.body.error.details.reason, 'activeWithdrawal');

      const shortened = await admin.patch(path, {
        reason: 'Shorten',
        changes: { withholdMeatUntil: iso(new Date()) },
      });
      assert.equal(shortened.status, 400);

      const notes = await admin.patch(path, { reason: 'Add note', changes: { notes: 'Batch 7' } });
      assert.equal(notes.status, 200);
    });
  });

  test('records of another farm are not reachable through this farm', async () => {
    await withServer(testApp(), async (url) => {
      const { farmId, admin } = await setup(url);
      const other = await signInWithFarm(url, 'otherowner');
      const otherClient = api(url, other.session.accessToken);
      const animal = await otherClient.post<{ id: string }>(`/v1/farms/${other.farmId}/animals`, {
        species: 'sheep',
        sex: 'female',
      });
      await otherClient.post(`/v1/farms/${other.farmId}/weights`, {
        animalId: animal.body.id,
        date: daysAgo(1),
        kg: 40,
      });
      const weight = await Weight.findOne({ farmId: other.farmId }).lean();
      const res = await admin.patch(`/v1/admin/farms/${farmId}/records/weights/${weight!._id}`, {
        reason: 'Cross farm',
        changes: { kg: 1 },
      });
      assert.equal(res.status, 404);
      assert.equal((await Weight.findById(weight!._id).lean())?.kg, 40);
    });
  });
});

describe('administrator farm and member management', () => {
  test('edits settings, manages members, and deletes then restores the farm', async () => {
    await withServer(testApp(), async (url) => {
      const { farmId, owner, ownerId, admin } = await setup(url);
      const renamed = await admin.patch(`/v1/admin/farms/${farmId}`, {
        name: 'South farm',
        reason: 'Owner asked',
      });
      assert.equal(renamed.status, 200);
      assert.equal((await Farm.findById(farmId).lean())?.name, 'South farm');

      const worker = await signIn(url, 'farmworker');
      const added = await admin.post(`/v1/admin/farms/${farmId}/members`, {
        identifier: fixtureUsername('farmworker'),
        role: 'worker',
        reason: 'Hired',
      });
      assert.equal(added.status, 201);
      const promoted = await admin.patch(`/v1/admin/farms/${farmId}/members/${worker.user.id}`, {
        role: 'manager',
        reason: 'Promoted',
      });
      assert.equal(promoted.status, 200);
      const ownerEdit = await admin.patch(`/v1/admin/farms/${farmId}/members/${ownerId}`, {
        status: 'revoked',
        reason: 'Nope',
      });
      assert.equal(ownerEdit.status, 409);

      const wrongName = await admin.post(`/v1/admin/farms/${farmId}/delete`, {
        reason: 'Closed',
        confirmName: 'North farm',
      });
      assert.equal(wrongName.status, 400);
      const deleted = await admin.post(`/v1/admin/farms/${farmId}/delete`, {
        reason: 'Closed',
        confirmName: 'South farm',
      });
      assert.equal(deleted.status, 204);
      assert.equal((await owner.get(`/v1/farms/${farmId}/animals`)).status, 403);
      assert.equal(
        (await admin.withHeaders(REASON).get(`/v1/farms/${farmId}/animals`)).status,
        404,
      );

      const restored = await admin.post(`/v1/admin/farms/${farmId}/restore`, {
        reason: 'Reopened',
      });
      assert.equal(restored.status, 204);
      assert.equal((await owner.get(`/v1/farms/${farmId}/animals`)).status, 200);
      const membership = await Membership.findOne({ farmId, userId: worker.user.id }).lean();
      assert.equal(membership?.status, 'active');
      assert.equal(membership?.role, 'manager');
    });
  });
});
