'use strict';

const {
  COURSE_VERIFICATION_REASONS: REASONS,
  createCourseVerificationHandlers,
} = require('./courseVerification');

const SERVER_TIME = { serverTimestamp: true };
const FieldValue = { serverTimestamp: () => SERVER_TIME };

function memoryStore(seed) {
  const docs = new Map(Object.entries(seed));
  let autoId = 0;
  const ref = (path) => ({
    path,
    id: path.split('/').pop(),
    collection: (name) => collection(`${path}/${name}`),
    get: async () => snap(path),
  });
  const snap = (path) => ({
    id: path.split('/').pop(),
    ref: ref(path),
    exists: docs.has(path),
    data: () => (docs.has(path) ? structuredClone(docs.get(path)) : undefined),
  });
  function collection(path, filters = [], maximum = Infinity) {
    const run = () => {
      const rows = [...docs.keys()]
        .filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
        .filter((key) => filters.every(([field, value]) => docs.get(key)[field] === value))
        .slice(0, maximum)
        .map(snap);
      return { docs: rows, size: rows.length, empty: rows.length === 0 };
    };
    return {
      path,
      isQuery: true,
      doc: (id) => ref(`${path}/${id ?? `auto-${(autoId += 1)}`}`),
      where: (field, op, value) => {
        if (op !== '==') throw new Error(`unsupported operator ${op}`);
        return collection(path, [...filters, [field, value]], maximum);
      },
      limit: (count) => collection(path, filters, count),
      get: async () => run(),
      run,
    };
  }
  const writes = [];
  const db = {
    collection,
    async runTransaction(callback) {
      const pending = [];
      const tx = {
        get: async (target) => (target.isQuery ? target.run() : snap(target.path)),
        getAll: async (...refs) => refs.map((item) => snap(item.path)),
        update: (target, data) => pending.push(['update', target.path, data]),
        create: (target, data) => pending.push(['create', target.path, data]),
        set: (target, data) => pending.push(['set', target.path, data]),
      };
      const result = await callback(tx);
      for (const [type, path, data] of pending) {
        if (type === 'update' && !docs.has(path)) throw new Error('missing document');
        if (type === 'create' && docs.has(path)) throw new Error('already exists');
        docs.set(path, type === 'update' ? { ...docs.get(path), ...data } : data);
        writes.push({ type, path });
      }
      return result;
    },
  };
  return { db, docs, writes };
}

const COURSE = 'groups/course-1';
function seed(overrides = {}) {
  return {
    'schools/pu/members/admin': { role: 'admin', status: 'active' },
    'schools/pu/members/admin-2': { role: 'admin', status: 'active' },
    'schools/pu/members/teacher': { role: 'member', status: 'active' },
    'schools/pu/members/editor': { role: 'editor', status: 'active' },
    'schools/pu/members/student': { role: 'member', status: 'active' },
    'schools/pu/members/legacy-admin': { role: 'admin' },
    'schools/pu/members/disabled-admin': { role: 'admin', status: 'inactive' },
    'schools/ntu/members/other-admin': { role: 'admin', status: 'active' },
    'users/admin': { status: 'active' },
    'users/teacher': { status: 'active' },
    [COURSE]: {
      schoolId: 'pu',
      type: 'course',
      name: '資料庫系統',
      joinCode: 'SECRET01',
      createdBy: 'teacher',
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      memberCount: 1,
      verification: { status: 'unverified' },
    },
    [`${COURSE}/members/teacher`]: { role: 'owner', status: 'active' },
    'groups/course-ntu': { schoolId: 'ntu', type: 'course', name: '他校課程', createdBy: 'x' },
    'groups/club-1': { schoolId: 'pu', type: 'club', name: '吉他社', createdBy: 'teacher' },
    ...overrides,
  };
}

function setup(overrides) {
  const store = memoryStore(seed(overrides));
  const handlers = createCourseVerificationHandlers({ db: store.db, FieldValue });
  const decide = (uid, data) =>
    handlers.decideCourseVerification({
      auth: uid ? { uid } : undefined,
      data: { schoolId: 'pu', groupId: 'course-1', decision: 'approve', expectedStatus: 'unverified', ...data },
    });
  const list = (uid, data = {}) =>
    handlers.listCourseVerifications({ auth: uid ? { uid } : undefined, data: { schoolId: 'pu', ...data } });
  return { ...store, decide, list };
}

describe('authorization', () => {
  test.each([
    ['a signed-out caller', undefined, 'unauthenticated'],
    ['an ordinary member', 'student', 'permission-denied'],
    ['an editor', 'editor', 'permission-denied'],
    ['an admin of another school', 'other-admin', 'permission-denied'],
    ['a disabled admin membership', 'disabled-admin', 'permission-denied'],
    ['an admin membership without status', 'legacy-admin', 'permission-denied'],
  ])('%s can neither list nor decide', async (_label, uid, code) => {
    const { decide, list, docs, writes } = setup();
    const before = structuredClone(docs.get(COURSE));
    await expect(list(uid)).rejects.toMatchObject({ code });
    await expect(decide(uid)).rejects.toMatchObject({ code });
    await expect(decide(uid, { decision: 'reject' })).rejects.toMatchObject({ code });
    if (code === 'permission-denied') {
      await expect(decide(uid)).rejects.toMatchObject({ details: { reason: REASONS.notSchoolAdmin } });
    }
    expect(docs.get(COURSE)).toEqual(before);
    expect(writes).toEqual([]);
  });

  test('an admin whose account is being deleted is refused', async () => {
    const { decide, writes } = setup({ 'users/admin': { accountDeletionInProgress: true } });
    await expect(decide('admin')).rejects.toMatchObject({
      code: 'failed-precondition',
      details: { reason: 'account-deletion' },
    });
    expect(writes).toEqual([]);
  });

  test('an admin cannot decide a course of another school, which looks like a missing course', async () => {
    const { decide } = setup();
    await expect(decide('admin', { groupId: 'course-ntu' })).rejects.toMatchObject({
      code: 'not-found',
      details: { reason: REASONS.courseNotFound },
    });
    await expect(decide('admin', { groupId: 'club-1' })).rejects.toMatchObject({
      code: 'not-found',
      details: { reason: REASONS.courseNotFound },
    });
    await expect(decide('admin', { groupId: 'missing' })).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('listCourseVerifications', () => {
  test('lists only this school courses with their status and without join codes', async () => {
    const { list } = setup({
      'groups/course-2': {
        schoolId: 'pu',
        type: 'course',
        name: '作業系統',
        createdBy: 'teacher',
        createdAt: new Date('2026-11-05T00:00:00.000Z'),
        verification: { status: 'rejected', decidedBy: 'admin-2', rejectionReason: '不是本校課程' },
      },
    });
    const result = await list('admin');
    expect(result.truncated).toBe(false);
    expect(result.courses.map((course) => course.id)).toEqual(['course-2', 'course-1']);
    expect(result.courses[1]).toEqual({
      id: 'course-1',
      name: '資料庫系統',
      description: null,
      createdBy: 'teacher',
      createdAt: '2026-11-01T00:00:00.000Z',
      memberCount: 1,
      verification: { status: 'unverified', decidedBy: null, decidedAt: null, note: null, rejectionReason: null },
    });
    expect(result.courses[0].verification).toMatchObject({
      status: 'rejected',
      decidedBy: 'admin-2',
      rejectionReason: '不是本校課程',
    });
    expect(JSON.stringify(result)).not.toContain('SECRET01');
  });
});

describe('decideCourseVerification', () => {
  test('approval records the decision with server time and an audit entry', async () => {
    const { decide, docs } = setup();
    await expect(decide('admin', { note: '已核對課表' })).resolves.toEqual({
      success: true,
      groupId: 'course-1',
      status: 'verified_teacher',
      alreadyDecided: false,
    });
    expect(docs.get(COURSE).verification).toEqual({
      status: 'verified_teacher',
      decidedBy: 'admin',
      decidedAt: SERVER_TIME,
      previousStatus: 'unverified',
      note: '已核對課表',
    });
    const audit = [...docs.entries()].filter(([path]) => path.startsWith('schools/pu/adminLogs/'));
    expect(audit).toHaveLength(1);
    expect(audit[0][1]).toMatchObject({ action: 'verify_course', actorUid: 'admin', createdAt: SERVER_TIME });
  });

  test('rejection records the reason and decider', async () => {
    const { decide, docs } = setup();
    await decide('admin', { decision: 'reject', reason: '查無此課' });
    expect(docs.get(COURSE).verification).toEqual({
      status: 'rejected',
      decidedBy: 'admin',
      decidedAt: SERVER_TIME,
      previousStatus: 'unverified',
      rejectionReason: '查無此課',
    });
  });

  test('a repeated decision is idempotent and keeps the original decider and time', async () => {
    const { decide, docs, writes } = setup();
    await decide('admin');
    const first = structuredClone(docs.get(COURSE));
    const writeCount = writes.length;
    await expect(decide('admin-2')).resolves.toMatchObject({
      success: true,
      status: 'verified_teacher',
      alreadyDecided: true,
      decidedBy: 'admin',
    });
    // 舊畫面仍以為是待審核也一樣：結果相同，不再寫入。
    await expect(decide('admin', { expectedStatus: 'unverified' })).resolves.toMatchObject({
      alreadyDecided: true,
    });
    expect(docs.get(COURSE)).toEqual(first);
    expect(writes).toHaveLength(writeCount);
  });

  test('a decision from a stale screen is refused when another admin already decided differently', async () => {
    const { decide, docs } = setup({
      [COURSE]: { ...seed()[COURSE], verification: { status: 'rejected', decidedBy: 'admin-2' } },
    });
    await expect(decide('admin', { expectedStatus: 'unverified' })).rejects.toMatchObject({
      code: 'aborted',
      details: { reason: REASONS.stateChanged, currentStatus: 'rejected' },
    });
    expect(docs.get(COURSE).verification).toEqual({ status: 'rejected', decidedBy: 'admin-2' });
    // 看到「已退回」後重新認證是允許的。
    await expect(decide('admin', { expectedStatus: 'rejected' })).resolves.toMatchObject({
      status: 'verified_teacher',
    });
  });

  test('a verified course cannot be rejected here', async () => {
    const { decide } = setup({
      [COURSE]: { ...seed()[COURSE], verification: { status: 'verified_org' } },
    });
    await expect(
      decide('admin', { decision: 'reject', expectedStatus: 'verified_org' }),
    ).rejects.toMatchObject({
      code: 'failed-precondition',
      details: { reason: REASONS.alreadyVerified },
    });
  });

  test('an admin cannot verify a course they created', async () => {
    const { decide, writes } = setup({
      [COURSE]: { ...seed()[COURSE], createdBy: 'admin' },
      [`${COURSE}/members/admin`]: { role: 'owner', status: 'active' },
    });
    await expect(decide('admin')).rejects.toMatchObject({
      code: 'permission-denied',
      details: { reason: REASONS.selfReviewForbidden },
    });
    await expect(decide('admin', { decision: 'reject' })).rejects.toMatchObject({
      details: { reason: REASONS.selfReviewForbidden },
    });
    expect(writes).toEqual([]);
  });

  test('approval is refused once other members have joined, but rejection is still possible', async () => {
    const { decide, docs } = setup({
      [`${COURSE}/members/student`]: { role: 'member', status: 'active' },
    });
    await expect(decide('admin')).rejects.toMatchObject({
      code: 'failed-precondition',
      details: { reason: REASONS.membersJoined },
    });
    expect(docs.get(COURSE).verification).toEqual({ status: 'unverified' });
    await expect(decide('admin', { decision: 'reject' })).resolves.toMatchObject({ status: 'rejected' });
  });

  test('members who already left do not block approval', async () => {
    const { decide } = setup({
      [`${COURSE}/members/student`]: { role: 'member', status: 'left' },
    });
    await expect(decide('admin')).resolves.toMatchObject({ status: 'verified_teacher' });
  });

  test.each([
    ['ownership moved away', { [`${COURSE}/members/teacher`]: { role: 'member', status: 'active' } }, REASONS.ownerChanged],
    ['the creator left', { [`${COURSE}/members/teacher`]: { role: 'owner', status: 'left' } }, REASONS.ownerChanged],
    ['the creator lost school membership', { 'schools/pu/members/teacher': { role: 'member', status: 'inactive' } }, REASONS.ownerInactive],
    ['the creator membership has no status', { 'schools/pu/members/teacher': { role: 'member' } }, REASONS.ownerInactive],
    ['the creator account is deleted', { 'users/teacher': { status: 'deleted' } }, REASONS.ownerInactive],
  ])('approval is refused when %s', async (_label, overrides, reason) => {
    const { decide, writes } = setup(overrides);
    await expect(decide('admin')).rejects.toMatchObject({ code: 'failed-precondition', details: { reason } });
    expect(writes).toEqual([]);
  });

  test.each([
    [{ decision: 'revoke' }],
    [{ expectedStatus: 'pending' }],
    [{ groupId: 'a/b' }],
    [{ note: 'x'.repeat(501) }],
  ])('malformed input %j is refused before any read', async (data) => {
    const { decide, writes } = setup();
    await expect(decide('admin', data)).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(writes).toEqual([]);
  });
});

describe('registration', () => {
  test('index.js exports both callables through the account-guarded onCall', () => {
    const fs = require('fs');
    const path = require('path');
    const source = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
    expect(source).toMatch(/exports\.listCourseVerifications\s*=\s*onCall\(\s*\{ region: REGION \},\s*courseVerificationHandlers\.listCourseVerifications/);
    expect(source).toMatch(/exports\.decideCourseVerification\s*=\s*onCall\(\s*\{ region: REGION \},\s*courseVerificationHandlers\.decideCourseVerification/);
  });
});
