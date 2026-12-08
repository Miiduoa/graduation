'use strict';

const {
  FANOUT_BATCH_SIZE,
  DEFAULT_LEASE_TTL_MS,
  hashEventKey,
  claimNotificationEvent,
  completeNotificationClaim,
  releaseNotificationClaim,
  createAssignmentPublishedNotifyHandler,
  createSubmissionNotifyHandler,
  createSchoolAnnouncementNotifyHandler,
} = require('./coherenceNotify');

function memoryDb(seed = {}) {
  const docs = new Map(Object.entries(seed));
  let txChain = Promise.resolve();
  const api = {
    docs,
    async getAll(...refsAndOptions) {
      const refs = refsAndOptions.slice(0, -1);
      return Promise.all(refs.map((ref) => ref.get()));
    },
    collection(name) {
      return {
        doc(id) {
          const path = `${name}/${id}`;
          return makeRef(api, path);
        },
      };
    },
    async runTransaction(callback) {
      // 序列化交易，模擬 Firestore 對同一文件的互斥，供併發測試使用
      const run = txChain.then(async () => {
        const base = new Map(docs);
        const writes = [];
        const tx = {
          get: async (ref) => {
            const path = ref.path;
            if (!base.has(path)) return { exists: false, data: () => undefined, id: ref.id };
            return { exists: true, data: () => ({ ...base.get(path) }), id: ref.id };
          },
          create: (ref, data) => writes.push({ type: 'create', path: ref.path, data }),
          set: (ref, data, opts = {}) =>
            writes.push({ type: 'set', path: ref.path, data, merge: !!opts.merge }),
          update: (ref, data) => writes.push({ type: 'update', path: ref.path, data }),
          delete: (ref) => writes.push({ type: 'delete', path: ref.path }),
        };
        const result = await callback(tx);
        for (const write of writes) {
          if (write.type === 'create') {
            if (docs.has(write.path)) {
              const error = new Error('ALREADY_EXISTS');
              error.code = 6;
              throw error;
            }
            docs.set(write.path, { ...write.data });
          } else if (write.type === 'set') {
            const prev = write.merge ? docs.get(write.path) || {} : {};
            docs.set(write.path, { ...prev, ...write.data });
          } else if (write.type === 'update') {
            if (!docs.has(write.path)) throw new Error('missing document');
            docs.set(write.path, { ...docs.get(write.path), ...write.data });
          } else if (write.type === 'delete') {
            docs.delete(write.path);
          }
        }
        return result;
      });
      txChain = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
  };
  return api;
}

function makeRef(db, path) {
  return {
    path,
    id: path.split('/').pop(),
    collection(sub) {
      return {
        doc(id) {
          return makeRef(db, `${path}/${sub}/${id}`);
        },
        where(field, op, value) {
          return {
            async get() {
              const memberPrefix = `${path}/members/`;
              const memberRows = [...db.docs.entries()]
                .filter(([key, data]) => {
                  if (
                    !key.startsWith(memberPrefix) ||
                    key.slice(memberPrefix.length).includes('/')
                  ) {
                    return false;
                  }
                  if (field && op === '==') {
                    return data?.[field] === value;
                  }
                  return true;
                })
                .map(([key, data]) => ({
                  id: key.slice(memberPrefix.length),
                  data: () => data,
                }));
              return { docs: memberRows };
            },
          };
        },
        async get() {
          const prefix = `${path}/`;
          const rows = [...db.docs.entries()]
            .filter(([key]) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'))
            .map(([key, data]) => ({ id: key.slice(prefix.length), data: () => data }));
          return { docs: rows };
        },
      };
    },
    async get() {
      if (!db.docs.has(path)) return { exists: false, data: () => undefined, id: this.id };
      return { exists: true, data: () => db.docs.get(path), id: this.id };
    },
    async create(data) {
      if (db.docs.has(path)) {
        const error = new Error('ALREADY_EXISTS');
        error.code = 6;
        throw error;
      }
      db.docs.set(path, { ...data });
    },
    async set(data, opts = {}) {
      const prev = opts.merge ? db.docs.get(path) || {} : db.docs.get(path) || {};
      // merge:true 與預設皆合併既有欄位，與既有測試／inbox merge 行為一致
      db.docs.set(path, { ...prev, ...data });
    },
    async update(data) {
      if (!db.docs.has(path)) throw new Error('missing document');
      db.docs.set(path, { ...db.docs.get(path), ...data });
    },
    async delete() {
      db.docs.delete(path);
    },
  };
}

describe('claimNotificationEvent', () => {
  test('first claim wins; active lease is duplicate; stores original eventKey under sha256 id', async () => {
    const db = memoryDb();
    const t0 = 1_700_000_000_000;
    expect(
      await claimNotificationEvent(db, 'evt_1', { kind: 't' }, { nowMs: t0, leaseTtlMs: 60_000 }),
    ).toBe(true);
    expect(
      await claimNotificationEvent(db, 'evt_1', { kind: 't' }, { nowMs: t0 + 1000, leaseTtlMs: 60_000 }),
    ).toBe(false);
    const docId = hashEventKey('evt_1');
    expect(db.docs.has(`notificationClaims/${docId}`)).toBe(true);
    expect(db.docs.get(`notificationClaims/${docId}`).eventKey).toBe('evt_1');
    expect(db.docs.get(`notificationClaims/${docId}`).status).toBe('processing');
  });

  test('long eventKey is claimed via sha256 instead of silent duplicate', async () => {
    const db = memoryDb();
    const longKey = `assignment_submission__${'g'.repeat(40)}__${'a'.repeat(40)}__${'u'.repeat(28)}`;
    expect(longKey.length).toBeGreaterThan(128);
    expect(await claimNotificationEvent(db, longKey, { kind: 'assignment_submission' })).toBe(
      true,
    );
    expect(await claimNotificationEvent(db, longKey, { kind: 'assignment_submission' })).toBe(
      false,
    );
    const docId = hashEventKey(longKey);
    expect(docId).toHaveLength(64);
    expect(db.docs.get(`notificationClaims/${docId}`).eventKey).toBe(longKey);
  });

  test('release allows reclaim after failure; completed blocks reclaim', async () => {
    const db = memoryDb();
    expect(await claimNotificationEvent(db, 'evt_rel', {})).toBe(true);
    await releaseNotificationClaim(db, 'evt_rel');
    expect(await claimNotificationEvent(db, 'evt_rel', {})).toBe(true);
    await completeNotificationClaim(db, 'evt_rel');
    expect(await claimNotificationEvent(db, 'evt_rel', {})).toBe(false);
    await releaseNotificationClaim(db, 'evt_rel');
    expect(db.docs.get(`notificationClaims/${hashEventKey('evt_rel')}`).status).toBe('completed');
  });

  test('expired lease can be taken over; legacy claim without status is treated completed', async () => {
    const db = memoryDb();
    const t0 = 1_700_000_000_000;
    const leaseTtlMs = 10_000;
    expect(
      await claimNotificationEvent(db, 'evt_lease', {}, { nowMs: t0, leaseTtlMs }),
    ).toBe(true);
    expect(
      await claimNotificationEvent(db, 'evt_lease', {}, { nowMs: t0 + leaseTtlMs - 1, leaseTtlMs }),
    ).toBe(false);
    expect(
      await claimNotificationEvent(db, 'evt_lease', {}, { nowMs: t0 + leaseTtlMs + 1, leaseTtlMs }),
    ).toBe(true);

    const legacyKey = 'evt_legacy';
    db.docs.set(`notificationClaims/${hashEventKey(legacyKey)}`, {
      eventKey: legacyKey,
      claimedAt: { sentinel: true },
    });
    expect(await claimNotificationEvent(db, legacyKey, {}, { nowMs: t0, leaseTtlMs })).toBe(false);
  });
});

describe('assignment published notify', () => {
  test('notifies active students once with assignment deep-link data', async () => {
    const db = memoryDb({
      'groups/c1/members/stu1': { status: 'active', role: 'student' },
      'groups/c1/members/stu2': { status: 'active', role: 'member' },
      'groups/c1/members/teach': { status: 'active', role: 'instructor' },
    });
    const pushes = [];
    const handler = createAssignmentPublishedNotifyHandler({
      db,
      sendPushToUser: async (uid, note, data, category) => {
        pushes.push({ uid, note, data, category });
      },
    });
    const event = {
      params: { groupId: 'c1', assignmentId: 'a1' },
      data: {
        data: () => ({
          title: '作業一',
          type: 'assignment',
          published: true,
          status: 'published',
          createdBy: 'teach',
          schoolId: 'pu',
        }),
      },
    };
    expect(await handler(event)).toMatchObject({ status: 'sent', recipients: 2 });
    expect(await handler(event)).toMatchObject({ status: 'duplicate' });
    expect(pushes).toHaveLength(2);
    expect(pushes.map((row) => row.uid).sort()).toEqual(['stu1', 'stu2']);
    expect(pushes[0].data).toMatchObject({
      type: 'assignment',
      groupId: 'c1',
      assignmentId: 'a1',
      schoolId: 'pu',
    });
    const inboxId = hashEventKey('assignment_published__c1__a1');
    expect(db.docs.has(`users/stu1/notifications/${inboxId}`)).toBe(true);
    const claimStu1 = db.docs.get(
      `notificationClaims/${hashEventKey('assignment_published__c1__a1__uid__stu1')}`,
    );
    expect(claimStu1.status).toBe('completed');
  });

  test('partial push failure releases unfinished claims; retry only fills gaps', async () => {
    const db = memoryDb({
      'groups/c1/members/stu1': { status: 'active', role: 'student' },
      'groups/c1/members/stu2': { status: 'active', role: 'student' },
      'groups/c1/members/stu3': { status: 'active', role: 'student' },
    });
    let attempt = 0;
    const pushes = [];
    const handler = createAssignmentPublishedNotifyHandler({
      db,
      sendPushToUser: async (uid, note, data) => {
        if (attempt === 0 && uid === 'stu2') {
          throw new Error('push unavailable');
        }
        pushes.push({ uid, note, data });
      },
    });
    const event = {
      params: { groupId: 'c1', assignmentId: 'a2' },
      data: {
        data: () => ({
          title: '作業二',
          type: 'assignment',
          published: true,
          createdBy: 'teach',
          schoolId: 'pu',
        }),
      },
    };

    await expect(handler(event)).rejects.toThrow(/push unavailable/);
    const readPath = `users/stu2/notifications/${hashEventKey('assignment_published__c1__a2')}`;
    const original = { ...db.docs.get(readPath), read: true, createdAt: new Date('2026-11-24') };
    db.docs.set(readPath, original);
    attempt = 1;
    // stu1 已送達應保留 completed；stu2／stu3 應可補送
    expect(await handler(event)).toMatchObject({ status: 'sent', recipients: 2 });
    expect(db.docs.get(readPath)).toEqual(original);
    expect(pushes.map((row) => row.uid).sort()).toEqual(['stu1', 'stu2', 'stu3']);
    expect(await handler(event)).toMatchObject({ status: 'duplicate' });
  });

  test('process kill mid-fanout without release: retry after lease expiry fills gaps only', async () => {
    const db = memoryDb({
      'groups/c1/members/stu1': { status: 'active', role: 'student' },
      'groups/c1/members/stu2': { status: 'active', role: 'student' },
      'groups/c1/members/stu3': { status: 'active', role: 'student' },
    });
    let clock = 1_700_000_000_000;
    const leaseTtlMs = 30_000;
    const pushes = [];
    let simulateKill = true;
    const event = {
      params: { groupId: 'c1', assignmentId: 'a-kill' },
      data: {
        data: () => ({
          title: '中斷測試',
          type: 'assignment',
          published: true,
          createdBy: 'teach',
          schoolId: 'pu',
        }),
      },
    };
    const makeHandler = (releaseClaim) =>
      createAssignmentPublishedNotifyHandler({
        db,
        now: () => clock,
        leaseTtlMs,
        releaseClaim,
        sendPushToUser: async (uid, note, data) => {
          pushes.push({ uid, note, data });
          // stu1 已成功返回後才輪到 stu2；在此拋錯模擬進程被殺
          if (simulateKill && uid === 'stu2') {
            throw new Error('PROCESS_KILLED');
          }
        },
      });

    // release 為 no-op：模擬逾時／被殺來不及跑 release
    // stu2 在 throw 前記錄一次（未 complete）；真正送達成功的只有 stu1
    await expect(makeHandler(async () => undefined)(event)).rejects.toThrow(/PROCESS_KILLED/);
    expect(pushes.map((row) => row.uid)).toEqual(['stu1', 'stu2']);
    expect(
      db.docs.get(
        `notificationClaims/${hashEventKey('assignment_published__c1__a-kill__uid__stu1')}`,
      ).status,
    ).toBe('completed');
    expect(
      db.docs.get(
        `notificationClaims/${hashEventKey('assignment_published__c1__a-kill__uid__stu2')}`,
      ).status,
    ).toBe('processing');
    expect(
      db.docs.get(
        `notificationClaims/${hashEventKey('assignment_published__c1__a-kill__uid__stu3')}`,
      ).status,
    ).toBe('processing');

    simulateKill = false;
    const retryHandler = makeHandler(releaseNotificationClaim);
    // lease 未過期：略過 processing，不重送 completed
    expect(await retryHandler(event)).toMatchObject({ status: 'duplicate', recipients: 0 });
    expect(pushes.map((row) => row.uid)).toEqual(['stu1', 'stu2']);

    // lease 過期後接手補送 stu2／stu3，不重發 stu1
    clock += leaseTtlMs + 1;
    expect(await retryHandler(event)).toMatchObject({ status: 'sent', recipients: 2 });
    expect(pushes.map((row) => row.uid).sort()).toEqual(['stu1', 'stu2', 'stu2', 'stu3']);
    expect(pushes.filter((row) => row.uid === 'stu1')).toHaveLength(1);
    expect(pushes.filter((row) => row.uid === 'stu2')).toHaveLength(2); // 中斷一次 + 補送一次
    expect(pushes.filter((row) => row.uid === 'stu3')).toHaveLength(1);
    expect(await retryHandler(event)).toMatchObject({ status: 'duplicate' });
  });

  test('expired lease takeover delivers remaining recipient', async () => {
    const db = memoryDb({
      'groups/c1/members/stu1': { status: 'active', role: 'student' },
    });
    const leaseTtlMs = 5_000;
    let clock = 1_000_000;
    const eventKey = 'assignment_published__c1__a-expire';
    await claimNotificationEvent(
      db,
      `${eventKey}__uid__stu1`,
      { uid: 'stu1' },
      { nowMs: clock, leaseTtlMs },
    );
    const pushes = [];
    const handler = createAssignmentPublishedNotifyHandler({
      db,
      now: () => clock,
      leaseTtlMs,
      sendPushToUser: async (uid) => {
        pushes.push(uid);
      },
    });
    const event = {
      params: { groupId: 'c1', assignmentId: 'a-expire' },
      data: {
        data: () => ({
          title: '過期接手',
          type: 'assignment',
          published: true,
          createdBy: 'teach',
          schoolId: 'pu',
        }),
      },
    };
    expect(await handler(event)).toMatchObject({ status: 'duplicate' });
    clock += leaseTtlMs + 1;
    expect(await handler(event)).toMatchObject({ status: 'sent', recipients: 1 });
    expect(pushes).toEqual(['stu1']);
  });

  test('concurrent fanout executions do not double-send', async () => {
    const db = memoryDb({
      'groups/c1/members/stu1': { status: 'active', role: 'student' },
      'groups/c1/members/stu2': { status: 'active', role: 'student' },
    });
    const pushes = [];
    let gate = null;
    let releaseGate = null;
    const handler = createAssignmentPublishedNotifyHandler({
      db,
      sendPushToUser: async (uid, note, data) => {
        if (uid === 'stu1' && !gate) {
          gate = new Promise((resolve) => {
            releaseGate = resolve;
          });
          await gate;
        }
        pushes.push({ uid, note, data });
      },
    });
    const event = {
      params: { groupId: 'c1', assignmentId: 'a-conc' },
      data: {
        data: () => ({
          title: '併發',
          type: 'assignment',
          published: true,
          createdBy: 'teach',
          schoolId: 'pu',
        }),
      },
    };

    const runA = handler(event);
    // 等 A 取得 lease 並卡在 stu1 push
    for (let i = 0; i < 50 && !releaseGate; i += 1) {
      await new Promise((r) => setImmediate(r));
    }
    expect(typeof releaseGate).toBe('function');
    const runB = handler(event);
    releaseGate();
    const [resultA, resultB] = await Promise.all([runA, runB]);
    const statuses = [resultA.status, resultB.status].sort();
    expect(statuses).toEqual(['duplicate', 'sent']);
    expect(pushes.map((row) => row.uid).sort()).toEqual(['stu1', 'stu2']);
    expect(pushes).toHaveLength(2);
  });
});

describe('submission notify', () => {
  test('student submit notifies teacher; grade publish notifies student', async () => {
    const db = memoryDb({
      'groups/c1/assignments/a1': {
        title: '作業一',
        createdBy: 'teach',
        schoolId: 'pu',
        type: 'assignment',
      },
    });
    const pushes = [];
    const handler = createSubmissionNotifyHandler({
      db,
      sendPushToUser: async (uid, note, data, category) => {
        pushes.push({ uid, note, data, category });
      },
    });

    await handler({
      params: { groupId: 'c1', assignmentId: 'a1', studentUid: 'stu1' },
      data: {
        before: { data: () => ({}) },
        after: {
          data: () => ({
            userId: 'stu1',
            submittedAt: { seconds: 1 },
          }),
        },
      },
    });
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({
      uid: 'teach',
      data: { type: 'assignment_submission', groupId: 'c1', assignmentId: 'a1' },
    });

    await handler({
      params: { groupId: 'c1', assignmentId: 'a1', studentUid: 'stu1' },
      data: {
        before: {
          data: () => ({ userId: 'stu1', submittedAt: { seconds: 1 } }),
        },
        after: {
          data: () => ({
            userId: 'stu1',
            submittedAt: { seconds: 1 },
            gradePublished: true,
            gradeScore: 95,
          }),
        },
      },
    });
    expect(pushes).toHaveLength(2);
    expect(pushes[1]).toMatchObject({
      uid: 'stu1',
      data: { type: 'feedback', groupId: 'c1', assignmentId: 'a1', channel: 'grades' },
    });

    // idempotent re-entry
    await handler({
      params: { groupId: 'c1', assignmentId: 'a1', studentUid: 'stu1' },
      data: {
        before: {
          data: () => ({ userId: 'stu1', submittedAt: { seconds: 1 } }),
        },
        after: {
          data: () => ({
            userId: 'stu1',
            submittedAt: { seconds: 1 },
            gradePublished: true,
            gradeScore: 95,
          }),
        },
      },
    });
    expect(pushes).toHaveLength(2);
  });

  test('long composite eventKey still delivers submission notify', async () => {
    const groupId = 'g'.repeat(40);
    const assignmentId = 'a'.repeat(40);
    const studentUid = 's'.repeat(28);
    const eventKey = `assignment_submission__${groupId}__${assignmentId}__${studentUid}`;
    expect(eventKey.length).toBeGreaterThan(128);

    const db = memoryDb({
      [`groups/${groupId}/assignments/${assignmentId}`]: {
        title: '長鍵作業',
        createdBy: 'teach',
        schoolId: 'pu',
      },
    });
    const pushes = [];
    const handler = createSubmissionNotifyHandler({
      db,
      sendPushToUser: async (uid, note, data) => {
        pushes.push({ uid, note, data });
      },
    });

    await handler({
      params: { groupId, assignmentId, studentUid },
      data: {
        before: { data: () => ({}) },
        after: { data: () => ({ userId: studentUid, submittedAt: { seconds: 1 } }) },
      },
    });
    expect(pushes).toHaveLength(1);
    expect(pushes[0].uid).toBe('teach');
    const claimKey = `${eventKey}__uid__teach`;
    expect(db.docs.has(`notificationClaims/${hashEventKey(claimKey)}`)).toBe(true);
    expect(db.docs.get(`notificationClaims/${hashEventKey(claimKey)}`).status).toBe('completed');
  });

  test('teacher only when group has no assistants', async () => {
    const db = memoryDb({
      'groups/c1/assignments/a1': {
        title: '作業一',
        createdBy: 'teach',
        schoolId: 'pu',
      },
      'groups/c1/members/teach': { status: 'active', role: 'instructor' },
      'groups/c1/members/stu1': { status: 'active', role: 'student' },
    });
    const pushes = [];
    const batchCalls = [];
    const handler = createSubmissionNotifyHandler({
      db,
      sendPushToUser: async (uid, note, data) => {
        pushes.push({ uid, note, data });
      },
      sendPushToMultipleUsers: async (uids, note, data) => {
        batchCalls.push(uids.slice());
        uids.forEach((uid) => pushes.push({ uid, note, data }));
        return uids.map((uid) => ({ uid, ok: true }));
      },
    });

    await handler({
      params: { groupId: 'c1', assignmentId: 'a1', studentUid: 'stu1' },
      data: {
        before: { data: () => ({}) },
        after: { data: () => ({ userId: 'stu1', submittedAt: { seconds: 1 } }) },
      },
    });
    expect(pushes.map((row) => row.uid)).toEqual(['teach']);
    expect(batchCalls).toEqual([['teach']]);
  });

  test('notifies teacher and active assistants; batches via sendPushToMultipleUsers', async () => {
    const db = memoryDb({
      'groups/c1/assignments/a1': {
        title: '作業一',
        createdBy: 'teach',
        schoolId: 'pu',
      },
      'groups/c1/members/teach': { status: 'active', role: 'instructor' },
      'groups/c1/members/ta1': { status: 'active', role: 'ta' },
      'groups/c1/members/ta2': { status: 'active', role: 'assistant' },
      'groups/c1/members/stu1': { status: 'active', role: 'student' },
    });
    const pushes = [];
    const batchCalls = [];
    const handler = createSubmissionNotifyHandler({
      db,
      sendPushToUser: async () => {
        throw new Error('should use batch path');
      },
      sendPushToMultipleUsers: async (uids, note, data) => {
        batchCalls.push(uids.slice());
        uids.forEach((uid) => pushes.push({ uid, note, data }));
        return uids.map((uid) => ({ uid, ok: true }));
      },
    });

    const result = await handler({
      params: { groupId: 'c1', assignmentId: 'a1', studentUid: 'stu1' },
      data: {
        before: { data: () => ({}) },
        after: { data: () => ({ userId: 'stu1', submittedAt: { seconds: 1 } }) },
      },
    });
    expect(result).toMatchObject({ status: 'sent', results: ['submission'] });
    expect(pushes.map((row) => row.uid).sort()).toEqual(['ta1', 'ta2', 'teach']);
    expect(batchCalls).toHaveLength(1);
    expect(batchCalls[0].sort()).toEqual(['ta1', 'ta2', 'teach']);
    expect(batchCalls[0].length).toBeLessThanOrEqual(FANOUT_BATCH_SIZE);
  });

  test('dedupes when teacher is also listed as assistant', async () => {
    const db = memoryDb({
      'groups/c1/assignments/a1': {
        title: '作業一',
        createdBy: 'teach',
        schoolId: 'pu',
      },
      'groups/c1/members/teach': { status: 'active', role: 'ta' },
      'groups/c1/members/stu1': { status: 'active', role: 'student' },
    });
    const pushes = [];
    const handler = createSubmissionNotifyHandler({
      db,
      sendPushToUser: async (uid, note, data) => {
        pushes.push({ uid, note, data });
      },
      sendPushToMultipleUsers: async (uids, note, data) => {
        uids.forEach((uid) => pushes.push({ uid, note, data }));
        return uids.map((uid) => ({ uid, ok: true }));
      },
    });

    await handler({
      params: { groupId: 'c1', assignmentId: 'a1', studentUid: 'stu1' },
      data: {
        before: { data: () => ({}) },
        after: { data: () => ({ userId: 'stu1', submittedAt: { seconds: 1 } }) },
      },
    });
    expect(pushes.map((row) => row.uid)).toEqual(['teach']);
  });

  test('excludes inactive assistants', async () => {
    const db = memoryDb({
      'groups/c1/assignments/a1': {
        title: '作業一',
        createdBy: 'teach',
        schoolId: 'pu',
      },
      'groups/c1/members/teach': { status: 'active', role: 'instructor' },
      'groups/c1/members/ta-active': { status: 'active', role: 'ta' },
      'groups/c1/members/ta-left': { status: 'inactive', role: 'ta' },
      'groups/c1/members/stu1': { status: 'active', role: 'student' },
    });
    const pushes = [];
    const handler = createSubmissionNotifyHandler({
      db,
      sendPushToUser: async (uid, note, data) => {
        pushes.push({ uid, note, data });
      },
      sendPushToMultipleUsers: async (uids, note, data) => {
        uids.forEach((uid) => pushes.push({ uid, note, data }));
        return uids.map((uid) => ({ uid, ok: true }));
      },
    });

    await handler({
      params: { groupId: 'c1', assignmentId: 'a1', studentUid: 'stu1' },
      data: {
        before: { data: () => ({}) },
        after: { data: () => ({ userId: 'stu1', submittedAt: { seconds: 1 } }) },
      },
    });
    expect(pushes.map((row) => row.uid).sort()).toEqual(['ta-active', 'teach']);
  });

  test('excludes submitter when submitter is an assistant', async () => {
    const db = memoryDb({
      'groups/c1/assignments/a1': {
        title: '作業一',
        createdBy: 'teach',
        schoolId: 'pu',
      },
      'groups/c1/members/teach': { status: 'active', role: 'instructor' },
      'groups/c1/members/ta-stu': { status: 'active', role: 'ta' },
    });
    const pushes = [];
    const handler = createSubmissionNotifyHandler({
      db,
      sendPushToUser: async (uid, note, data) => {
        pushes.push({ uid, note, data });
      },
      sendPushToMultipleUsers: async (uids, note, data) => {
        uids.forEach((uid) => pushes.push({ uid, note, data }));
        return uids.map((uid) => ({ uid, ok: true }));
      },
    });

    await handler({
      params: { groupId: 'c1', assignmentId: 'a1', studentUid: 'ta-stu' },
      data: {
        before: { data: () => ({}) },
        after: { data: () => ({ userId: 'ta-stu', submittedAt: { seconds: 1 } }) },
      },
    });
    expect(pushes.map((row) => row.uid)).toEqual(['teach']);
  });

  test('retry does not re-send submission notify to teacher or assistants', async () => {
    const db = memoryDb({
      'groups/c1/assignments/a1': {
        title: '作業一',
        createdBy: 'teach',
        schoolId: 'pu',
      },
      'groups/c1/members/teach': { status: 'active', role: 'instructor' },
      'groups/c1/members/ta1': { status: 'active', role: 'ta' },
      'groups/c1/members/stu1': { status: 'active', role: 'student' },
    });
    const pushes = [];
    const handler = createSubmissionNotifyHandler({
      db,
      sendPushToUser: async (uid, note, data) => {
        pushes.push({ uid, note, data });
      },
      sendPushToMultipleUsers: async (uids, note, data) => {
        uids.forEach((uid) => pushes.push({ uid, note, data }));
        return uids.map((uid) => ({ uid, ok: true }));
      },
    });
    const event = {
      params: { groupId: 'c1', assignmentId: 'a1', studentUid: 'stu1' },
      data: {
        before: { data: () => ({}) },
        after: { data: () => ({ userId: 'stu1', submittedAt: { seconds: 1 } }) },
      },
    };

    expect(await handler(event)).toMatchObject({ status: 'sent', results: ['submission'] });
    expect(pushes.map((row) => row.uid).sort()).toEqual(['ta1', 'teach']);
    expect(await handler(event)).toMatchObject({
      status: 'sent',
      results: ['submission-duplicate'],
    });
    expect(pushes).toHaveLength(2);
  });
});

describe('school announcement notify', () => {
  const studentAudience = ['clubOfficer', 'localStudent', 'student', 'studentTa'];
  const staffAudience = ['admin', 'departmentHead', 'editor', 'localTeacher', 'staff'];
  const wholeSchool = [...studentAudience, ...staffAudience, 'otherProfile', 'ta'].sort();
  test.each([
    [{}, wholeSchool],
    [{ audience: 'student' }, studentAudience],
    [{ audience: 'staff', studentFeed: false }, staffAudience],
    [{ audience: 'all', studentFeed: false }, staffAudience],
    [{ title: '系統操作說明(for教師)' }, staffAudience],
    [{ title: '訓練(for學系)', audience: 'student' }, []],
    [{ title: '  ' }, []],
    [{ schoolId: 'other' }, []],
    [{ visible: false }, []],
    [{ audience: 'student', studentFeed: false }, []],
    [{ audience: 'unknown' }, []],
  ])('delivers %j only to its eligible school inboxes and push recipients', async (flags, expected) => {
    const db = memoryDb({
      'schools/pu/members/editor': { status: 'active', role: 'editor' },
      'schools/pu/members/student': { status: 'active', role: 'student' },
      'schools/pu/members/admin': { status: 'active', role: 'admin' },
      'schools/pu/members/staff': { status: 'active', role: 'member' },
      'schools/pu/members/departmentHead': { status: 'active', role: 'member' },
      'schools/pu/members/clubOfficer': { status: 'active', role: 'member' },
      'schools/pu/members/studentTa': { status: 'active', role: 'member' },
      'schools/pu/members/ta': { status: 'active', role: 'ta' },
      'schools/pu/members/vendor': { status: 'active', role: 'member' },
      'schools/pu/members/suspended': { status: 'active', role: 'staff' },
      'schools/pu/members/deleting': { status: 'active', role: 'student' },
      'schools/pu/members/localStudent': { status: 'active', role: 'member' },
      'schools/pu/members/localTeacher': { status: 'active', role: 'member' },
      'schools/pu/members/noProfile': { status: 'active', role: 'member' },
      'schools/pu/members/otherProfile': { status: 'active', role: 'member' },
      'schools/pu/members/author': { status: 'active', role: 'admin' },
      'schools/pu/members/former': { status: 'inactive', role: 'staff' },
      'schools/other/members/outsider': { status: 'active', role: 'student' },
      'users/admin': { role: 'admin', schoolId: 'pu' },
      'users/editor': { role: 'staff', schoolId: 'pu' },
      'users/student': { role: 'student', schoolId: 'pu' },
      'users/clubOfficer': { role: 'club_officer', schoolId: 'pu' },
      'users/studentTa': { role: 'student', teachingRoles: ['ta'], schoolId: 'pu' },
      'users/ta': { role: 'ta', schoolId: 'pu' },
      'users/departmentHead': { role: 'department_head', schoolId: 'pu' },
      'users/staff': { role: 'employee', schoolId: 'pu' },
      'users/vendor': { role: 'vendor', schoolId: 'pu' },
      'users/suspended': { role: 'staff', status: 'suspended', schoolId: 'pu' },
      'users/deleting': { role: 'student', accountDeletionInProgress: true, schoolId: 'pu' },
      'users/localStudent': { role: 'student', schoolId: 'pu' },
      'users/localTeacher': { role: 'teacher', primarySchoolId: 'pu' },
      'users/otherProfile': { role: 'teacher', schoolId: 'other', primarySchoolId: 'other' },
    });
    const pushes = [];
    const handler = createSchoolAnnouncementNotifyHandler({
      db,
      sendPushToUser: async (uid) => pushes.push(uid),
    });
    await handler({
      params: { schoolId: 'pu', announcementId: 'ann' },
      data: { data: () => ({ title: '校方公告', createdBy: 'author', ...flags }) },
    });
    const inboxUsers = [...db.docs.keys()]
      .filter((path) => path.includes('/notifications/'))
      .map((path) => path.split('/')[1]);
    expect(pushes.sort()).toEqual(expected);
    expect(inboxUsers.sort()).toEqual(expected);
  });

  test('notifies school audience with announcementId deep link', async () => {
    const db = memoryDb({
      'users/stu1': { schoolId: 'pu' },
      'users/teach': { schoolId: 'pu' },
      'schools/pu/members/stu1': { status: 'active', role: 'student' },
      'schools/pu/members/teach': { status: 'active', role: 'teacher' },
      'schools/pu/members/admin1': { status: 'active', role: 'admin' },
    });
    const pushes = [];
    const handler = createSchoolAnnouncementNotifyHandler({
      db,
      sendPushToUser: async (uid, note, data) => {
        pushes.push({ uid, note, data });
      },
    });
    const event = {
      params: { schoolId: 'pu', announcementId: 'ann1' },
      data: {
        data: () => ({
          title: '停課通知',
          body: '明日停課',
          createdBy: 'admin1',
        }),
      },
    };
    expect(await handler(event)).toMatchObject({ status: 'sent', recipients: 2 });
    expect(await handler(event)).toMatchObject({ status: 'duplicate' });
    expect(pushes.map((row) => row.uid).sort()).toEqual(['stu1', 'teach']);
    expect(pushes[0].data).toMatchObject({
      type: 'announcement',
      announcementId: 'ann1',
      schoolId: 'pu',
    });
  });

  test('empty role is excluded from campus audience allowlist', async () => {
    const db = memoryDb({
      'users/stu1': { schoolId: 'pu' },
      'schools/pu/members/stu1': { status: 'active', role: 'student' },
      'schools/pu/members/norole': { status: 'active', role: '' },
      'schools/pu/members/missing': { status: 'active' },
      'schools/pu/members/vendor1': { status: 'active', role: 'vendor' },
      'schools/pu/members/admin1': { status: 'active', role: 'admin' },
    });
    const pushes = [];
    const handler = createSchoolAnnouncementNotifyHandler({
      db,
      sendPushToUser: async (uid, note, data) => {
        pushes.push({ uid, note, data });
      },
    });
    const event = {
      params: { schoolId: 'pu', announcementId: 'ann2' },
      data: {
        data: () => ({
          title: '公告',
          body: '內容',
          createdBy: 'admin1',
        }),
      },
    };
    expect(await handler(event)).toMatchObject({ status: 'sent', recipients: 1 });
    expect(pushes.map((row) => row.uid)).toEqual(['stu1']);
  });

  test('an unavailable optional topic preference cannot block the ordinary inbox or push', async () => {
    const db = memoryDb({
      'users/student': { schoolId: 'pu' },
      'schools/pu/members/student': { status: 'active', role: 'student' },
    });
    const read = db.getAll.bind(db);
    const warning = jest.fn();
    db.getAll = (...args) => {
      if (args[0].path.includes('/settings/')) throw new Error('temporarily unavailable');
      return read(...args);
    };
    const sendPushToUser = jest.fn();
    const notify = createSchoolAnnouncementNotifyHandler({ db, sendPushToUser, log: { warn: warning } });
    const result = await notify({ params: { schoolId: 'pu', announcementId: 'ordinary' },
      data: { data: () => ({ title: '獎助學金', body: '開放申請' }) } });
    expect(result).toEqual({ status: 'sent', recipients: 1 });
    expect(warning).toHaveBeenCalledTimes(1);
    const id = hashEventKey('school_announcement__pu__ordinary');
    expect(db.docs.get('users/student/notifications/' + id)).toMatchObject({
      title: '📢 校園公告', body: '獎助學金：開放申請', read: false,
    });
    expect(sendPushToUser).toHaveBeenCalledWith('student', { title: '📢 校園公告', body: '獎助學金：開放申請' },
      { type: 'announcement', schoolId: 'pu', announcementId: 'ordinary', channel: 'announcements' }, 'announcements');
  });

  test('large audience is fanout in batches of at most 1000 via sendPushToMultipleUsers', async () => {
    const seed = {
      'schools/pu/members/admin1': { status: 'active', role: 'admin' },
    };
    const totalStudents = FANOUT_BATCH_SIZE + 25;
    for (let i = 0; i < totalStudents; i += 1) {
      const uid = `stu${String(i).padStart(4, '0')}`;
      seed[`users/${uid}`] = { schoolId: 'pu' };
      seed[`schools/pu/members/${uid}`] = {
        status: 'active',
        role: 'student',
      };
    }
    const db = memoryDb(seed);
    const batchSizes = [];
    const handler = createSchoolAnnouncementNotifyHandler({
      db,
      sendPushToUser: async () => {
        throw new Error('should use sendPushToMultipleUsers');
      },
      sendPushToMultipleUsers: async (uids) => {
        batchSizes.push(uids.length);
        expect(uids.length).toBeLessThanOrEqual(FANOUT_BATCH_SIZE);
        return uids.map((uid) => ({ uid, status: 'accepted', accepted: 1, failed: 0 }));
      },
    });
    const result = await handler({
      params: { schoolId: 'pu', announcementId: 'ann-big' },
      data: {
        data: () => ({
          title: '全校公告',
          body: '測試分批',
          createdBy: 'admin1',
        }),
      },
    });
    expect(result).toMatchObject({ status: 'sent', recipients: totalStudents });
    expect(batchSizes.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...batchSizes)).toBeLessThanOrEqual(FANOUT_BATCH_SIZE);
    expect(batchSizes.reduce((sum, n) => sum + n, 0)).toBe(totalStudents);
  });

  test('partial fanout failure then retry only delivers remaining recipients', async () => {
    const db = memoryDb({
      'users/stu1': { schoolId: 'pu' },
      'users/stu2': { schoolId: 'pu' },
      'users/stu3': { schoolId: 'pu' },
      'schools/pu/members/stu1': { status: 'active', role: 'student' },
      'schools/pu/members/stu2': { status: 'active', role: 'student' },
      'schools/pu/members/stu3': { status: 'active', role: 'teacher' },
      'schools/pu/members/admin1': { status: 'active', role: 'admin' },
    });
    let attempt = 0;
    const pushes = [];
    const handler = createSchoolAnnouncementNotifyHandler({
      db,
      sendPushToUser: async (uid) => {
        if (attempt === 0 && uid === 'stu2') {
          throw new Error('transient push error');
        }
        pushes.push(uid);
      },
    });
    const event = {
      params: { schoolId: 'pu', announcementId: 'ann3' },
      data: {
        data: () => ({
          title: '補送測試',
          body: '內容',
          createdBy: 'admin1',
        }),
      },
    };

    await expect(handler(event)).rejects.toThrow(/transient push error/);
    attempt = 1;
    expect(await handler(event)).toMatchObject({ status: 'sent', recipients: 2 });
    expect([...pushes].sort()).toEqual(['stu1', 'stu2', 'stu3']);
    expect(await handler(event)).toMatchObject({ status: 'duplicate' });
  });
});

describe('lease defaults', () => {
  test('DEFAULT_LEASE_TTL_MS is positive', () => {
    expect(DEFAULT_LEASE_TTL_MS).toBeGreaterThan(0);
  });
});
