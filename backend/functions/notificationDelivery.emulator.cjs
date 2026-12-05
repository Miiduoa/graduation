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
  seed.set(db.doc('schools/pu/members/staff'), { role: 'staff' });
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
  await member.set({ status: 'revoked' });
  assert.equal((await run()).created, 0);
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
  seed.set(db.doc('schools/pu/members/alice'), { role: 'student' });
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

test('quiet-hour lecture push rechecks revocation before contacting a provider', async () => {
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
  assert.equal((await run()).created, 1);
  const ledger = (await userRef.collection('lectureWatchReceipts').get()).docs[0];
  assert.equal(ledger.get('state'),'pending');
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
