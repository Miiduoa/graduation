/* global process, fetch */
const { after, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { createNotificationService } = require('./lib/notificationService');
const { runLibraryDueWatch } = require('./libraryDueWatch');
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


test('library watch pages canonical loans, checks owner consent and membership, and sends a private inbox wake-up', async () => {
  const prefs = db.doc('users/alice/settings/notifications');
  const member = db.doc('schools/pu/members/alice');
  const loans = db.collection('schools/pu/libraryLoans');
  const dueAt = Timestamp.fromMillis(now.getTime() + 3600000);
  const loan = { userId: 'alice', schoolId: 'pu', dueAt, status: 'borrowed', bookTitle: 'A private book' };
  const seed = db.batch();
  seed.set(prefs, { enabled: true, libraryDueWatch: true });
  seed.set(member, { status: 'active' });
  for (const id of ['a', 'b']) seed.set(loans.doc(id), loan);
  seed.set(loans.doc('returned'), { ...loan, status: 'returned' });
  seed.set(loans.doc('expired'), { ...loan, dueAt: Timestamp.fromDate(now) });
  seed.set(loans.doc('later'), { ...loan, dueAt: Timestamp.fromMillis(now.getTime() + 86400001) });
  seed.set(loans.doc('wrong-school'), { ...loan, schoolId: 'elsewhere' });
  seed.set(db.doc('users/alice/schools/pu/libraryLoans/mirror'), loan);
  seed.set(db.doc('schools/elsewhere/libraryLoans/foreign'), { ...loan, schoolId: 'elsewhere' });
  seed.set(loans.doc('bob'), { ...loan, userId: 'bob' });
  seed.set(db.doc('users/bob'), { status: 'active' });
  seed.set(db.doc('schools/pu/members/bob'), { status: 'active' });
  await seed.commit();

  const messages = [];
  const service = createNotificationService({
    db, now: () => now,
    fetch: async (_url, init) => ok(JSON.parse(init.body).map(message => {
      messages.push(message);
      return { status: 'ok', id: 'ticket-' + messages.length };
    })),
  });
  const run = (options = {}) => runLibraryDueWatch({ db, now: () => now.getTime(),
    sendPushToUser: service.sendPushToUser, ...options });
  // Simultaneous first pages and restarts must still reach identical deadlines beyond page one.
  await Promise.all([run({ pageSize: 1, maxPages: 1 }), run({ pageSize: 1, maxPages: 1 })]);
  for (let i = 0; i < 4; i++) await run({ pageSize: 2, maxPages: 1 });
  const inbox = await db.collectionGroup('notifications').get();
  assert.deepEqual(inbox.docs.map(doc => doc.get('data.loanId')).sort(), ['a', 'b']);
  assert.ok(inbox.docs.every(doc => doc.ref.parent.path === 'users/alice/notifications' &&
    /^library_due_[a-f0-9]{64}$/.test(doc.id) && doc.get('schoolId') === 'pu' &&
    doc.get('type') === 'library_due' && doc.get('data.dueAt') === dueAt.toDate().toISOString() &&
    doc.get('read') === false && doc.get('body').includes('A private book')));
  assert.equal(messages.length, 2);
  for (const message of messages) {
    assert.deepEqual(message.data, { type: 'inbox' });
    assert.ok(!message.body.includes('A private book'));
  }
  await inbox.docs[0].ref.delete();
  await inbox.docs[1].ref.update({ read: true });
  await run();
  assert.equal((await db.collectionGroup('notifications').get()).size, 1);
  assert.equal((await inbox.docs[1].ref.get()).get('read'), true);
  assert.equal(messages.length, 2);

  // Renewal creates a new candidate. Pauses, inactive memberships and closed accounts
  // are re-read before creating another notice. An opt-in can resume within the window.
  const renewed = Timestamp.fromMillis(now.getTime() + 7200000);
  await loans.doc('a').update({ dueAt: renewed });
  for (const settings of [
    {}, { libraryDueWatch: false }, { libraryDueWatch: 'true' }, { libraryDueWatch: true, enabled: false },
  ]) {
    await prefs.set(settings);
    assert.equal((await run()).created, 0);
  }
  await prefs.set({ libraryDueWatch: true, quietHoursEnabled: true, quietHoursStart: '11:00', quietHoursEnd: '13:00' });
  for (const membership of [{ status: 'revoked' }, { role: 'student' }, { status: null }, { status: 'active', schoolId: 'other' }]) {
    await member.set(membership);
    assert.equal((await run()).created, 0);
  }
  await member.set({ status: 'active' });
  await userRef.set({ status: 'suspended' });
  assert.equal((await run()).created, 0);
  await userRef.set({ status: 'active' });
  assert.equal((await run()).created, 1);
  assert.equal(messages.length, 2, 'quiet hours retain the private inbox notice and suppress its push');
  await loans.doc('a').update({ dueAt });
  assert.equal((await run()).created, 0, 'a corrected deadline cannot replay a deleted or read receipt');
});

test('a library watch provider failure cannot erase the inbox or repeat an uncertain push', async () => {
  const seed = db.batch();
  seed.set(db.doc('users/alice/settings/notifications'), { libraryDueWatch: true });
  seed.set(db.doc('schools/pu/members/alice'), { role: 'student', status: 'active' });
  seed.set(db.doc('schools/pu/libraryLoans/loan'), { userId: 'alice', status: 'active',
    dueAt: Timestamp.fromMillis(now.getTime() + 86400000) });
  await seed.commit();
  let attempts = 0;
  const run = () => runLibraryDueWatch({ db, now: () => now.getTime(), sendPushToUser: async () => {
    attempts++;
    throw new Error('provider timeout');
  } });
  await assert.rejects(run, /1 push attempts failed/);
  await run();
  assert.equal(attempts, 1);
  assert.equal((await db.collectionGroup('notifications').get()).size, 1);
});


test('a failed library watch transaction resumes the same page and rechecks the source after discovery', async () => {
  const loans = db.collection('schools/pu/libraryLoans');
  const prefs = db.doc('users/alice/settings/notifications');
  const seed = db.batch();
  seed.set(prefs, { libraryDueWatch: true });
  seed.set(db.doc('schools/pu/members/alice'), { status: 'active' });
  const loan = { userId: 'alice', status: 'borrowed', dueAt: Timestamp.fromMillis(now.getTime() + 3600000) };
  for (const id of ['a', 'b', 'c']) seed.set(loans.doc(id), loan);
  await seed.commit();
  const push = async () => ({ accepted: 1 });
  const run = (store = db) => runLibraryDueWatch({ db: store, sendPushToUser: push,
    now: () => now.getTime(), pageSize: 1, maxPages: 1 });
  const beforeFirstTransaction = (work) => {
    let first = true;
    return { doc: db.doc.bind(db), collectionGroup: db.collectionGroup.bind(db), collection: db.collection.bind(db),
      runTransaction: async (operation) => {
        if (first) { first = false; await work(); }
        return db.runTransaction(operation);
      } };
  };
  assert.equal((await run()).created, 1);
  await assert.rejects(run(beforeFirstTransaction(() => { throw new Error('transient database failure'); })),
    /1 source transactions failed/);
  assert.equal((await db.doc('_flyRuntime/libraryDueWatch').get()).get('cursor.path'), loans.doc('a').path);
  assert.equal((await run()).created, 1);
  assert.equal((await run(beforeFirstTransaction(() => loans.doc('c').update({ status: 'returned' })))).created, 0);
  assert.deepEqual((await db.collectionGroup('notifications').get()).docs.map(doc => doc.get('data.loanId')).sort(),
    ['a', 'b']);
});


test('a watched school announcement highlights its single private receipt without changing audience or push', async () => {
  const school = db.collection('schools').doc('tw-pu');
  const announcement = school.collection('announcements').doc('award');
  const seed = db.batch();
  seed.set(announcement, { schoolId: 'tw-pu', title: '教職員申請開放', audience: 'staff', visible: true,
    body: '公告內容'.repeat(36) + 'Ｄｅｓｉｇｎ Award 申請資訊' });
  for (const [uid, role] of [['alice', 'teacher'], ['bob', 'staff'], ['carol', 'student']]) {
    seed.set(db.doc('users/' + uid), { schoolId: 'tw-pu', status: 'active' });
    seed.set(school.collection('members').doc(uid), { role, status: 'active' });
    // A saved topic on another campus cannot personalize this receipt.
    const settings = uid === 'bob' ? 'announcementTopics_fcu' : 'announcementTopics_pu';
    seed.set(db.doc('users/' + uid + '/settings/' + settings), { topics: ['design award'] });
  }
  await seed.commit();
  const pushed = [];
  let retry = true;
  const publish = createSchoolAnnouncementNotifyHandler({
    db, log: { error() {} },
    sendPushToMultipleUsers: async (uids, note, data) => {
      pushed.push({ uids, note, data });
      if (retry) throw new Error('temporary transport error');
      return uids.map(uid => ({ uid, accepted: 1 }));
    },
  });
  const event = { params: { schoolId: 'tw-pu', announcementId: announcement.id }, data: await announcement.get() };
  await assert.rejects(publish(event), /temporary transport error/);
  const inbox = db.collectionGroup('notifications');
  const documents = await inbox.get();
  assert.equal(documents.size, 2);
  const alice = documents.docs.find(doc => doc.ref.parent.parent.id === 'alice');
  const bob = documents.docs.find(doc => doc.ref.parent.parent.id === 'bob');
  assert.equal(alice.get('title'), 'nuni 留意的校園公告');
  assert.equal(bob.get('title'), '📢 校園公告');
  assert.equal(alice.get('body'), bob.get('body'));
  assert.ok(!alice.get('body').includes('Award'), 'the match may occur after the 120-character preview');
  assert.equal(bob.get('data.assistantWatch'), undefined);
  assert.deepEqual(alice.get('data'), { ...bob.get('data'), assistantWatch: 'announcement-topic' });
  assert.deepEqual(pushed[0].uids.sort(), ['alice', 'bob']);
  assert.deepEqual(pushed[0].note, { title: '📢 校園公告', body: bob.get('body') });
  assert.deepEqual(pushed[0].data, { type: 'announcement', announcementId: 'award', schoolId: 'tw-pu',
    channel: 'announcements' });
  await alice.ref.update({ read: true });
  await db.doc('users/alice/settings/announcementTopics_pu').delete();
  retry = false;
  await publish(event);
  assert.equal((await inbox.get()).size, 2);
  const replay = await alice.ref.get();
  assert.equal(replay.get('read'), true);
  assert.equal(replay.get('title'), alice.get('title'));
  assert.equal(replay.get('data.assistantWatch'), 'announcement-topic');
  assert.ok(replay.get('createdAt').isEqual(alice.get('createdAt')));
});

test('offline lecture watch upgrades exactly one receipt and routes a generic push through the provider', async () => {
  const { runLectureWatch, indexLectureAnnouncement } = require('./lectureWatch');
  const { hashEventKey } = require('./lib/coherenceNotify');
  const clock = Date.parse('2026-12-05T04:00:00Z');
  const watch = userRef.collection('lectureWatches').doc('pu');
  const settings = userRef.collection('settings').doc('announcementTopics_pu');
  const announcement = db.doc('schools/pu/announcements/real-lecture');
  const ordinary = userRef.collection('notifications').doc(hashEventKey('school_announcement__pu__real-lecture'));
  const source = { schoolId: 'pu', title: '設計系講座', visible: true, audience: 'student',
    body: '公共設計。講座時間：2026/12/9 14:00–15:00', publishedAt: Timestamp.fromMillis(clock) };
  const projection = { fromDate: '2026-12-02', throughDate: '2026-12-16', days: { '2026-12-09': [840,900] } };
  const rule = { version: 1, enabled: true, schoolId: 'pu', weekday: 3, startMinute: 720, endMinute: 1080,
    sourceId: 'device-1', availability: projection, updatedAt: Timestamp.fromMillis(clock - 4 * 86400000) };
  const seed = db.batch();
  seed.set(announcement, source);
  seed.set(ordinary, { title: '📢 校園公告', type: 'announcement', read: true, body: source.title,
    readAt: Timestamp.fromMillis(clock - 1), createdAt: Timestamp.fromMillis(clock - 2), schoolId: 'pu' });
  seed.set(watch, { ...rule, availability: { ...projection, days: { '2026-12-09': [840,870] } } });
  seed.set(settings, { topics: ['公共設計'] });
  seed.set(db.doc('schools/pu/members/alice'), { role: 'student', status: 'active' });
  seed.set(db.doc('schools/pu/announcements/staff'), { ...source, audience: 'staff' });
  seed.set(db.doc('schools/pu/announcements/no-occurrence'), { ...source, body: '公共設計。報名截止：2026/12/9 14:00–15:00' });
  seed.set(db.doc('schools/pu/announcements/wrong-topic'), { ...source, body: '其他主題。講座時間：2026/12/9 14:00–15:00' });
  seed.set(db.doc('schools/pu/announcements/hidden'), { ...source, visible: false });
  seed.set(db.doc('schools/other/announcements/other-school'), { ...source, schoolId: 'other' });
  seed.set(db.doc('users/alice/schools/pu/announcements/forged'), source);
  await seed.commit();
  const pushes = [];
  const { sendPushToUser } = createNotificationService({ db, now: () => new Date(clock),
    fetch: async (_url, options) => {
      pushes.push(...JSON.parse(options.body));
      return ok([{ status: 'ok', id: 'lecture-ticket' }]);
    } });
  const run = (options = {}) => runLectureWatch({ db, sendPushToUser, now: () => clock, ...options });
  assert.equal((await run()).created, 0, 'even a partial schedule conflict must suppress delivery');
  assert.equal((await ordinary.get()).get('read'), true);
  await watch.set(rule); // Calendar changed after publication, while the announcement still exists.
  await Promise.all([run(), run()]);
  const receipt = await ordinary.get();
  assert.deepEqual(receipt.get('data'), { type: 'announcement', channel: 'announcements', schoolId: 'pu',
    announcementId: 'real-lecture', assistantWatch: 'free-lecture' });
  assert.equal(receipt.get('read'), false);
  assert.equal(receipt.get('body'), '設計系講座 · 2026/12/9 14:00–15:00（台灣時間）');
  assert.equal(receipt.get('readAt'), undefined);
  assert.equal((await userRef.collection('notifications').get()).size, 1);
  assert.equal(pushes.length, 1);
  assert.deepEqual(pushes[0].data, { type: 'announcement', channel: 'announcements',
    schoolId: 'pu', announcementId: 'real-lecture' });
  assert.ok(!JSON.stringify(pushes[0]).includes('公共設計'));
  const broadcast = createSchoolAnnouncementNotifyHandler({ db, sendPushToMultipleUsers: async ids => ids.map(uid => ({ uid, accepted: 1 })) });
  await ordinary.update({ read: true });
  await broadcast({ params: { schoolId: 'pu', announcementId: announcement.id }, data: await announcement.get() });
  await run();
  assert.equal((await ordinary.get()).get('read'), true);
  assert.equal((await ordinary.get()).get('data.assistantWatch'), 'free-lecture');
  await ordinary.delete();
  assert.equal((await run()).created, 0);
  assert.equal((await ordinary.get()).exists, false);
  assert.equal(pushes.length, 1);
  // A separately scheduled occurrence of the same lecture can match again, only on a verified date.
  await announcement.update({ startsAt: Timestamp.fromDate(new Date('2026-12-16T06:00:00Z')),
    endsAt: Timestamp.fromDate(new Date('2026-12-16T07:00:00Z')) });
  await indexLectureAnnouncement(db, announcement);
  assert.equal((await run()).created, 0);
  await watch.update({ 'availability.days.2026-12-16': [840,900] });
  assert.equal((await run()).created, 1);
  assert.equal(pushes.length, 2);
});

test('lecture push retries a pre-provider read failure and rechecks quiet hours and revocation', async () => {
  const { runLectureWatch } = require('./lectureWatch');
  let clock = Date.parse('2026-12-05T04:00:00Z');
  const watch = userRef.collection('lectureWatches').doc('pu');
  const seed = db.batch();
  seed.set(db.doc('schools/pu/members/alice'), { role: 'student', status: 'active' });
  seed.set(userRef.collection('settings').doc('notifications'), { quietHoursEnabled: true, quietHoursStart: '11:00', quietHoursEnd: '13:00' });
  seed.set(userRef.collection('settings').doc('announcementTopics_pu'), { topics: ['公共設計'] });
  seed.set(watch, { version: 1, enabled: true, schoolId: 'pu', weekday: 3, startMinute: 720, endMinute: 1080,
    sourceId: 'phone', updatedAt: Timestamp.fromMillis(clock), availability: { fromDate: '2026-12-05',
      throughDate: '2026-12-09', days: { '2026-12-09': [720,1080] } } });
  seed.set(db.doc('schools/pu/announcements/quiet'), { schoolId: 'pu', title: '公共設計講座',
    startsAt: Timestamp.fromDate(new Date('2026-12-09T06:00:00Z')), endsAt: Timestamp.fromDate(new Date('2026-12-09T07:00:00Z')) });
  await seed.commit();
  let providers = 0;
  const { sendPushToUser } = createNotificationService({ db, now: () => new Date(clock),
    fetch: async () => { providers++; return ok([{ status: 'ok', id: 'quiet-ticket' }]); } });
  const run = () => runLectureWatch({ db, sendPushToUser, now: () => clock });
  const failedProfileRead = { get: async () => { throw new Error('recipient store temporarily unavailable'); } };
  const unavailable = createNotificationService({
    db: { collection: () => ({ doc: () => failedProfileRead }) },
    fetch: async () => { throw new Error('should not contact provider'); },
  });
  await assert.rejects(runLectureWatch({ db, sendPushToUser: unavailable.sendPushToUser, now: () => clock }),
    /recipient store temporarily unavailable/);
  const ledger = (await userRef.collection('lectureWatchReceipts').get()).docs[0];
  assert.equal(ledger.get('state'),'pending');
  clock += 15 * 60 * 1000;
  await run();
  const deferred = await ledger.ref.get();
  assert.equal(deferred.get('state'), 'pending');
  assert.equal(deferred.get('nextPushAt').toMillis(), clock + 15 * 60 * 1000);
  await watch.delete();
  clock += 2 * 60 * 60 * 1000;
  await run();
  assert.equal((await ledger.ref.get()).get('state'), 'cancelled');
  assert.equal(providers, 0);
});

test('bounded backfill and delivery scans progress through older sources and recheck after topic changes', async () => {
  const { runLectureWatch } = require('./lectureWatch');
  const clock = Date.parse('2026-12-05T04:00:00Z');
  const time = hour => Timestamp.fromDate(new Date('2026-12-09T' + hour + ':00:00+08:00'));
  const seed = db.batch();
  seed.set(db.doc('schools/pu/members/alice'), { status: 'active', role: 'student' });
  const settings = userRef.collection('settings').doc('announcementTopics_pu');
  seed.set(settings, { topics: ['尚未符合'] });
  seed.set(userRef.collection('lectureWatches').doc('pu'), { version: 1, enabled: true, schoolId: 'pu',
    sourceId: 'laptop', weekday: 3, startMinute: 720, endMinute: 1080, updatedAt: Timestamp.fromMillis(clock),
    availability: { fromDate: '2026-12-05', throughDate: '2026-12-09', days: { '2026-12-09': [720,1080] } } });
  for (const [id, hour] of [['a','13'], ['b','14'], ['c','15']]) {
    seed.set(db.doc('schools/pu/announcements/' + id), { schoolId: 'pu', title: '海報設計講座',
      startsAt: time(hour), endsAt: time(String(Number(hour) + 1)) });
  }
  await seed.commit();
  const pushes = [];
  const run = () => runLectureWatch({ db, sendPushToUser: async (_uid, _note, data) => {
    pushes.push(data.announcementId); return { accepted: 1 };
  }, now: () => clock, sourcePage: 1, watchPage: 1, candidatePage: 1, pushPage: 1, maxPages: 1 });
  for (let n = 0; n < 6; n++) await run();
  assert.equal((await db.doc('_flyRuntime/lectureSourceBackfill').get()).get('done'), true);
  assert.equal(pushes.length, 0);
  await settings.set({ topics: ['海報設計'] });
  for (let n = 0; n < 14; n++) await run();
  assert.deepEqual(pushes.sort(), ['a','b','c']);
});

test('tomorrow watch reads live course sources in both due formats and deduplicates both scheduler orders', async () => {
  const { runAssignmentDueWatch, reserveLegacyDuePush } = require('./assignmentDueWatch');
  // 22:00 in Taipei. An assignment 25 hours away is tomorrow, one hour away is still today.
  const clock = Date.parse('2026-12-05T14:00:00Z');
  const stamp = (v) => Timestamp.fromDate(new Date(v));
  const makeWatch = () => ({
    version: 1,
    enabled: true,
    kind: 'unsubmitted-due-tomorrow',
    schoolId: 'pu',
    updatedAt: Timestamp.fromMillis(clock),
  });
  const course = db.doc('groups/design');
  const set = db.batch();
  set.set(course, { type: 'course', schoolId: 'pu', name: '設計' });
  for (const [uid, role, watched] of [
    ['alice', 'student', true],
    ['bob', 'member', false],
    ['ta', 'assistant', true],
    ['aud', 'auditor', false],
    ['closed', 'student', true],
  ]) {
    set.set(db.doc('users/' + uid), {
      status: uid === 'closed' ? 'disabled' : 'active',
      schoolId: 'pu',
    });
    set.set(db.doc('schools/pu/members/' + uid), { status: 'active', role: 'student' });
    set.set(course.collection('members').doc(uid), { status: 'active', role });
    if (watched) set.set(db.doc('users/' + uid + '/assignmentWatches/pu'), makeWatch());
  }
  const rows = {
    midnight: stamp('2026-12-05T16:00:00Z'),
    'late-tomorrow': '2026-12-06T15:00:00Z',
    today: stamp('2026-12-05T15:00:00Z'),
    'day-after': '2026-12-07T00:00:00+08:00',
    submitted: '2026-12-06T17:00:00+08:00',
    'draft-assignment': '2026-12-06T17:00:00+08:00',
    quiz: '2026-12-06T17:00:00+08:00',
    'unknown-submission': '2026-12-06T17:00:00+08:00',
    'bad-date': '2026-11-36T12:00:00Z',
  };
  const refs = {};
  for (const [id, dueAt] of Object.entries(rows)) {
    refs[id] = course.collection('assignments').doc(id);
    set.set(refs[id], {
      title: '作業-' + id,
      published: id !== 'draft-assignment',
      groupId: course.id,
      schoolId: 'pu',
      type: id === 'quiz' ? 'quiz' : 'assignment',
      dueAt,
      dueReminderSent: false,
      allowLateSubmission: true,
    });
  }
  set.set(refs.submitted.collection('submissions').doc('alice'), {
    userId: 'alice',
    status: 'submitted',
    submittedAt: stamp('2026-12-02T03:00:00Z'),
  });
  set.set(refs['unknown-submission'].collection('submissions').doc('alice'), {
    studentId: 'another',
    status: 'draft',
    userId: 'alice',
  });
  set.set(db.doc('assignments/legacy'), {
    dueAt: rows.midnight,
    groupId: course.id,
    title: '舊鏡像',
    published: true,
  });
  set.set(db.doc('users/alice/schools/pu/assignments/forged'), {
    dueAt: rows.midnight,
    groupId: course.id,
    title: '冒用',
    published: true,
  });
  await set.commit();
  const pushed = [];
  const service = createNotificationService({
    db,
    now: () => new Date(clock),
    fetch: async (_url, init) => {
      const jobs = JSON.parse(init.body);
      pushed.push(...jobs);
      return ok(
        jobs.map((_job, i) => ({
          status: 'ok',
          id: 'assignment-ticket-' + pushed.length + '-' + i,
        })),
      );
    },
  });
  const run = () =>
    runAssignmentDueWatch({
      db,
      sendPushToUser: service.sendPushToUser,
      now: () => clock,
      assignmentPage: 3,
      memberPage: 2,
      maxRosterPages: 2,
      maxRounds: 1,
    });
  const legacy = (uid, ref, due) => reserveLegacyDuePush(db, ref, uid, due, () => clock);
  assert.equal(await legacy('alice', refs.midnight, rows.midnight.toMillis()), false);
  assert.equal(
    await legacy('alice', refs.submitted, Date.parse(rows.submitted)),
    false,
    'receipt uses canonical doc ID, no studentId needed',
  );
  assert.equal(await legacy('bob', refs.midnight, rows.midnight.toMillis()), true);
  // An opt-in concurrent with the hourly path must never cause a second provider attempt.
  await db.doc('users/bob/assignmentWatches/pu').set(makeWatch());
  await Promise.all([run(), run()]);
  for (let page = 0; page < 35; page++) await run();
  const inbox = await userRef.collection('notifications').get();
  assert.deepEqual(inbox.docs.map((d) => d.get('data.assignmentId')).sort(), [
    'late-tomorrow',
    'midnight',
  ]);
  assert.ok(
    inbox.docs.every(
      (d) =>
        d.get('type') === 'assignment' &&
        d.get('data.groupId') === 'design' &&
        d.get('data.assistantWatch') === 'assignment-due-tomorrow' &&
        d.get('schoolId') === 'pu',
    ),
  );
  assert.equal(pushed.length, 2);
  assert.ok(
    pushed.every(
      (p) =>
        Object.keys(p.data).length === 1 && p.data.type === 'inbox' && !p.body.includes('作業-'),
    ),
  );
  assert.equal(
    await legacy('alice', refs['late-tomorrow'], Date.parse(rows['late-tomorrow'])),
    false,
  );
  const first = inbox.docs.find((d) => d.get('data.assignmentId') === 'midnight');
  await first.ref.delete();
  await run();
  assert.equal((await first.ref.get()).exists, false);
  assert.equal(
    (await db.collection('users/bob/notifications').get()).docs.some(
      (d) => d.get('data.assignmentId') === 'midnight',
    ),
    true,
  );
  assert.equal((await db.collection('users/ta/notifications').get()).empty, true);
  assert.equal((await db.collection('users/closed/notifications').get()).empty, true);
});

test('pending assignment push rechecks hand-in, deadline, school membership and rule independently', async () => {
  const { runAssignmentDueWatch } = require('./assignmentDueWatch');
  let clock = Date.parse('2026-12-05T04:00:00Z');
  const set = db.batch(),
    course = db.doc('groups/course');
  set.set(course, { type: 'course', schoolId: 'tw-pu' });
  for (const uid of ['hand-in', 'moved', 'revoked', 'stopped', 'eligible']) {
    set.set(db.doc('users/' + uid), { status: 'active' });
    set.set(db.doc('schools/tw-pu/members/' + uid), { status: 'active', role: 'student' });
    set.set(course.collection('members').doc(uid), { status: 'active', role: 'member' });
    set.set(db.doc('users/' + uid + '/assignmentWatches/pu'), {
      version: 1,
      enabled: true,
      schoolId: 'pu',
      kind: 'unsubmitted-due-tomorrow',
      updatedAt: Timestamp.fromMillis(clock),
    });
  }
  const assignment = course.collection('assignments').doc('one');
  set.set(assignment, { title: '期末報告', dueAt: '2026-12-06T20:00:00+08:00', published: true });
  await set.commit();
  const delivered = [];
  let quiet = true;
  const run = () =>
    runAssignmentDueWatch({
      db,
      now: () => clock,
      sendPushToUser: async (uid) => {
        if (quiet) return { status: 'skipped', reason: 'quiet_hours' };
        delivered.push(uid);
        return { status: 'accepted', accepted: 1 };
      },
    });
  assert.equal((await run()).created, 5);
  const changes = db.batch();
  changes.set(assignment.collection('submissions').doc('hand-in'), {
    userId: 'hand-in',
    submittedAt: Timestamp.fromMillis(clock),
    status: 'submitted',
  });
  changes.update(db.doc('schools/tw-pu/members/revoked'), { status: 'inactive' });
  changes.delete(db.doc('users/stopped/assignmentWatches/pu'));
  changes.update(course.collection('members').doc('moved'), { status: 'inactive' });
  await changes.commit();
  quiet = false;
  clock += 3600000;
  await run();
  assert.deepEqual(delivered, ['eligible']);
  await assignment.update({ dueAt: '2026-12-06T21:30:00+08:00' });
  assert.equal((await run()).created, 1);
  assert.deepEqual(delivered, ['eligible', 'eligible']);
});

test('two lecture rules share a receipt, retain independent cursors, and a pending push can use a surviving sibling', async () => {
  const { runLectureWatch } = require('./lectureWatch');
  let clock = Date.parse('2026-12-05T04:00:00Z');
  const base = {
    version: 1,
    enabled: true,
    schoolId: 'pu',
    sourceId: 'phone',
    weekday: 3,
    startMinute: 720,
    endMinute: 1080,
    updatedAt: Timestamp.fromMillis(clock),
    availability: {
      fromDate: '2026-12-05',
      throughDate: '2026-12-09',
      days: { '2026-12-09': [720, 1080] },
    },
  };
  const watches = userRef.collection('lectureWatches'),
    old = watches.doc('pu'),
    other = watches.doc('pu~abcdefgh');
  const set = db.batch();
  set.set(db.doc('schools/pu/members/alice'), { role: 'student', status: 'active' });
  set.set(userRef.collection('settings').doc('announcementTopics_pu'), { topics: ['設計'] });
  set.set(old, base);
  set.set(other, { ...base, sourceId: 'web' });
  set.set(db.doc('schools/pu/announcements/lecture'), {
    title: '設計講座',
    body: '講座時間：2026/12/9 14:00–15:00',
  });
  await set.commit();
  let quiet = true;
  const sends = [];
  const run = () =>
    runLectureWatch({
      db,
      now: () => clock,
      candidatePage: 1,
      sendPushToUser: async (uid) => {
        if (quiet) return { status: 'skipped', reason: 'quiet_hours' };
        sends.push(uid);
        return { accepted: 1 };
      },
    });
  assert.equal((await run()).created, 1);
  assert.equal((await userRef.collection('notifications').get()).size, 1);
  assert.deepEqual(
    (await userRef.collection('lectureWatchProgress').get()).docs.map((d) => d.id).sort(),
    ['pu', 'pu~abcdefgh'],
  );
  const ledger = (await userRef.collection('lectureWatchReceipts').get()).docs[0];
  assert.ok(['pu', 'pu~abcdefgh'].includes(ledger.get('ruleId')));
  // Earlier worker versions wrote no originating rule ID, so exercise fallback from a deleted legacy rule.
  await ledger.ref.update({ ruleId: require('firebase-admin/firestore').FieldValue.delete() });
  await old.delete();
  clock += 3600000;
  quiet = false;
  await run();
  await run();
  assert.deepEqual(sends, ['alice']);
  assert.equal((await other.get()).get('sourceId'), 'web');
});

test('bounded assignment scan reaches later ISO pages, and Taipei midnight discards the previous day cursor', async () => {
  const { runAssignmentDueWatch } = require('./assignmentDueWatch');
  let clock = Date.parse('2026-12-05T15:59:59Z');
  const group = db.doc('groups/time-zone'),
    seed = db.batch();
  seed.set(group, { type: 'course', schoolId: 'pu' });
  seed.set(group.collection('members').doc('alice'), { role: 'student', status: 'active' });
  seed.set(db.doc('schools/pu/members/alice'), { status: 'active' });
  seed.set(userRef.collection('assignmentWatches').doc('pu'), {
    version: 1,
    enabled: true,
    kind: 'unsubmitted-due-tomorrow',
    schoolId: 'pu',
    updatedAt: Timestamp.fromMillis(clock),
  });
  for (let i = 0; i < 12; i++)
    seed.set(group.collection('assignments').doc('wide-' + i), {
      title: '今天先排除',
      published: true,
      dueAt: '2026-12-05T07:00:00Z',
    });
  const add = (id, dueAt) =>
    seed.set(group.collection('assignments').doc(id), { title: id, published: true, dueAt });
  add('first-day', '2026-12-06T00:00:01+08:00');
  add('second-day', Timestamp.fromDate(new Date('2026-12-07T00:00:01+08:00')));
  add('second-day-iso', '2026-12-07T12:00:01+08:00');
  await seed.commit();
  const sendPushToUser = async () => ({ accepted: 1 });
  const run = (opts = {}) =>
    runAssignmentDueWatch({
      db,
      sendPushToUser,
      now: () => clock,
      assignmentPage: 2,
      memberPage: 2,
      ...opts,
    });
  assert.equal((await run()).created, 1);
  // Leave a persisted cursor late in the old day's group scan.
  await run({ maxRounds: 2 });
  assert.ok((await db.doc('_flyRuntime/assignmentDue_iso').get()).get('cursor'));
  clock += 1000;
  assert.equal((await run()).created, 2);
  assert.deepEqual(
    (await userRef.collection('notifications').get()).docs
      .map((d) => d.get('data.assignmentId'))
      .sort(),
    ['first-day', 'second-day', 'second-day-iso'],
  );
});

test('historical auto-ID hand-ins suppress only their owner and old no-date markers do not suppress a renewed due date', async () => {
  const { runAssignmentDueWatch, reserveLegacyDuePush } = require('./assignmentDueWatch');
  const clock = Date.parse('2026-12-05T12:00:00Z');
  const tomorrow = Timestamp.fromDate(new Date('2026-12-06T02:00:00Z'));
  const group = db.doc('groups/legacy-forms'),
    work = group.collection('assignments').doc('one'),
    s = db.batch();
  s.set(group, { type: 'course', schoolId: 'pu' });
  s.set(work, { title: '個人練習', published: true, dueAt: tomorrow, dueReminderSent: true });
  for (const name of ['studentId', 'uid', 'userId', 'uncertain', 'eligible']) {
    s.set(db.doc('users/' + name), { status: 'active' });
    s.set(db.doc('schools/pu/members/' + name), { status: 'active' });
    s.set(group.collection('members').doc(name), { status: 'active', role: 'student' });
    s.set(db.doc('users/' + name + '/assignmentWatches/pu'), {
      version: 1,
      enabled: true,
      schoolId: 'pu',
      kind: 'unsubmitted-due-tomorrow',
      updatedAt: Timestamp.fromMillis(clock),
    });
    if (['studentId', 'uid', 'userId'].includes(name))
      s.set(work.collection('submissions').doc('auto-' + name), {
        [name]: name,
        submittedAt: Timestamp.fromMillis(clock),
        status: 'submitted',
      });
  }
  for (let i = 0; i < 8; i++)
    s.set(work.collection('submissions').doc('draft' + i), {
      status: 'draft',
      userId: 'uncertain',
    });
  await s.commit();
  const sent = [];
  const run = () =>
    runAssignmentDueWatch({
      db,
      now: () => clock,
      sendPushToUser: async (uid) => {
        sent.push(uid);
        return { accepted: 1 };
      },
    });
  assert.equal((await run()).created, 1);
  assert.deepEqual(sent, ['eligible']);
  assert.equal(
    await reserveLegacyDuePush(db, work, 'studentId', tomorrow.toMillis(), () => clock),
    false,
  );
  await work.update({ dueAt: Timestamp.fromMillis(tomorrow.toMillis() + 1800000) });
  assert.equal((await run()).created, 1);
  assert.deepEqual(sent, ['eligible', 'eligible']);
});

test('one legacy reservation failure cannot swallow another recipient, and an opted-in quiz stays on its legacy route', async () => {
  const { deliverLegacyRoster, runAssignmentDueWatch } = require('./assignmentDueWatch');
  const clock = Date.parse('2026-12-05T12:00:00Z'),
    due = Date.parse('2026-12-06T01:00:00Z');
  const group = db.doc('groups/legacy-quiz'),
    quiz = group.collection('assignments').doc('quiz');
  const batch = db.batch();
  batch.set(group, { type: 'course', schoolId: 'pu', name: '工程設計' });
  batch.set(quiz, {
    title: '小考',
    type: 'quiz',
    dueAt: Timestamp.fromMillis(due),
    published: true,
  });
  for (const uid of ['first', 'later']) {
    batch.set(db.doc('users/' + uid), { status: 'active' });
    batch.set(db.doc('schools/pu/members/' + uid), { status: 'active' });
    batch.set(group.collection('members').doc(uid), { status: 'active', role: 'student' });
    batch.set(db.doc('users/' + uid + '/assignmentWatches/pu'), {
      version: 1,
      enabled: true,
      schoolId: 'pu',
      kind: 'unsubmitted-due-tomorrow',
      updatedAt: Timestamp.fromMillis(clock),
    });
  }
  await batch.commit();
  let failed = false;
  const delivered = [];
  const sendPushToUser = async (uid, notification, data) => {
    assert.equal(data.type, 'assignment_due');
    assert.equal(data.assignmentId, 'quiz');
    assert.ok(notification.body.includes('小考'));
    delivered.push(uid);
    return { accepted: 1 };
  };
  const interrupted = {
    collection: db.collection.bind(db),
    doc: db.doc.bind(db),
    runTransaction: (fn) =>
      db.runTransaction((tx) =>
        fn(
          new Proxy(tx, {
            get(target, key) {
              if (key === 'get')
                return (ref) => {
                  if (!failed && ref.path?.startsWith('users/later/assignmentWatchReceipts/')) {
                    failed = true;
                    throw new Error('injected roster outage');
                  }
                  return target.get(ref);
                };
              const field = target[key];
              return typeof field === 'function' ? field.bind(target) : field;
            },
          }),
        ),
      ),
  };
  const send = (store) =>
    deliverLegacyRoster({
      db: store,
      sourceRef: quiz,
      memberUids: ['first', 'later'],
      dueAt: due,
      now: () => clock,
      sendPushToUser,
    });
  await assert.rejects(send(interrupted), /injected roster outage/);
  assert.deepEqual(delivered, ['first']);
  await send(db);
  await send(db);
  assert.deepEqual(delivered, ['first', 'later']);
  assert.equal((await runAssignmentDueWatch({ db, now: () => clock, sendPushToUser })).created, 0);
  assert.equal((await db.collectionGroup('notifications').get()).size, 0);
});

test('before-provider read outage requeues both assignment paths and recovery rechecks current hand-in', async () => {
  const { runAssignmentDueWatch, deliverLegacyRoster } = require('./assignmentDueWatch');
  const { isPushPreflightFailure } = require('./lib/notificationService');
  let clock = Date.parse('2026-12-05T04:00:00Z');
  const due = Date.parse('2026-12-06T03:00:00Z');
  const group = db.doc('groups/preflight'),
    work = group.collection('assignments').doc('one'),
    seed = db.batch();
  seed.set(group, { schoolId: 'pu', type: 'course' });
  seed.set(work, { title: '設計圖', dueAt: Timestamp.fromMillis(due), published: true });
  for (const uid of ['alice', 'late-submit']) {
    seed.set(db.doc('users/' + uid), { status: 'active' });
    seed.set(group.collection('members').doc(uid), { status: 'active', role: 'student' });
    seed.set(db.doc('schools/pu/members/' + uid), { status: 'active' });
  }
  seed.set(userRef.collection('assignmentWatches').doc('pu'), {
    version: 1,
    enabled: true,
    schoolId: 'pu',
    kind: 'unsubmitted-due-tomorrow',
    updatedAt: Timestamp.fromMillis(clock),
  });
  await seed.commit();
  let providerCalls = 0;
  const outage = createNotificationService({
    db: {
      collection: () => ({
        doc: () => ({
          get: async () => {
            throw new Error('injected Firestore read');
          },
        }),
      }),
    },
    fetch: async () => {
      providerCalls++;
      throw Error('unexpected network');
    },
  });
  const run = (sendPushToUser) => runAssignmentDueWatch({ db, now: () => clock, sendPushToUser });
  await assert.rejects(run(outage.sendPushToUser), isPushPreflightFailure);
  await assert.rejects(
    deliverLegacyRoster({
      db,
      sourceRef: work,
      dueAt: due,
      memberUids: ['late-submit'],
      now: () => clock,
      sendPushToUser: outage.sendPushToUser,
    }),
    isPushPreflightFailure,
  );
  const receipts = await db.collectionGroup('assignmentWatchReceipts').get();
  assert.deepEqual(receipts.docs.map((d) => d.get('state')).sort(), ['legacy-pending', 'pending']);
  assert.equal(providerCalls, 0);
  await work
    .collection('submissions')
    .doc('old-random-id')
    .set({ studentId: 'late-submit', submittedAt: Timestamp.fromMillis(clock) });
  clock += 16 * 60000;
  const delivered = [];
  await run(async (uid, _note, data) => {
    delivered.push({ uid, data });
    return { accepted: 1 };
  });
  assert.deepEqual(delivered, [{ uid: 'alice', data: { type: 'inbox' } }]);
  assert.equal(
    (await db.collection('users/late-submit/assignmentWatchReceipts').get()).docs[0].get('state'),
    'cancelled',
  );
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

test('the hourly reminder yields to a personal due-tomorrow rule, and its own claim stops a later duplicate push', async () => {
  const { runAssignmentDueWatch, watchCoversRecipient } = require('./assignmentDueWatch');
  const clock = now.getTime();
  await seedCourse(
    [
      ['alice', 'student'],
      ['bob', 'student'],
    ],
    // 00:30 Taipei tomorrow: inside both the next 24 hours and the personal rule's day.
    [['work', { dueAt: '2026-10-08T16:30:00.000Z' }]],
  );
  const watch = {
    version: 1,
    enabled: true,
    kind: 'unsubmitted-due-tomorrow',
    schoolId: 'pu',
    updatedAt: Timestamp.fromMillis(clock),
  };
  await db.doc('users/alice/assignmentWatches/pu').set(watch);
  const pushes = [];
  const sendPushToUser = async (uid, notification, data) => {
    pushes.push([uid, data.type]);
    return { accepted: 1 };
  };
  const handler = createAssignmentDueReminder({
    db,
    now: () => clock,
    sendPushToUser,
    isPersonallyWatched: (tx, ref, uid, dueAt) =>
      watchCoversRecipient(tx, db, ref, uid, dueAt, clock),
  });
  await handler();
  assert.deepEqual(pushes, [['bob', 'assignment_due']]);
  assert.equal((await db.collection('users/alice/notifications').get()).size, 0);

  // Bob later turns on the personal rule. The general reminder already told him once.
  await db.doc('users/bob/assignmentWatches/pu').set(watch);
  await runAssignmentDueWatch({ db, now: () => clock, sendPushToUser });
  assert.deepEqual(pushes.filter(([uid]) => uid === 'bob'), [['bob', 'assignment_due']]);
  await handler();
  assert.deepEqual(pushes.filter(([uid]) => uid === 'bob'), [['bob', 'assignment_due']]);
});
