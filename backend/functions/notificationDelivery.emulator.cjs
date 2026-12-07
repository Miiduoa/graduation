/* global process, fetch */
const { after, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { createNotificationService } = require('./lib/notificationService');
const { createDormWorkflowHandler } = require('./dormWorkflow');
const { createSchoolAnnouncementNotifyHandler } = require('./lib/coherenceNotify');

const match = /^(?:127\.0\.0\.1|localhost|0\.0\.0\.0):([0-9]{1,5})$/.exec(
  process.env.FIRESTORE_EMULATOR_HOST || '',
);
if (!match || Number(match[1]) < 1 || Number(match[1]) > 65535)
  throw new Error('An explicit local Firestore emulator is required');
const host = `127.0.0.1:${match[1]}`;
const projectId = 'demo-campus-notification-concurrency';
const app = initializeApp({ projectId }, 'notification-concurrency-tests');
const db = getFirestore(app);
const tokenRef = db.doc('users/alice/pushTokens/device');
const userRef = db.doc('users/alice');
const pushToken = 'ExpoPushToken[valid-test-token]';
const note = { title: '領餐通知', body: '餐點已備妥。' };
const now = new Date('2026-10-08T04:00:00Z');
const ok = (data) => ({ ok: true, json: async () => ({ data }) });
function barrier() {
  let release;
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
beforeEach(async () => {
  const response = await fetch(
    `http://${host}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
    { method: 'DELETE' },
  );
  assert.equal(response.ok, true);
  await userRef.set({ schoolId: 'pu' });
  await tokenRef.set({ token: pushToken, type: 'expo' });
});
after(async () => {
  await db.terminate();
  await deleteApp(app);
});

test('staff announcement retry preserves its read time order and reaches only local staff', async () => {
  const seed = db.batch();
  for (const [uid, schoolId, role] of [
    ['alice', 'pu', 'teacher'], ['bob', 'pu', 'student'], ['chris', 'other', 'teacher'],
  ]) {
    seed.set(db.doc(`schools/pu/members/${uid}`), { status: 'active', role: 'member' });
    seed.set(db.doc(`users/${uid}`), { schoolId, role });
  }
  await seed.commit();
  const attempts = [];
  const handler = createSchoolAnnouncementNotifyHandler({
    db,
    sendPushToUser: async (uid) => {
      attempts.push(uid);
      if (attempts.length === 1) throw new Error('provider unavailable');
    },
    log: { error() {} },
  });
  const event = {
    params: { schoolId: 'pu', announcementId: 'staff' },
    data: { data: () => ({ title: '教師會議', audience: 'staff', studentFeed: false }) },
  };
  await assert.rejects(handler(event), /provider unavailable/);
  const inbox = db.collectionGroup('notifications');
  const first = await inbox.get();
  assert.equal(first.size, 1);
  const [original] = first.docs;
  assert.equal(original.ref.parent.parent.id, 'alice');
  await original.ref.update({ read: true });
  await handler(event);
  const retry = await inbox.get();
  assert.equal(retry.size, 1);
  assert.equal(retry.docs[0].get('read'), true);
  assert.ok(original.get('createdAt').isEqual(retry.docs[0].get('createdAt')));
  assert.deepEqual(attempts, ['alice', 'alice']);
});

test('dorm publication binds the Expo message to each resident’s private inbox, including on retry', async () => {
  const seed = db.batch();
  seed.set(db.doc('schools/pu'), { dormWorkflowEnabled: true });
  seed.set(db.doc('schools/pu/members/staff'), { role: 'staff', status: 'active' });
  seed.set(db.doc('schools/pu/dormStaffRoles/staff'), { status: 'active', packages: true, buildings: ['A'] });
  const residents = ['alice', 'bob', 'muted'];
  for (const uid of residents) {
    seed.set(db.doc(`users/${uid}`), { schoolId: 'pu' });
    seed.set(db.doc(`schools/pu/members/${uid}`), { role: 'student', status: 'active' });
    seed.set(db.doc(`schools/pu/dormResidents/${uid}`), { userId: uid, building: 'A', active: true });
    seed.set(db.doc(`users/${uid}/pushTokens/device`), { token: `ExpoPushToken[test-${uid}]`, type: 'expo' });
  }
  seed.set(db.doc('users/muted/settings/notifications'), { announcements: false });
  await seed.commit();

  const messages = [];
  const service = createNotificationService({
    db,
    now: () => now,
    fetch: async (_url, init) => {
      const batch = JSON.parse(init.body);
      return ok(batch.map((message) => {
        messages.push(message);
        return { status: 'ok', id: `ticket-${messages.length}` };
      }));
    },
  });
  const publish = createDormWorkflowHandler({ db, sendPushToUser: service.sendPushToUser });
  const request = { auth: { uid: 'staff' }, data: {
    schoolId: 'pu', action: 'announce', building: 'A', title: '停水', body: '明日施工', key: 'first-publication',
  } };
  const receipt = await publish(request);
  assert.equal(receipt.acceptedRecipients, 2);
  assert.equal(receipt.recipients, 3);
  const keys = new Set();
  for (const uid of residents) {
    const inbox = await db.collection(`users/${uid}/notifications`).get();
    assert.equal(inbox.size, 1);
    const [row] = inbox.docs;
    const data = row.get('data');
    assert.match(data.deliveryKey, /^[0-9a-f-]{36}$/);
    assert.deepEqual(data, {
      type: 'announcement', schoolId: 'pu', channel: 'dormitory', dormAnnouncementId: receipt.id,
      inboxNotificationId: row.id, deliveryKey: data.deliveryKey,
    });
    keys.add(data.deliveryKey);
    const token = `ExpoPushToken[test-${uid}]`;
    const message = messages.find((item) => item.to === token);
    if (uid === 'muted') assert.equal(message, undefined);
    else assert.deepEqual(message, {
      to: token, title: '宿舍公告', body: '開啟宿舍頁查看本棟公告。', sound: 'default', channelId: 'dormitory', data,
    });
    await row.ref.update({ read: true });
  }
  assert.equal(keys.size, residents.length);
  assert.deepEqual(await publish(request), receipt);
  assert.equal(messages.length, 2);
  const afterRetry = await db.collectionGroup('notifications').get();
  assert.equal(afterRetry.size, residents.length);
  assert.ok(afterRetry.docs.every((row) => row.get('read') && keys.has(row.get('data.deliveryKey'))));
});

test('accepted provider response cannot recreate token receipt after deletion starts', async () => {
  const started = barrier();
  const finish = barrier();
  const service = createNotificationService({
    db,
    now: () => now,
    fetch: async () => {
      started.release();
      await finish.promise;
      return ok([{ status: 'ok', id: 'one' }]);
    },
  });
  const sending = service.sendPushToUser('alice', note);
  await started.promise;
  await userRef.set(
    { notificationDeliveryDisabled: true, accountDeletionInProgress: true },
    { merge: true },
  );
  await tokenRef.delete();
  finish.release();
  assert.equal((await sending).status, 'accepted');
  assert.equal((await db.doc('pendingPushReceipts/one').get()).exists, false);
  assert.equal((await service.sendPushToUser('alice', note)).reason, 'account_unavailable');
});

test('invalid provider token response cannot delete the same token re-registered during request', async () => {
  const started = barrier();
  const finish = barrier();
  const service = createNotificationService({
    db,
    now: () => now,
    fetch: async () => {
      started.release();
      await finish.promise;
      return ok([{ status: 'error', details: { error: 'DeviceNotRegistered' } }]);
    },
  });
  const sending = service.sendPushToUser('alice', note);
  await started.promise;
  await tokenRef.set({ token: pushToken, type: 'expo', refreshed: true });
  finish.release();
  assert.equal((await sending).status, 'failed');
  assert.equal((await tokenRef.get()).data().refreshed, true);
});

for (const expired of [true, false]) {
  test(`two receipt sweeps preserve the confirmed result despite a stale missing response (expired=${expired})`, async () => {
    const receiptRef = db.doc('pendingPushReceipts/one');
    await receiptRef.set({
      uid: 'alice',
      token: pushToken,
      tokenPath: tokenRef.path,
      tokenUpdatedAt: (await tokenRef.get()).updateTime,
      createdAt: Timestamp.fromDate(
        new Date(expired ? '2026-10-07T03:30:00Z' : '2026-10-08T03:30:00Z'),
      ),
      nextCheckAt: Timestamp.fromDate(new Date('2026-10-08T03:45:00Z')),
    });
    const started = barrier();
    const finish = barrier();
    const slow = createNotificationService({
      db,
      now: () => now,
      fetch: async () => {
        started.release();
        await finish.promise;
        return ok({});
      },
    });
    const fast = createNotificationService({
      db,
      now: () => now,
      fetch: async () => ok({ one: { status: 'ok' } }),
    });
    const staleSweep = slow.processPendingReceipts();
    await started.promise;
    await fast.processPendingReceipts();
    finish.release();
    await staleSweep;
    assert.equal(
      (await db.doc('pushReceiptResults/one').get()).data().status,
      'provider_confirmed',
    );
    assert.equal((await receiptRef.get()).exists, false);
    assert.equal((await tokenRef.get()).exists, true);
  });
}

test('account removal while receipt lookup is in flight leaves no receipt history', async () => {
  const receiptRef = db.doc('pendingPushReceipts/one');
  await receiptRef.set({
    uid: 'alice',
    createdAt: Timestamp.fromDate(new Date('2026-10-08T03:30:00Z')),
    nextCheckAt: Timestamp.fromDate(new Date('2026-10-08T03:45:00Z')),
  });
  const started = barrier();
  const finish = barrier();
  const service = createNotificationService({
    db,
    now: () => now,
    fetch: async () => {
      started.release();
      await finish.promise;
      return ok({ one: { status: 'ok' } });
    },
  });
  const checking = service.processPendingReceipts();
  await started.promise;
  await userRef.delete();
  finish.release();
  await checking;
  assert.equal((await receiptRef.get()).exists, false);
  assert.equal((await db.doc('pushReceiptResults/one').get()).exists, false);
});

const { createAssignmentDueReminder } = require('./assignmentDueReminder');

async function seedCourse(people, assignments) {
  const batch = db.batch();
  batch.set(db.doc('groups/c1'), { type: 'course', name: '英文', schoolId: 'pu' });
  for (const [uid, role] of people) {
    batch.set(db.doc('users/' + uid), { schoolId: 'pu' });
    batch.set(db.doc('schools/pu/members/' + uid), { status: 'active' });
    batch.set(db.doc('groups/c1/members/' + uid), { status: 'active', role });
  }
  for (const [id, row] of assignments) {
    batch.set(db.doc('groups/c1/assignments/' + id), {
      schoolId: 'pu',
      groupId: 'c1',
      title: id,
      createdBy: 'teacher',
      published: true,
      dueAt: new Date(now.getTime() + 3600000).toISOString(),
      ...row,
    });
  }
  await batch.commit();
}

test('hourly deadlines page through ISO and timestamp assignments and notify eligible students in their inbox', async () => {
  await seedCourse(
    [
      ['alice', 'member'],
      ['bob', 'student'],
      ['ta', 'assistant'],
      ['teacher', 'owner'],
      ['former', 'student'],
      ['revoked', 'student'],
      ['closed', 'student'],
    ],
    [
      ['iso', {}],
      ['timestamp', { dueAt: Timestamp.fromMillis(now.getTime() + 7200000) }],
      ['offset', { dueAt: '2026-10-09T01:30:00+14:00' }],
      ['old', { dueReminderSent: true }],
      ['draft', { status: 'draft' }],
      ['quiz', { type: 'quiz' }],
      ['wrong', { schoolId: 'other' }],
      ['past', { dueAt: now.toISOString() }],
      ['future', { dueAt: new Date(now.getTime() + 25 * 3600000).toISOString() }],
    ],
  );
  const batch = db.batch();
  batch.update(db.doc('groups/c1/members/former'), { status: 'inactive' });
  batch.update(db.doc('schools/pu/members/revoked'), { status: 'inactive' });
  batch.update(db.doc('users/closed'), { status: 'suspended' });
  batch.set(db.doc('groups/c1/assignments/iso/submissions/bob'), {
    userId: 'bob',
    submittedAt: Timestamp.fromDate(now),
  });
  batch.set(db.doc('groups/c1/assignments/iso/submissions/alice'), { status: 'draft' });
  batch.set(db.doc('users/alice/settings/notifications'), { assignments: false });
  await batch.commit();

  const service = createNotificationService({ db, now: () => now });
  const attempts = [];
  const handler = createAssignmentDueReminder({
    db,
    now: () => now.getTime(),
    pageSize: 1,
    sendPushToUser: async (uid, note, data, category) => {
      const result = await service.sendPushToUser(uid, note, data, category);
      attempts.push({ uid, data, reason: result.reason });
      return result;
    },
  });
  await handler();
  assert.deepEqual(attempts.map(({ uid, data }) => [uid, data.assignmentId]).sort(), [
    ['alice', 'iso'],
    ['alice', 'offset'],
    ['alice', 'timestamp'],
    ['bob', 'offset'],
    ['bob', 'timestamp'],
  ]);
  assert.equal(attempts.find(({ uid }) => uid === 'alice').reason, 'category_disabled');
  const inbox = await db.collection('users/alice/notifications').get();
  assert.equal(inbox.size, 3);
  const row = inbox.docs.find((doc) => doc.get('data.assignmentId') === 'iso');
  assert.deepEqual(row.get('data'), {
    type: 'assignment_due',
    groupId: 'c1',
    assignmentId: 'iso',
    schoolId: 'pu',
    channel: 'assignments',
  });
  assert.match(row.get('body'), /台北時間 2026\/10\/8\s+13:00/);
  assert.equal(row.get('read'), false);
  await row.ref.update({ read: true });
  await handler();
  assert.equal(attempts.length, 5);
  assert.equal((await row.ref.get()).get('read'), true);
  for (const uid of ['former', 'revoked', 'closed', 'teacher', 'ta']) {
    assert.equal((await db.collection('users/' + uid + '/notifications').get()).size, 0);
  }
});

test('independent recipients progress across a retry, and an overlapping sweep cannot duplicate a push', async () => {
  await seedCourse(
    [
      ['alice', 'student'],
      ['bob', 'student'],
    ],
    [['a1', {}]],
  );
  const attempts = [];
  const entered = barrier();
  const finish = barrier();
  let failOnce = true;
  const handler = createAssignmentDueReminder({
    db,
    now: () => now.getTime(),
    log: { warn() {} },
    sendPushToUser: async (uid) => {
      attempts.push(uid);
      if (uid === 'alice' && failOnce) {
        failOnce = false;
        throw new Error('preference read unavailable');
      }
      if (uid === 'bob') {
        entered.release();
        await finish.promise;
      }
    },
  });
  const first = handler();
  await entered.promise;
  finish.release();
  await assert.rejects(first, /Incomplete/);
  const [row] = (await db.collection('users/alice/notifications').get()).docs;
  await Promise.all([handler(), handler()]);
  assert.deepEqual(attempts.sort(), ['alice', 'alice', 'bob']);
  assert.equal((await row.ref.get()).get('read'), false);
});

test('lost inbox acknowledgement resumes delivery only for a still eligible recipient with an unread receipt', async () => {
  const people = ['alice', 'read', 'removed', 'revoked', 'submitted'];
  await seedCourse(
    people.map((uid) => [uid, 'student']),
    [['work', {}]],
  );
  const attempts = [];
  const opts = {
    now: () => now.getTime(),
    log: { warn() {} },
    sendPushToUser: async (uid) => {
      attempts.push(uid);
      return { status: 'failed', warnings: ['expo_request_failed'] };
    },
  };
  const disconnected = {
    collection: db.collection.bind(db),
    collectionGroup: db.collectionGroup.bind(db),
    async runTransaction(callback) {
      const result = await db.runTransaction(callback);
      if (result === true) throw new Error('connection lost after inbox commit');
      return result;
    },
  };
  await assert.rejects(createAssignmentDueReminder({ ...opts, db: disconnected })(), /Incomplete/);
  assert.deepEqual(attempts, []);
  const receipt = async (uid) => {
    const inbox = await db.collection('users/' + uid + '/notifications').get();
    assert.equal(inbox.size, 1);
    return inbox.docs[0].ref;
  };
  const original = await receipt('alice');
  const batch = db.batch();
  batch.update(await receipt('read'), { read: true });
  batch.delete(await receipt('removed'));
  batch.delete(db.doc('schools/pu/members/revoked'));
  batch.set(db.doc('groups/c1/assignments/work/submissions/late-legacy'), {
    studentId: 'submitted',
    submittedAt: Timestamp.fromDate(now),
  });
  await batch.commit();
  const recover = createAssignmentDueReminder({ ...opts, db });
  await Promise.all([recover(), recover()]);
  await recover();
  assert.deepEqual(attempts, ['alice']);
  assert.equal((await receipt('alice')).id, original.id);
  assert.equal((await db.collection('users/removed/notifications').get()).size, 0);
  assert.equal((await (await receipt('read')).get()).get('read'), true);
});

test('withdrawn or scheduled coursework never exposes its title in the inbox or push', async () => {
  const rows = [
    ...[
      'pending',
      'unpublished',
      'ARCHIVED',
      ' CANCELLED ',
      'canceled',
      'deleted',
      'closed',
      'draft',
      'scheduled',
    ].map((status, index) => ['hidden' + index, { status }]),
    ['withdrawn', { deleted: true }],
    ['cancelled', { canceledAt: Timestamp.fromDate(now) }],
    ['startsLater', { opensAt: new Date(now.getTime() + 15000).toISOString() }],
    ['invalidStart', { startAt: 'invalid' }],
    ['publishedLater', { publishAt: Timestamp.fromMillis(now.getTime() + 1000) }],
    ['closed', { published: false }],
    ['visible', { opensAt: Timestamp.fromDate(now) }],
  ];
  await seedCourse([['alice', 'student']], rows);
  const attempts = [];
  await createAssignmentDueReminder({
    db,
    now: () => now.getTime(),
    sendPushToUser: async (_uid, _note, data) => attempts.push(data.assignmentId),
  })();
  assert.deepEqual(attempts, ['visible']);
  const inbox = await db.collection('users/alice/notifications').get();
  assert.deepEqual(
    inbox.docs.map((row) => row.get('data.assignmentId')),
    ['visible'],
  );
});

test('legacy receipts recognize Firestore owner precedence and require submission evidence', async () => {
  const people = ['alice', 'bob', 'chris', 'draft', 'alias', 'wrong'];
  await seedCourse(
    people.map((uid) => [uid, 'member']),
    [['work', {}]],
  );
  const receipts = db.collection('groups/c1/assignments/work/submissions');
  const submittedAt = Timestamp.fromDate(now);
  const batch = db.batch();
  batch.set(receipts.doc('auto1'), { userId: 'alice', studentId: 'alias', submittedAt });
  batch.set(receipts.doc('auto2'), { uid: 'bob', studentId: 'wrong', submittedAt });
  batch.set(receipts.doc('auto3'), { studentId: 'chris', submittedAt: now.toISOString() });
  batch.set(receipts.doc('auto4'), { studentId: 'draft', status: 'draft' });
  // Invalid timestamp is not a submission. With pageSize=1, a later valid receipt must still count.
  batch.set(receipts.doc('00before'), { userId: 'alice', submittedAt: 'invalid' });
  await batch.commit();
  const attempts = [];
  await createAssignmentDueReminder({
    db,
    now: () => now.getTime(),
    pageSize: 1,
    sendPushToUser: async (uid) => attempts.push(uid),
  })();
  assert.deepEqual(attempts.sort(), ['alias', 'draft', 'wrong']);
});
