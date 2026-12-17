import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { clearDatabase, startTestMongo, stopTestMongo } from '../testing/mongo.ts';
import {
  api,
  fixtureUsername,
  makePlatformAdmin,
  signIn,
  testApp,
  TEST_DEVICE,
  TEST_PASSWORD,
  verificationMessages,
  withServer,
} from '../testing/harness.ts';
import { AuditLog } from '../models/auditLog.model.ts';
import { PasswordReset } from '../models/passwordReset.model.ts';
import { User } from '../models/user.model.ts';

before(() => startTestMongo());
after(stopTestMongo);
beforeEach(async () => {
  await clearDatabase();
  verificationMessages.length = 0;
});

const NEW_PASSWORD = 'a-brand-new-passphrase';
const emailOf = (identity: string) => `${fixtureUsername(identity)}@example.test`;
const login = (url: string, identity: string, password: string) =>
  api(url).post('/v1/auth/login', {
    identifier: fixtureUsername(identity),
    password,
    deviceId: TEST_DEVICE,
  });
const forgot = (url: string, email: string) =>
  api(url).post<{ resetId: string }>('/v1/auth/password/forgot', { email });
const reset = (url: string, resetId: string, code: string, password = NEW_PASSWORD) =>
  api(url).post('/v1/auth/password/reset', { resetId, code, password });
const refresh = (url: string, refreshToken: string) =>
  api(url).post('/v1/auth/refresh', { refreshToken, deviceId: TEST_DEVICE });

test('an emailed code resets the password once and ends every existing session', async () => {
  await withServer(testApp(), async (url) => {
    const session = await signIn(url, 'forgetful');
    const { body } = await forgot(url, emailOf('forgetful').toUpperCase());
    const message = verificationMessages.at(-1)!;
    assert.equal(message.purpose, 'reset');
    assert.equal(message.id, body.resetId);
    assert.equal(JSON.stringify(body).includes(message.code), false);
    const stored = await PasswordReset.findOne({ challengeId: body.resetId }).lean();
    assert.notEqual(stored!.codeHash, message.code);

    // A code for this flow is useless for email verification, and vice versa.
    const verify = await api(url).post('/v1/auth/email/verify', {
      verificationId: body.resetId,
      code: message.code,
    });
    assert.equal(verify.status, 400);

    const short = await reset(url, body.resetId, message.code, 'short');
    assert.equal(short.status, 400);
    const results = await Promise.all([
      reset(url, body.resetId, message.code),
      reset(url, body.resetId, message.code),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);

    assert.equal((await login(url, 'forgetful', TEST_PASSWORD)).status, 401);
    assert.equal((await login(url, 'forgetful', NEW_PASSWORD)).status, 200);
    assert.equal((await refresh(url, session.refreshToken)).status, 401);
    const audit = await AuditLog.findOne({ action: 'user.password.reset_by_email' }).lean();
    assert.equal(audit?.targetId, session.user.id);
  });
});

test('the forgot form answers alike for unknown, rejected and passwordless accounts', async () => {
  await withServer(testApp(), async (url) => {
    await signIn(url, 'rejected');
    await User.updateOne({ username: fixtureUsername('rejected') }, { status: 'rejected' });
    await User.create({
      username: 'seeded',
      email: 'seeded@example.test',
      status: 'approved',
      isPlatformAdmin: true,
      adminProvisionedBy: 'seed',
    });
    for (const email of ['nobody@example.test', emailOf('rejected'), 'seeded@example.test']) {
      const result = await forgot(url, email);
      assert.equal(result.status, 200);
      assert.match(result.body.resetId, /^[0-9a-f-]{36}$/);
    }
    assert.equal(verificationMessages.length, 0);
    assert.equal(await PasswordReset.countDocuments(), 0);
  });
});

test('wrong guesses exhaust a code, expiry ends it, and a resend within a minute keeps it', async () => {
  await withServer(testApp(), async (url) => {
    await signIn(url, 'guessed');
    const first = await forgot(url, emailOf('guessed'));
    const correct = verificationMessages.at(-1)!.code;
    const again = await forgot(url, emailOf('guessed'));
    assert.equal(again.body.resetId, first.body.resetId);
    assert.equal(verificationMessages.length, 1);

    const wrong = correct === '000000' ? '111111' : '000000';
    for (let attempt = 0; attempt < 5; attempt++)
      assert.equal((await reset(url, first.body.resetId, wrong)).status, 400);
    assert.equal((await reset(url, first.body.resetId, correct)).status, 400);

    await PasswordReset.updateOne({}, { $set: { sentAt: new Date(0) } });
    const second = await forgot(url, emailOf('guessed'));
    assert.notEqual(second.body.resetId, first.body.resetId);
    await PasswordReset.updateOne({}, { $set: { expiresAt: new Date(0) } });
    const code = verificationMessages.at(-1)!.code;
    const expired = await reset(url, second.body.resetId, code);
    assert.equal(expired.status, 400);
    assert.equal((expired.body as { error: { code: string } }).error.code, 'reset_invalid');
    assert.equal((await login(url, 'guessed', TEST_PASSWORD)).status, 200);
  });
});

test('a failed delivery still gives the public answer and leaves no usable code', async () => {
  const failing = testApp({}, undefined, async () => {
    throw new Error('provider down');
  });
  await withServer(failing, async (url) => {
    await signIn(url, 'undelivered');
    const result = await forgot(url, emailOf('undelivered'));
    assert.equal(result.status, 200);
    assert.equal(await PasswordReset.countDocuments(), 0);
  });
});

test('an administrator resets a farm user password with a reason, and cannot reset an operator', async () => {
  await withServer(testApp(), async (url) => {
    const staff = await signIn(url, 'operator');
    await makePlatformAdmin(staff.user.id);
    const other = await signIn(url, 'second-operator');
    await makePlatformAdmin(other.user.id);
    const farmer = await signIn(url, 'farmer');
    await forgot(url, emailOf('farmer'));
    const admin = api(url, staff.accessToken);
    const path = (id: string) => `/v1/admin/users/${id}/password`;

    assert.equal(
      (
        await api(url, farmer.accessToken).post(path(farmer.user.id), {
          password: NEW_PASSWORD,
          reason: 'Phoned support',
        })
      ).status,
      // The console hides itself from anyone who is not an operator.
      404,
    );
    assert.equal((await admin.post(path(farmer.user.id), { password: NEW_PASSWORD })).status, 400);
    assert.equal(
      (await admin.post(path(farmer.user.id), { password: 'short', reason: 'Phoned' })).status,
      400,
    );
    for (const id of [staff.user.id, other.user.id])
      assert.equal(
        (await admin.post(path(id), { password: NEW_PASSWORD, reason: 'Takeover' })).status,
        403,
      );
    assert.equal(
      (await admin.post(path('missing-user'), { password: NEW_PASSWORD, reason: 'Phoned' })).status,
      404,
    );

    const done = await admin.post(path(farmer.user.id), {
      password: NEW_PASSWORD,
      reason: 'Phoned support from the farm',
    });
    assert.equal(done.status, 204);
    assert.equal((await login(url, 'farmer', TEST_PASSWORD)).status, 401);
    assert.equal((await login(url, 'farmer', NEW_PASSWORD)).status, 200);
    assert.equal((await refresh(url, farmer.refreshToken)).status, 401);
    assert.equal(await PasswordReset.countDocuments(), 0);
    assert.equal((await login(url, 'second-operator', TEST_PASSWORD)).status, 200);

    const audit = await AuditLog.findOne({ action: 'user.password.reset_by_admin' }).lean();
    assert.equal(audit?.actorId, staff.user.id);
    assert.equal(audit?.targetId, farmer.user.id);
    assert.equal(audit?.reason, 'Phoned support from the farm');
    assert.equal(JSON.stringify(audit).includes(NEW_PASSWORD), false);
  });
});
