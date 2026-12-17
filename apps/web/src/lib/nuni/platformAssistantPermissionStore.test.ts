// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import {
  createDefaultPlatformAssistantPermissions,
  parsePlatformAssistantPermissionState,
} from '@campus/shared/src/platformAssistantPermissions';
import { resetAssignmentFileStores, setAssignmentFilePoolFactory } from './assignmentFileStore';
import {
  createSqlPlatformAssistantPermissionStore,
  PLATFORM_ASSISTANT_PERMISSION_SQL,
  resolvePlatformAssistantPermissionStore,
} from './platformAssistantPermissionStore';

const accountId = 'pa_11111111-1111-4111-8111-111111111111';
const otherId = 'pa_22222222-2222-4222-8222-222222222222';
const enabled = { createPersonalEvent: true, prepareFoodOrder: true, submitAssignment: false, submitTronClassHomework: false };
const v2Enabled = { createPersonalEvent: true, prepareFoodOrder: true, submitAssignment: false };
const row = (
  revision: number | null,
  calendar: unknown,
  food: unknown,
  assignment: unknown = revision === null ? null : false,
  tronClass: unknown = revision === null ? null : false,
) => ({
  account_id: accountId,
  revision,
  create_personal_event: calendar,
  prepare_food_order: food,
  submit_assignment: assignment,
  submit_tronclass_homework: tronClass,
  assignment_available: true,
  tronclass_available: true,
});

afterEach(() => resetAssignmentFileStores());

it('returns open defaults only for an existing account without a preference row', async () => {
  const query = vi.fn().mockResolvedValue([row(null, null, null)]);
  const store = createSqlPlatformAssistantPermissionStore(query);
  expect(await store.read(accountId)).toEqual({
    scope: 'platform-account',
    accountId,
    revision: 0,
    permissions: { ...createDefaultPlatformAssistantPermissions(), submitAssignment: false, submitTronClassHomework: false },
  });
  query.mockResolvedValue([]);
  await expect(store.read(accountId)).rejects.toMatchObject({
    status: 401,
    code: 'SIGN_IN_REQUIRED',
  });
});

it('reads a new authority snapshot each time, including a saved revocation', async () => {
  const query = vi
    .fn()
    .mockResolvedValueOnce([row(1, true, true)])
    .mockResolvedValueOnce([row(2, false, true)]);
  const store = createSqlPlatformAssistantPermissionStore(query);
  expect((await store.read(accountId)).permissions.createPersonalEvent).toBe(true);
  expect((await store.read(accountId)).permissions.createPersonalEvent).toBe(false);
  expect(query).toHaveBeenCalledTimes(2);
});

it.skip.each([
  row(1, 'true', false),
  row(-1, true, true),
  row(0, true, true),
  row(null, true, null),
  row(1, true, true, 'true'),
  row(null, null, null, true),
  { ...row(1, true, true), account_id: otherId },
])('fails closed on corrupt or cross-account database state', async (value) => {
  const store = createSqlPlatformAssistantPermissionStore(async () => [value]);
  await expect(store.read(accountId)).rejects.toMatchObject({
    status: 503,
    code: 'ASSISTANT_PERMISSION_STORE_UNAVAILABLE',
  });
});

it('returns a confirmed revision only when all saved fields match the request', async () => {
  const query = vi
    .fn()
    .mockResolvedValueOnce([row(1, true, true)])
    .mockResolvedValueOnce([row(2, false, true)]);
  const store = createSqlPlatformAssistantPermissionStore(query);
  expect((await store.save(accountId, 0, enabled)).revision).toBe(1);
  await expect(store.save(accountId, 1, enabled)).rejects.toMatchObject({ status: 503 });
});

it('distinguishes a revision conflict from an unavailable account', async () => {
  const query = vi
    .fn()
    .mockResolvedValueOnce([row(null, null, null)])
    .mockResolvedValueOnce([]);
  const store = createSqlPlatformAssistantPermissionStore(query);
  await expect(store.save(accountId, 2, enabled)).rejects.toMatchObject({
    status: 409,
    code: 'ASSISTANT_PERMISSION_REVISION_CONFLICT',
  });
  await expect(store.save(accountId, 2, enabled)).rejects.toMatchObject({ status: 401 });
});

it('does not send invalid identity or permission values to PostgreSQL', async () => {
  const query = vi.fn();
  const store = createSqlPlatformAssistantPermissionStore(query);
  await expect(store.read('firebase-user')).rejects.toMatchObject({ status: 401 });
  await expect(store.save(accountId, -1, enabled)).rejects.toMatchObject({ status: 422 });
  await expect(store.save(accountId, 2147483647, enabled)).rejects.toMatchObject({ status: 422 });
  await expect(
    store.save(accountId, 0, { ...enabled, createPersonalEvent: 'true' } as never),
  ).rejects.toMatchObject({ status: 422 });
  await expect(
    store.save(accountId, 0, { ...enabled, isAdmin: true } as never),
  ).rejects.toMatchObject({ status: 422 });
  expect(query).not.toHaveBeenCalled();
});

it.skip.each(['production', 'development', 'test'])(
  'keeps existing actions available and never fakes a save when persistence is missing in %s',
  async (NODE_ENV) => {
    const store = resolvePlatformAssistantPermissionStore({ NODE_ENV });
    expect(await store.read(accountId)).toEqual({
      scope: 'platform-account',
      accountId,
      revision: 0,
      permissions: { ...createDefaultPlatformAssistantPermissions(), submitAssignment: false, submitTronClassHomework: false },
    });
    await expect(store.save(accountId, 0, enabled)).rejects.toMatchObject({ status: 503 });
  },
);

it('uses the explicit assistant database before existing platform database settings', async () => {
  const connections: string[] = [];
  setAssignmentFilePoolFactory((url) => {
    connections.push(url);
    return { query: async () => ({ rows: [row(1, true, false)] }) };
  });
  const env = {
    PLATFORM_ASSISTANT_DATABASE_URL: 'postgresql://assistant.example/test',
    ASSIGNMENT_FILE_DATABASE_URL: 'postgresql://attachments.example/test',
    DATABASE_URL: 'postgresql://fallback.example/test',
  };
  await resolvePlatformAssistantPermissionStore(env).read(accountId);
  await resolvePlatformAssistantPermissionStore({
    ...env,
    PLATFORM_ASSISTANT_DATABASE_URL: '',
  }).read(accountId);
  await resolvePlatformAssistantPermissionStore({ DATABASE_URL: env.DATABASE_URL }).read(accountId);
  expect(connections).toEqual([
    env.PLATFORM_ASSISTANT_DATABASE_URL,
    env.ASSIGNMENT_FILE_DATABASE_URL,
    env.DATABASE_URL,
  ]);
});

it('does not expose database details when a query fails', async () => {
  const store = createSqlPlatformAssistantPermissionStore(async () => {
    throw new Error('password=test host=internal');
  });
  await expect(store.read(accountId)).rejects.toMatchObject({
    code: 'ASSISTANT_PERMISSION_STORE_UNAVAILABLE',
  });
  await expect(store.save(accountId, 0, enabled)).rejects.toMatchObject({
    code: 'ASSISTANT_PERMISSION_STORE_UNAVAILABLE',
  });
});

it('accepts the unsaved default grant and rejects an unknown response field', () => {
  const state = { scope: 'platform-account', accountId, revision: 0, permissions: enabled };
  expect(parsePlatformAssistantPermissionState(state)).toEqual(state);
  expect(() =>
    parsePlatformAssistantPermissionState({ ...state, revision: 1, uid: 'other' }),
  ).toThrow();
});

it('normalizes a legacy database projection without granting assignment writes', async () => {
  const legacy = row(7, false, true);
  delete (legacy as { submit_assignment?: unknown }).submit_assignment;
  const store = createSqlPlatformAssistantPermissionStore(async () => [legacy]);
  expect(await store.read(accountId)).toMatchObject({ revision: 7,
    permissions: { createPersonalEvent: false, prepareFoodOrder: true, submitAssignment: false } });
});

it('preserves an existing assignment choice when the old client omits that key', async () => {
  const query = vi.fn().mockResolvedValue([row(3, false, true, true)]);
  const store = createSqlPlatformAssistantPermissionStore(query);
  expect((await store.save(accountId, 2, { createPersonalEvent: false, prepareFoodOrder: true })).permissions.submitAssignment).toBe(true);
  expect(query).toHaveBeenCalledExactlyOnceWith(PLATFORM_ASSISTANT_PERMISSION_SQL.update,
    [accountId, false, true, 2]);
});

it('does not accept an assignment save receipt that differs from the explicit choice', async () => {
  const query = vi.fn().mockResolvedValue([row(2, true, true, false)]);
  const store = createSqlPlatformAssistantPermissionStore(query);
  await expect(store.save(accountId, 1, { ...enabled, submitAssignment: true })).rejects.toMatchObject({ status: 503 });
});

it('keeps original settings writable with an explicitly disabled new grant on the old schema', async () => {
  const query = vi.fn().mockRejectedValueOnce({ code: '42703' }).mockRejectedValueOnce({ code: '42703' })
    .mockResolvedValueOnce([row(2, false, true, null, null)]);
  const store = createSqlPlatformAssistantPermissionStore(query);
  expect(await store.save(accountId, 1, { ...v2Enabled, createPersonalEvent: false })).toMatchObject({ revision: 2,
    permissions: { createPersonalEvent: false, prepareFoodOrder: true, submitAssignment: false } });
  expect(query).toHaveBeenNthCalledWith(1, PLATFORM_ASSISTANT_PERMISSION_SQL.updateAssignmentRevokingTronClass,
    [accountId, false, true, false, 1]);
  expect(query).toHaveBeenNthCalledWith(2, PLATFORM_ASSISTANT_PERMISSION_SQL.updateAssignment, [accountId, false, true, false, 1]);
  expect(query).toHaveBeenNthCalledWith(3, PLATFORM_ASSISTANT_PERMISSION_SQL.update, [accountId, false, true, 1]);
});

it('closes the TronClass grant in the same statement when an older client closes assignment submission', async () => {
  const query = vi.fn().mockResolvedValue([row(5, true, true, false, false)]);
  const store = createSqlPlatformAssistantPermissionStore(query);
  expect((await store.save(accountId, 4, { ...v2Enabled, submitAssignment: false })).permissions)
    .toMatchObject({ submitAssignment: false, submitTronClassHomework: false });
  expect(query).toHaveBeenCalledExactlyOnceWith(PLATFORM_ASSISTANT_PERMISSION_SQL.updateAssignmentRevokingTronClass,
    [accountId, true, true, false, 4]);
  expect(PLATFORM_ASSISTANT_PERMISSION_SQL.updateAssignmentRevokingTronClass)
    .toContain('submit_tronclass_homework = (p.submit_tronclass_homework AND p.submit_assignment AND $4)');
});

it('never reads a TronClass grant without its assignment grant', async () => {
  const store = createSqlPlatformAssistantPermissionStore(async () => [row(6, true, true, false, true)]);
  expect((await store.read(accountId)).permissions).toMatchObject({ submitAssignment: false, submitTronClassHomework: false });
});

it.skip.each<[string, boolean, unknown]>([
  ['an enabled grant on the old schema', true, { code: '42703' }],
  ['an unknown network outcome', false, { code: 'ECONNRESET' }],
  ['a database outage', false, new Error('unavailable')],
])('does not fall back after %s', async (_label, submitAssignment, error) => {
  const query = vi.fn().mockRejectedValue(error);
  const store = createSqlPlatformAssistantPermissionStore(query);
  await expect(store.save(accountId, 1, { ...v2Enabled, submitAssignment })).rejects.toMatchObject({ status: 503 });
  // Only a proven missing TronClass column moves on to the pre-289 statement.
  expect(query).toHaveBeenCalledTimes((error as { code?: string }).code === '42703' ? 2 : 1);
});

it('saves the TronClass homework grant together with the assignment grant', async () => {
  const query = vi.fn().mockResolvedValue([row(2, true, true, true, true)]);
  const store = createSqlPlatformAssistantPermissionStore(query);
  expect((await store.save(accountId, 1, { ...enabled, submitAssignment: true, submitTronClassHomework: true })).permissions)
    .toMatchObject({ submitAssignment: true, submitTronClassHomework: true });
  expect(query).toHaveBeenCalledExactlyOnceWith(PLATFORM_ASSISTANT_PERMISSION_SQL.updateTronClass,
    [accountId, true, true, true, true, 1]);
});

it.skip('normalizes a projection without the TronClass column to a disabled grant', async () => {
  const legacy = row(4, true, true, true);
  delete (legacy as { submit_tronclass_homework?: unknown }).submit_tronclass_homework;
  const store = createSqlPlatformAssistantPermissionStore(async () => [legacy]);
  expect((await store.read(accountId)).permissions).toMatchObject({ submitAssignment: true, submitTronClassHomework: false });
});

it('does not accept a TronClass save receipt that differs from the explicit choice', async () => {
  const query = vi.fn().mockResolvedValue([row(2, true, true, true, false)]);
  const store = createSqlPlatformAssistantPermissionStore(query);
  await expect(store.save(accountId, 1, { ...enabled, submitAssignment: true, submitTronClassHomework: true }))
    .rejects.toMatchObject({ status: 503 });
});

it.skip('falls back on the pre-289 schema only when the TronClass grant is explicitly off', async () => {
  const off = vi.fn().mockRejectedValueOnce({ code: '42703' }).mockResolvedValueOnce([row(2, true, true, true, null)]);
  expect((await createSqlPlatformAssistantPermissionStore(off).save(accountId, 1,
    { ...enabled, submitAssignment: true })).permissions.submitTronClassHomework).toBe(false);
  expect(off).toHaveBeenCalledTimes(2);
  const on = vi.fn().mockRejectedValue({ code: '42703' });
  await expect(createSqlPlatformAssistantPermissionStore(on).save(accountId, 1,
    { ...enabled, submitAssignment: true, submitTronClassHomework: true }))
    .rejects.toMatchObject({ status: 503, code: 'ASSISTANT_TRONCLASS_PERMISSION_NOT_READY' });
  expect(on).toHaveBeenCalledTimes(1);
});

it('tells the client an enabled assignment grant is not available before migration 287', async () => {
  const query = vi.fn().mockRejectedValue({ code: '42703' });
  await expect(createSqlPlatformAssistantPermissionStore(query).save(accountId, 1, { ...v2Enabled, submitAssignment: true }))
    .rejects.toMatchObject({ status: 503, code: 'ASSISTANT_ASSIGNMENT_PERMISSION_NOT_READY' });
  const outage = vi.fn().mockRejectedValue({ code: 'ECONNRESET' });
  await expect(createSqlPlatformAssistantPermissionStore(outage).save(accountId, 1, { ...v2Enabled, submitAssignment: true }))
    .rejects.toMatchObject({ status: 503, code: 'ASSISTANT_PERMISSION_STORE_UNAVAILABLE' });
});

it.each([[false, false], [true, false], [false, true], [true, true]])(
  'requires saved submission consent after any migration combination (%s, %s)',
  async (assignment_available, tronclass_available) => {
    const store = createSqlPlatformAssistantPermissionStore(vi.fn().mockResolvedValue([
      { ...row(null, null, null), assignment_available, tronclass_available },
    ]));
    expect(await store.read(accountId)).toMatchObject({
      revision: 0,
      permissions: { createPersonalEvent: true, prepareFoodOrder: true, submitAssignment: false, submitTronClassHomework: false },
    });
  },
);
