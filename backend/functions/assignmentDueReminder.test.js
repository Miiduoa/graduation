'use strict';

const { Timestamp } = require('firebase-admin/firestore');
const { assignmentVisible } = require('./assignmentDueReminder');

const now = Date.parse('2026-12-05T14:00:00Z');
const visible = {
  title: '作業',
  published: true,
  groupId: 'c1',
  schoolId: 'pu',
};

describe('assignmentVisible', () => {
  test('accepts a published assignment that is already open', () => {
    expect(
      assignmentVisible({ ...visible, opensAt: Timestamp.fromMillis(now - 1) }, 'c1', 'pu', now),
    ).toBe(true);
  });

  test.each([
    ['canceledAt', { canceledAt: Timestamp.fromMillis(now) }],
    ['cancelledAt', { cancelledAt: Timestamp.fromMillis(now) }],
    ['deletedAt', { deletedAt: Timestamp.fromMillis(now) }],
    ['archivedAt', { archivedAt: '2026-12-01T00:00:00Z' }],
    ['canceled boolean', { canceled: true }],
    ['cancelled boolean', { cancelled: true }],
    ['deleted boolean', { deleted: true }],
    ['isDeleted boolean', { isDeleted: true }],
    ['archived boolean', { archived: true }],
    ['unpublished', { published: false }],
    ['canceled status', { status: 'canceled' }],
    ['future opensAt', { opensAt: new Date(now + 15_000).toISOString() }],
    ['future publishAt', { publishAt: Timestamp.fromMillis(now + 1_000) }],
    ['invalid startAt', { startAt: 'invalid' }],
    ['group mismatch', { groupId: 'other' }],
    ['school mismatch', { schoolId: 'other' }],
  ])('rejects %s', (_name, extra) => {
    expect(assignmentVisible({ ...visible, ...extra }, 'c1', 'pu', now)).toBe(false);
  });
});
