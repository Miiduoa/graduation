'use strict';

const { Timestamp } = require('firebase-admin/firestore');
const { hashEventKey } = require('./lib/coherenceNotify');
const { watchMemoryDb } = require('./testSupport/watchMemoryDb');
const { dispatch } = require('./lectureWatch');

const CLOCK = Date.parse('2026-12-05T04:00:00Z');
const START = Date.parse('2026-12-09T06:00:00Z');
const END = Date.parse('2026-12-09T07:00:00Z');

function seedLecture({ read = false, readAt = undefined } = {}) {
  const inboxId = hashEventKey('school_announcement__pu__quiet');
  const ledgerId = hashEventKey(JSON.stringify(['pu', 'quiet', START, END]));
  const inbox = {
    type: 'announcement',
    read,
    title: 'nuni 找到符合你空檔的講座',
  };
  if (readAt !== undefined) inbox.readAt = readAt;
  const docs = {
    'users/alice': { status: 'active', schoolId: 'pu' },
    'schools/pu/members/alice': { role: 'student', status: 'active' },
    'users/alice/settings/announcementTopics_pu': { topics: ['公共設計'] },
    'users/alice/settings/notifications': { enabled: true, announcements: true },
    'users/alice/lectureWatches/pu': {
      version: 1,
      enabled: true,
      schoolId: 'pu',
      weekday: 3,
      startMinute: 720,
      endMinute: 1080,
      sourceId: 'phone',
      updatedAt: Timestamp.fromMillis(CLOCK),
      availability: {
        fromDate: '2026-12-05',
        throughDate: '2026-12-09',
        days: { '2026-12-09': [720, 1080] },
      },
    },
    'schools/pu/announcements/quiet': {
      schoolId: 'pu',
      title: '公共設計講座',
      startsAt: Timestamp.fromMillis(START),
      endsAt: Timestamp.fromMillis(END),
    },
    [`users/alice/notifications/${inboxId}`]: inbox,
    [`users/alice/lectureWatchReceipts/${ledgerId}`]: {
      schoolId: 'pu',
      announcementId: 'quiet',
      ruleId: 'pu',
      startAt: Timestamp.fromMillis(START),
      endAt: Timestamp.fromMillis(END),
      nextPushAt: Timestamp.fromMillis(CLOCK),
      state: 'pending',
    },
  };
  return { docs, ledgerId };
}

describe('lecture deferred push', () => {
  test('cancels a quiet-hours retry after the inbox receipt is read', async () => {
    const { docs, ledgerId } = seedLecture({ read: true });
    const db = watchMemoryDb(docs);
    const sendPushToUser = jest.fn();
    await dispatch(
      db,
      { ref: db.doc(`users/alice/lectureWatchReceipts/${ledgerId}`) },
      sendPushToUser,
      () => CLOCK,
    );
    expect(sendPushToUser).not.toHaveBeenCalled();
    expect(db.docs.get(`users/alice/lectureWatchReceipts/${ledgerId}`).state).toBe('cancelled');
  });

  test('cancels a quiet-hours retry when readAt is set', async () => {
    const { docs, ledgerId } = seedLecture({
      read: false,
      readAt: Timestamp.fromMillis(CLOCK + 1),
    });
    const db = watchMemoryDb(docs);
    const sendPushToUser = jest.fn();
    await dispatch(
      db,
      { ref: db.doc(`users/alice/lectureWatchReceipts/${ledgerId}`) },
      sendPushToUser,
      () => CLOCK,
    );
    expect(sendPushToUser).not.toHaveBeenCalled();
    expect(db.docs.get(`users/alice/lectureWatchReceipts/${ledgerId}`).state).toBe('cancelled');
  });

  test('sends while the inbox receipt is still unread', async () => {
    const { docs, ledgerId } = seedLecture();
    const db = watchMemoryDb(docs);
    const sendPushToUser = jest.fn(async () => ({ accepted: 1 }));
    await dispatch(
      db,
      { ref: db.doc(`users/alice/lectureWatchReceipts/${ledgerId}`) },
      sendPushToUser,
      () => CLOCK,
    );
    expect(sendPushToUser).toHaveBeenCalledTimes(1);
    expect(db.docs.get(`users/alice/lectureWatchReceipts/${ledgerId}`).state).toBe('accepted');
  });
});
