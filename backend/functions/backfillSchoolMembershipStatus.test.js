'use strict';

const {
  classifyMembership,
  parseArgs,
  runMembershipStatusBackfill,
} = require('./backfillSchoolMembershipStatus');

const FieldPath = { documentId: () => '__name__' };
const FieldValue = { serverTimestamp: () => 'SERVER_TIME' };

function fakeDb(seed) {
  const docs = new Map(Object.entries(seed));
  const updates = [];
  const ref = (path) => ({
    path,
    id: path.split('/').pop(),
    collection: (name) => collection(`${path}/${name}`),
    async get() {
      return snap(path);
    },
  });
  const snap = (path) => ({
    id: path.split('/').pop(),
    ref: ref(path),
    exists: docs.has(path),
    data: () => docs.get(path),
  });
  const children = (base) =>
    [...docs.keys()]
      .filter((path) => path.startsWith(`${base}/`) && !path.slice(base.length + 1).includes('/'))
      .sort();
  function query(base, { after = null, size = Infinity } = {}) {
    return {
      orderBy: () => query(base, { after, size }),
      limit: (next) => query(base, { after, size: next }),
      startAfter: (doc) => query(base, { after: doc.ref.path, size }),
      async get() {
        const all = children(base).filter((path) => !after || path > after);
        return { docs: all.slice(0, size).map(snap) };
      },
    };
  }
  function collection(base) {
    return {
      doc: (id) => ref(`${base}/${id}`),
      ...query(base),
      async listDocuments() {
        const ids = new Set(
          [...docs.keys()]
            .filter((path) => path.startsWith(`${base}/`))
            .map((path) => path.slice(base.length + 1).split('/')[0]),
        );
        return [...ids].sort().map((id) => ref(`${base}/${id}`));
      },
    };
  }
  return {
    docs,
    updates,
    collection,
    async runTransaction(run) {
      return run({
        getAll: async (...refs) => refs.map((item) => snap(item.path)),
        update: (target, data) => {
          updates.push(target.path);
          docs.set(target.path, { ...docs.get(target.path), ...data });
        },
      });
    },
  };
}

const seed = () => ({
  'schools/pu/members/active': { role: 'student', status: 'active' },
  'schools/pu/members/inactive': { role: 'student', status: 'inactive' },
  'schools/pu/members/legacy': { role: 'admin' },
  'schools/pu/members/legacy-null': { role: 'student', status: null },
  'schools/pu/members/ghost': { role: 'student' },
  'schools/pu/members/closed': { role: 'editor' },
  'schools/pu/members/elsewhere': { role: 'student' },
  'schools/ntu/members/via-list': { role: 'student' },
  'users/active': { schoolId: 'pu' },
  'users/legacy': { primarySchoolId: 'pu' },
  'users/legacy-null': { schoolId: 'pu' },
  'users/closed': { schoolId: 'pu', accountDeletionInProgress: true },
  'users/elsewhere': { schoolId: 'ntu' },
  'users/via-list': { schoolId: 'pu', schoolIds: ['pu', 'ntu'] },
});

test('classifies only status-less memberships of live, bound profiles for activation', () => {
  const base = { schoolId: 'pu', profileExists: true, profile: { schoolId: 'pu' } };
  expect(classifyMembership({ ...base, membership: { status: 'active' } }).action).toBe('skip');
  expect(classifyMembership({ ...base, membership: { status: 'inactive' } }).action).toBe('skip');
  expect(classifyMembership({ ...base, membership: {} })).toEqual({
    action: 'activate',
    reason: 'bound-active-profile',
  });
  expect(classifyMembership({ ...base, membership: {}, profileExists: false, profile: null }))
    .toMatchObject({ action: 'review', reason: 'profile-missing' });
  expect(classifyMembership({ ...base, membership: {}, profile: { schoolId: 'pu', status: 'deleted' } }))
    .toMatchObject({ action: 'review', reason: 'account-closed' });
  expect(classifyMembership({ ...base, membership: {}, profile: { schoolId: 'ntu' } }))
    .toMatchObject({ action: 'review', reason: 'profile-not-bound-to-school' });
});

test('dry run is the default and writes nothing', async () => {
  expect(parseArgs([])).toEqual({ apply: false, schoolId: null, limit: 0 });
  const db = fakeDb(seed());
  const before = new Map(db.docs);
  const { summary, rows } = await runMembershipStatusBackfill({
    db,
    FieldValue,
    FieldPath,
    pageSize: 2,
    log: () => {},
  });
  expect(db.updates).toEqual([]);
  expect(db.docs).toEqual(before);
  expect(summary).toMatchObject({ scanned: 8, hasStatus: 2, activate: 3, activated: 0, review: 3 });
  expect(rows.filter((row) => row.action === 'activate').map((row) => row.path)).toEqual([
    'schools/ntu/members/via-list',
    'schools/pu/members/legacy',
    'schools/pu/members/legacy-null',
  ]);
  expect(Object.fromEntries(rows.filter((row) => row.action === 'review').map((row) => [row.uid, row.reason])))
    .toEqual({
      closed: 'account-closed',
      elsewhere: 'profile-not-bound-to-school',
      ghost: 'profile-missing',
    });
});

test('--apply activates only eligible memberships and rechecks inside the transaction', async () => {
  expect(parseArgs(['--apply', '--school', 'pu', '--limit', '5'])).toEqual({
    apply: true,
    schoolId: 'pu',
    limit: 5,
  });
  const db = fakeDb(seed());
  const original = db.runTransaction.bind(db);
  // 管理員在檢視之後、寫入之前停用了 legacy-null 的帳號：交易內重讀後不可寫入。
  let calls = 0;
  db.runTransaction = async (run) => {
    calls += 1;
    if (calls === 2) db.docs.set('users/legacy-null', { schoolId: 'pu', status: 'disabled' });
    return original(run);
  };
  const { summary } = await runMembershipStatusBackfill({
    db,
    FieldValue,
    FieldPath,
    apply: true,
    schoolId: 'pu',
    log: () => {},
  });
  expect(db.updates).toEqual(['schools/pu/members/legacy']);
  expect(db.docs.get('schools/pu/members/legacy')).toEqual({
    role: 'admin',
    status: 'active',
    statusBackfilledAt: 'SERVER_TIME',
    statusBackfillSource: 'backfillSchoolMembershipStatus',
  });
  expect(db.docs.get('schools/pu/members/legacy-null').status).toBeNull();
  expect(db.docs.get('schools/pu/members/ghost')).toEqual({ role: 'student' });
  expect(db.docs.get('schools/ntu/members/via-list')).toEqual({ role: 'student' });
  expect(summary).toMatchObject({ activate: 2, activated: 1, changed: 1, review: 3 });
});
