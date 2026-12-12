const { createHash } = require('node:crypto');
const { assertTronClassSchoolSession } = require('./tronClassSchoolSession');
const { createAccountGuardedOnCall } = require('./accountLifecycle');
const { verifyRequestFirebaseUser } = require('./sessionSecurity');

const owner = 'platform:pa_12345678-1234-1234-1234-123456789abc';
const hash = createHash('sha256').update(owner).digest('hex');
const revision = 'a'.repeat(32);
const now = Date.parse('2026-12-08T01:00:00Z');
const identity = {
  uid: 'pu-123456789', schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2', tronClassOwnerKey: owner,
  tronClassGrantId: hash, bindingRevision: revision, schoolId: 'pu', role: 'student',
  campusCardStudentId: '123456789', schoolIdentityExpiresAt: String(now + 60_000),
  firebase: { sign_in_provider: 'custom' },
};

function setup() {
  const data = new Map([
    [`_tronClassSchoolGrants/${hash}`, { authorityVersion: '2', uid: identity.uid, ownerKey: owner, schoolId: 'pu', sourceUserId: 51,
      role: 'student', studentId: '123456789', bindingRevision: revision, verifiedAt: new Date(now),
      expiresAt: new Date(now + 60_000), state: 'active' }],
    [`_tronClassBindings/${hash}`, { ownerKey: owner, schoolId: 'pu', userId: 51, revision, state: 'connected', expiresAt: now - 1 }],
    [`users/${identity.uid}`, { status: 'active' }],
  ]);
  const doc = (path) => ({ get: async () => ({ exists: data.has(path), data: () => data.get(path) }) });
  const db = { doc: jest.fn(doc), collection: (collection) => ({ doc: (id) => doc(`${collection}/${id}`) }) };
  return { data, db };
}

beforeEach(() => jest.useFakeTimers().setSystemTime(now));
afterEach(() => jest.useRealTimers());

test('Firebase callable wrapper admits a verified bridge without treating cookie expiry as identity expiry', async () => {
  const { db } = setup();
  const handler = jest.fn(async () => 'ok');
  const call = createAccountGuardedOnCall({ onCall: (_options, work) => work, getDb: () => db })({}, handler);
  await expect(call({ auth: { uid: identity.uid, token: identity } })).resolves.toBe('ok');
  expect(handler).toHaveBeenCalledTimes(1);
});

test('cookie retention does not revoke a school grant, but a revoked grant remains denied after retention', async () => {
  const { data, db } = setup();
  data.delete(`_tronClassBindings/${hash}`);
  await expect(assertTronClassSchoolSession(db, identity)).resolves.toBeUndefined();
  data.set(`_tronClassSchoolGrants/${hash}`, { ...data.get(`_tronClassSchoolGrants/${hash}`), state: 'revoked' });
  await expect(assertTronClassSchoolSession(db, identity)).rejects.toMatchObject({ code: 'unauthenticated' });
});

test.each(['disconnected', 'closed'])('callables reject a %s source before business code even on a closing-account route', async (state) => {
  const { data, db } = setup();
  data.set(`_tronClassBindings/${hash}`, { state, revision: 'b'.repeat(32) });
  const handler = jest.fn();
  const call = createAccountGuardedOnCall({ onCall: (_options, work) => work, getDb: () => db })({ allowClosingAccount: true }, handler);
  await expect(call({ auth: { uid: identity.uid, token: identity } })).rejects.toMatchObject({ code: 'unauthenticated' });
  expect(handler).not.toHaveBeenCalled();
});

test.each(['revoked', 'removed'])('only the confirmed owner of an already closing account can retry after its grant was %s', async (state) => {
  const { data, db } = setup();
  data.set(`users/${identity.uid}`, { accountDeletionInProgress: true });
  if (state === 'revoked') data.set(`_tronClassSchoolGrants/${hash}`, { ...data.get(`_tronClassSchoolGrants/${hash}`), state });
  else data.delete(`_tronClassSchoolGrants/${hash}`);
  const handler = jest.fn(async () => 'cleanup continued');
  const call = createAccountGuardedOnCall({ onCall: (_options, work) => work, getDb: () => db })({ allowClosingAccount: true }, handler);
  const request = { auth: { uid: identity.uid, token: identity },
    data: { expectedUserId: identity.uid, confirmation: 'DELETE_MY_ACCOUNT' } };
  await expect(call(request)).resolves.toBe('cleanup continued');
  expect(handler).toHaveBeenCalledWith(request);
});

test.each([
  { profile: { status: 'active' }, data: { accountDeletionInProgress: true } },
  { profile: { status: 'deleted' }, data: {} },
  { profile: undefined, data: {} },
  { profile: { accountDeletionInProgress: true }, data: { expectedUserId: 'another-user' } },
  { profile: { accountDeletionInProgress: true }, data: { confirmation: 'not-confirmed' } },
])('a closing-account option cannot bypass revoked grants without server-owned deletion state and the same target (%j)', async (scenario) => {
  const { data, db } = setup();
  data.delete(`_tronClassSchoolGrants/${hash}`);
  if (scenario.profile) data.set(`users/${identity.uid}`, scenario.profile);
  else data.delete(`users/${identity.uid}`);
  const handler = jest.fn();
  const call = createAccountGuardedOnCall({ onCall: (_options, work) => work, getDb: () => db })({ allowClosingAccount: true }, handler);
  await expect(call({ auth: { uid: identity.uid, token: identity }, data: {
    expectedUserId: identity.uid, confirmation: 'DELETE_MY_ACCOUNT', ...scenario.data,
  } })).rejects.toMatchObject({ code: 'unauthenticated', details: { reason: 'school-session' } });
  expect(handler).not.toHaveBeenCalled();
});

test('ordinary sensitive calls remain blocked for a closing owner after grant revocation', async () => {
  const { data, db } = setup();
  data.set(`users/${identity.uid}`, { accountDeletionInProgress: true });
  data.delete(`_tronClassSchoolGrants/${hash}`);
  const handler = jest.fn();
  const call = createAccountGuardedOnCall({ onCall: (_options, work) => work, getDb: () => db })({}, handler);
  await expect(call({ auth: { uid: identity.uid, token: identity },
    data: { expectedUserId: identity.uid, confirmation: 'DELETE_MY_ACCOUNT' },
  })).rejects.toMatchObject({ code: 'unauthenticated', details: { reason: 'school-session' } });
  expect(handler).not.toHaveBeenCalled();
});

test('HTTP identity helper applies the same grant guard with its supplied database', async () => {
  const { data, db } = setup();
  const verify = jest.fn(async () => identity);
  const request = { headers: { authorization: 'Bearer fixture' } };
  await expect(verifyRequestFirebaseUser(request, verify, db)).resolves.toEqual(identity);
  data.delete(`_tronClassSchoolGrants/${hash}`);
  await expect(verifyRequestFirebaseUser(request, verify, db)).rejects.toMatchObject({ statusCode: 401 });
});

test.each([{ schoolIdentitySource: 'unknown' }, { schoolIdentityAuthorityVersion: '2' }, { tronClassOwnerKey: owner }, { schoolIdentityExpiresAt: 'invalid' }])(
  'malformed derived metadata does not fall back to legacy access %#', async (partial) => {
    const { db } = setup();
    await expect(assertTronClassSchoolSession(db, { uid: identity.uid, ...partial })).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(db.doc).not.toHaveBeenCalled();
  },
);

test.each([undefined, null, '1', 2])('callable admission rejects a legacy authority token even when its grant was renewed: %s', async version => {
  const { db } = setup();
  await expect(assertTronClassSchoolSession(db, { ...identity, schoolIdentityAuthorityVersion: version }))
    .rejects.toMatchObject({ code: 'unauthenticated', details: { reason: 'school-session' } });
  expect(db.doc).not.toHaveBeenCalled();
});

test.each([undefined, null, '1', 2])('callable admission requires a current-version authoritative grant: %s', async version => {
  const { data, db } = setup();
  data.set(`_tronClassSchoolGrants/${hash}`, { ...data.get(`_tronClassSchoolGrants/${hash}`), authorityVersion: version });
  await expect(assertTronClassSchoolSession(db, identity))
    .rejects.toMatchObject({ code: 'unauthenticated', details: { reason: 'school-session' } });
});

test('legacy independent school sessions do not read or depend on any bridge grant', async () => {
  const { db } = setup();
  await expect(assertTronClassSchoolSession(db, { uid: identity.uid, schoolId: 'pu', role: 'student' })).resolves.toBeUndefined();
  expect(db.doc).not.toHaveBeenCalled();
});
