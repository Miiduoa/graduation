'use strict';

const { Timestamp } = require('firebase-admin/firestore');
const { hashEventKey } = require('./lib/coherenceNotify');
const { watchMemoryDb } = require('./testSupport/watchMemoryDb');
const { dispatch, sourceOf, watchCoversRecipient } = require('./assignmentDueWatch');

const TOMORROW_CLOCK = Date.parse('2026-12-05T14:00:00Z');
const DUE_AT = Date.parse('2026-12-05T16:00:00Z');
const AFTER_MIDNIGHT = Date.parse('2026-12-05T16:30:00Z');
const DUE_ISO = '2026-12-05T16:00:00.000Z';

function assignmentSnap(data, id = 'essay') {
  return {
    ref: { path: 'groups/design/assignments/' + id },
    data: () => data,
  };
}

function liveAssignment(extra = {}) {
  return {
    title: '期末報告',
    published: true,
    type: 'assignment',
    groupId: 'design',
    schoolId: 'pu',
    dueAt: DUE_ISO,
    ...extra,
  };
}

function ledgerId() {
  return hashEventKey(JSON.stringify(['design', 'essay', DUE_AT]));
}

function seedPerson(docs, uid, { watch = true } = {}) {
  docs[`users/${uid}`] = { status: 'active', schoolId: 'pu' };
  docs[`schools/pu/members/${uid}`] = { status: 'active', role: 'student' };
  docs[`groups/design/members/${uid}`] = { status: 'active', role: 'student' };
  if (watch) {
    docs[`users/${uid}/assignmentWatches/pu`] = {
      version: 1,
      enabled: true,
      kind: 'unsubmitted-due-tomorrow',
      schoolId: 'pu',
      updatedAt: Timestamp.fromMillis(TOMORROW_CLOCK),
    };
  }
}

function seedCourse(extraAssignment = {}) {
  const docs = {
    'groups/design': { type: 'course', schoolId: 'pu', name: '設計' },
    'groups/design/assignments/essay': liveAssignment(extraAssignment),
  };
  seedPerson(docs, 'alice');
  return docs;
}

describe('assignment watch source visibility', () => {
  test('accepts a published live assignment', () => {
    const source = sourceOf(assignmentSnap(liveAssignment()), TOMORROW_CLOCK);
    expect(source).toEqual(
      expect.objectContaining({ groupId: 'design', assignmentId: 'essay', dueAt: DUE_AT }),
    );
  });

  test.each([
    ['canceledAt', { canceledAt: Timestamp.fromMillis(TOMORROW_CLOCK) }],
    ['deletedAt', { deletedAt: Timestamp.fromMillis(TOMORROW_CLOCK) }],
    ['canceled boolean', { canceled: true }],
    ['deleted boolean', { deleted: true }],
    ['future publishAt', { publishAt: Timestamp.fromMillis(TOMORROW_CLOCK + 60_000) }],
  ])('rejects published work marked %s', (_name, extra) => {
    expect(sourceOf(assignmentSnap(liveAssignment(extra)), TOMORROW_CLOCK)).toBeNull();
  });
});

describe('watchCoversRecipient', () => {
  test('still yields to a live personal rule during the tomorrow window', async () => {
    const db = watchMemoryDb(seedCourse());
    const covered = await db.runTransaction((tx) =>
      watchCoversRecipient(tx, db, db.doc('groups/design/assignments/essay'), 'alice', DUE_ISO, TOMORROW_CLOCK),
    );
    expect(covered).toBe(true);
  });

  test('after Taipei midnight a prior personal ledger still covers the recipient', async () => {
    const docs = seedCourse();
    docs[`users/alice/assignmentWatchReceipts/${ledgerId()}`] = {
      groupId: 'design',
      assignmentId: 'essay',
      dueAt: Timestamp.fromMillis(DUE_AT),
      conditionalCreated: true,
      state: 'accepted',
    };
    const db = watchMemoryDb(docs);
    const covered = await db.runTransaction((tx) =>
      watchCoversRecipient(tx, db, db.doc('groups/design/assignments/essay'), 'alice', DUE_ISO, AFTER_MIDNIGHT),
    );
    expect(covered).toBe(true);
  });

  test('after Taipei midnight a live rule without a personal delivery does not cover the hourly path', async () => {
    const db = watchMemoryDb(seedCourse());
    const covered = await db.runTransaction((tx) =>
      watchCoversRecipient(tx, db, db.doc('groups/design/assignments/essay'), 'alice', DUE_ISO, AFTER_MIDNIGHT),
    );
    expect(covered).toBe(false);
  });
});

describe('assignment deferred push', () => {
  function pendingLedger() {
    const id = ledgerId();
    const docs = seedCourse();
    docs[`users/alice/assignmentWatchReceipts/${id}`] = {
      groupId: 'design',
      assignmentId: 'essay',
      schoolId: 'pu',
      dueAt: Timestamp.fromMillis(DUE_AT),
      conditionalCreated: true,
      state: 'pending',
      nextPushAt: Timestamp.fromMillis(TOMORROW_CLOCK),
    };
    docs[`users/alice/notifications/assignment_due_${id}`] = {
      type: 'assignment',
      read: false,
      title: 'nuni 提醒你有作業明天截止',
    };
    return { docs, id };
  }

  test('cancels a deferred push after the inbox receipt is read', async () => {
    const { docs, id } = pendingLedger();
    docs[`users/alice/notifications/assignment_due_${id}`].read = true;
    const db = watchMemoryDb(docs);
    const sendPushToUser = jest.fn();
    await dispatch(db, db.doc(`users/alice/assignmentWatchReceipts/${id}`), sendPushToUser, () => TOMORROW_CLOCK);
    expect(sendPushToUser).not.toHaveBeenCalled();
    expect(db.docs.get(`users/alice/assignmentWatchReceipts/${id}`).state).toBe('cancelled');
  });

  test('sends a deferred push while the inbox receipt is unread', async () => {
    const { docs, id } = pendingLedger();
    const db = watchMemoryDb(docs);
    const sendPushToUser = jest.fn(async () => ({ accepted: 1 }));
    await dispatch(db, db.doc(`users/alice/assignmentWatchReceipts/${id}`), sendPushToUser, () => TOMORROW_CLOCK);
    expect(sendPushToUser).toHaveBeenCalledTimes(1);
    expect(db.docs.get(`users/alice/assignmentWatchReceipts/${id}`).state).toBe('accepted');
  });
});
