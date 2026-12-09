'use strict';

const { Timestamp } = require('firebase-admin/firestore');
const { watchInboxAllowsPush } = require('./watchJobs');

function snap(fields, exists = true) {
  return {
    exists,
    get: (key) => fields[key],
  };
}

describe('watchInboxAllowsPush', () => {
  test('allows an unread existing receipt', () => {
    expect(watchInboxAllowsPush(snap({ read: false }))).toBe(true);
  });

  test('rejects a missing receipt', () => {
    expect(watchInboxAllowsPush(snap({}, false))).toBe(false);
  });

  test('rejects a receipt marked read', () => {
    expect(watchInboxAllowsPush(snap({ read: true }))).toBe(false);
  });

  test('rejects a receipt with readAt even when read is still false', () => {
    expect(
      watchInboxAllowsPush(snap({ read: false, readAt: Timestamp.fromMillis(1) })),
    ).toBe(false);
  });
});
