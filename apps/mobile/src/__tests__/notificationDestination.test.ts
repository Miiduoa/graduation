/**
 * @jest-environment node
 */
import {
  isSafeDocumentId,
  resolveNotificationDestination,
  resolveNotificationRow,
} from '../utils/notificationDestination';
import type { Notification } from '../state/notifications';

describe('isSafeDocumentId', () => {
  test.each(['a', 'ann-1', 'peer_abc'])('accepts %s', (id) => {
    expect(isSafeDocumentId(id)).toBe(true);
  });
  test.each(['', '../x', 'a/b', '.', '..', 12, null])('rejects %s', (id) => {
    expect(isSafeDocumentId(id)).toBe(false);
  });
});

describe('resolveNotificationDestination', () => {
  test('announcement / event / group_post / message with valid ids', () => {
    expect(
      resolveNotificationDestination({
        data: { type: 'announcement', announcementId: 'a1' },
      }),
    ).toMatchObject({
      ok: true,
      mode: 'nested',
      tab: 'Today',
      screen: '公告詳情',
      params: { id: 'a1' },
    });
    expect(
      resolveNotificationDestination({ data: { type: 'event', eventId: 'e1' } }),
    ).toMatchObject({
      ok: true,
      screen: '活動詳情',
      params: { id: 'e1' },
    });
    expect(
      resolveNotificationDestination({
        data: { type: 'group_post', groupId: 'g1', postId: 'p1' },
      }),
    ).toMatchObject({
      ok: true,
      tab: '我的', nest: '訊息',
      screen: 'GroupPost',
      params: { groupId: 'g1', postId: 'p1' },
    });
    expect(
      resolveNotificationDestination({ data: { type: 'message', peerId: 'u2' } }),
    ).toMatchObject({
      ok: true,
      screen: 'Chat',
      params: { kind: 'dm', peerId: 'u2' },
    });
  });

  test('friend and group invite open FriendsManage', () => {
    for (const type of ['friend_request', 'friend_invite', 'friend_accepted', 'group_invite']) {
      expect(resolveNotificationDestination({ data: { type } })).toMatchObject({
        ok: true,
        screen: 'FriendsManage',
      });
    }
  });

  test('assignment/quiz use inboxTask (not grade)', () => {
    const dest = resolveNotificationDestination({
      id: 'n1',
      type: 'assignment',
      title: 'HW',
      data: { groupId: 'c1', assignmentId: 'a1' },
    });
    expect(dest).toMatchObject({
      ok: true,
      mode: 'inboxTask',
      task: { kind: 'assignment', groupId: 'c1', assignmentId: 'a1' },
    });
    expect(
      resolveNotificationDestination({
        id: 'q1',
        type: 'quiz',
        data: { groupId: 'c1', quizId: 'quiz-1', isQuiz: true },
      }),
    ).toMatchObject({
      ok: true,
      mode: 'inboxTask',
      task: { kind: 'quiz', groupId: 'c1' },
    });
  });

  test('real grade producer payload opens LearnStack Grades, not homework', () => {
    // backend/functions/firestoreTriggerHandlers.js sendPushToUser data
    const payload = {
      type: 'grade',
      gradeId: 'grade-doc-1',
      schoolId: 'pu',
      channel: 'grades',
    };
    expect(
      resolveNotificationDestination({ data: payload }, { schoolId: 'pu', role: 'student' }),
    ).toMatchObject({
      ok: true,
      mode: 'nested',
      tab: '學習',
      screen: 'Grades',
      params: { gradeId: 'grade-doc-1', schoolId: 'pu' },
    });
    expect(
      resolveNotificationDestination({ data: payload }, { schoolId: 'nthu', role: 'student' }),
    ).toMatchObject({ ok: false, code: 'school_mismatch' });
    expect(
      resolveNotificationDestination({ data: payload }, { role: 'student' }),
    ).toMatchObject({ ok: false, code: 'school_mismatch' });
    expect(
      resolveNotificationDestination({ data: payload }, { schoolId: 'pu' }),
    ).toMatchObject({ ok: false, code: 'role_denied' });
    expect(
      resolveNotificationDestination({ data: payload }, { schoolId: 'pu', role: 'vendor' }),
    ).toMatchObject({ ok: false, code: 'role_denied' });
    // Missing groupId must not fall through to assignment/homework
    expect(
      resolveNotificationDestination({
        type: 'grade',
        data: payload,
      }),
    ).not.toMatchObject({ mode: 'inboxTask' });
  });

  test('malformed nested ids keep failure codes without inventing routes', () => {
    expect(
      resolveNotificationDestination({
        data: { type: 'announcement', announcementId: 'bad/id' },
      }),
    ).toMatchObject({ ok: false, code: 'malformed_id' });
    expect(
      resolveNotificationDestination({
        data: { type: 'message', peerId: '../x' },
      }),
    ).toMatchObject({ ok: false, code: 'malformed_id' });
    expect(
      resolveNotificationDestination({
        data: { type: 'group_post', groupId: 'g1', postId: '' },
      }),
    ).toMatchObject({ ok: false, code: 'missing_ids' });
  });

  test('order opens StudentOrders; live_session opens AttendanceLive', () => {
    expect(
      resolveNotificationDestination({
        data: { type: 'order', orderId: 'ord-1', schoolId: 'pu' },
      }, { schoolId: 'pu' }),
    ).toMatchObject({
      ok: true,
      mode: 'nested',
      tab: '學習',
      screen: 'StudentOrders',
      params: { orderId: 'ord-1', schoolId: 'pu' },
    });
    expect(
      resolveNotificationDestination({
        data: { type: 'live_session', groupId: 'c1', sessionId: 's1' },
      }),
    ).toMatchObject({
      ok: true,
      screen: 'AttendanceLive',
      params: { sessionId: 's1', groupId: 'c1', isTeacher: false },
    });
  });

  test('feedback with assignment opens HomeworkSubmit; submission opens TeacherGrading', () => {
    expect(
      resolveNotificationDestination({
        data: {
          type: 'feedback',
          groupId: 'c1',
          assignmentId: 'a1',
          schoolId: 'pu',
        },
      }, { schoolId: 'pu' }),
    ).toMatchObject({
      ok: true,
      screen: 'HomeworkSubmit',
      params: { groupId: 'c1', assignmentId: 'a1' },
    });
    expect(
      resolveNotificationDestination({
        data: {
          type: 'assignment_submission',
          groupId: 'c1',
          assignmentId: 'a1',
        },
      }),
    ).toMatchObject({
      ok: true,
      screen: 'TeacherGrading',
      params: { groupId: 'c1', assignmentId: 'a1' },
    });
  });

  test('opens the canonical loan from the same campus and keeps old notifications compatible', () => {
    const row: Notification = {
      id: 'reminder', type: 'library_due', schoolId: 'tw-pu', title: '站內借閱', body: '',
      read: false, data: { loanId: 'loan-9', schoolId: 'tw-pu', url: '/forged' },
    };
    expect(resolveNotificationRow(row, { schoolId: 'pu' })).toMatchObject({
      ok: true, tab: '助理', nest: '校園', screen: 'Library', params: { loanId: 'loan-9', sourceSchoolId: 'tw-pu' },
    });
    expect(resolveNotificationRow(row, { schoolId: 'nthu' })).toMatchObject({ ok: false, code: 'school_mismatch' });
    expect(resolveNotificationRow({ ...row, data: { loanId: 'bad/id' } }, { schoolId: 'pu' })).toMatchObject({
      ok: false, code: 'malformed_id',
    });
  });

  test('unknown type opens notification center; empty payload stays blocked', () => {
    expect(resolveNotificationDestination({ data: { type: 'library_due' } })).toMatchObject({
      ok: true,
      mode: 'nested',
      tab: '我的', nest: '訊息',
      screen: 'Notifications',
    });
    expect(resolveNotificationDestination({})).toMatchObject({
      ok: false,
      code: 'empty_payload',
    });
  });

  test('resolveNotificationRow prefers row.type over data.type', () => {
    const row: Notification = {
      id: 'n2',
      type: 'event',
      title: '社課',
      body: '',
      read: false,
      data: { type: 'message', eventId: 'ev-9', peerId: 'should-ignore' },
    };
    expect(resolveNotificationRow(row)).toMatchObject({
      ok: true,
      screen: '活動詳情',
      params: { id: 'ev-9' },
    });
  });
});

test('本機作業提醒直接開啟指定作業，不以名稱或截止時間找作業', () => {
  const data = { type: 'local_assignment_due_v2', uid: 'alice', schoolId: 'pu',
    groupId: 'course', assignmentId: 'work' };
  expect(resolveNotificationDestination({ data }, { uid: 'alice', schoolId: 'pu' })).toMatchObject({
    ok: true, mode: 'nested', tab: '學習', screen: 'HomeworkSubmit',
    params: { groupId: 'course', assignmentId: 'work', fromReminder: true },
  });
  for (const context of [{ uid: 'bob', schoolId: 'pu' }, { uid: 'alice', schoolId: 'other' }]) {
    expect(resolveNotificationDestination({ data }, context)).toMatchObject({
      ok: true, mode: 'nested', tab: '學習', screen: 'LearnHome',
    });
  }
});

test('school announcement inbox rows and pushes preserve the exact school source', () => {
  const data = { announcementId: 'a1', schoolId: 'pu', url: 'https://example.com' };
  const row = { id: 'n1', type: 'announcement', title: '校園公告', body: '', read: false, data } as Notification;
  const expected = {
    ok: true, mode: 'nested', tab: 'Today', screen: '公告詳情',
    params: { id: 'a1', schoolId: 'pu', sourceKind: 'school-announcement' },
  };
  const context = { schoolId: 'tw-pu' };
  expect(resolveNotificationRow(row, context)).toMatchObject(expected);
  expect(resolveNotificationDestination({ data: { ...data, type: 'announcement' } }, context)).toMatchObject(expected);
  expect(resolveNotificationRow({ ...row, data: { ...data, schoolId: '../pu' } }, context)).toMatchObject({
    ok: false, code: 'malformed_id',
  });
});

test('menu reminders open only the current account list and ignore payload-supplied targets', () => {
  const context = { uid: 'alice', schoolId: 'pu' };
  const row: Notification = {
    id: 'menu',
    type: 'menu_subscription',
    title: '午餐提醒',
    body: '',
    read: false,
    data: { cafeteriaId: 'old', meal: 'lunch', screen: 'Ordering', action: 'subscribe' },
  };
  const destination = {
    ok: true,
    mode: 'nested',
    tab: '助理', nest: '校園',
    screen: 'MenuSubscription',
    summary: '查看我的菜單訂閱',
  };
  expect(resolveNotificationRow(row, context)).toEqual(destination);
  expect(
    resolveNotificationRow({ ...row, data: { uid: 'alice', schoolId: 'tw-pu' } }, context),
  ).toEqual(destination);
  expect(resolveNotificationRow({ ...row, data: { uid: 'bob' } }, context)).toMatchObject({
    ok: false,
    code: 'role_denied',
  });
  expect(resolveNotificationRow({ ...row, schoolId: 'nthu' }, context)).toMatchObject({
    ok: false,
    code: 'school_mismatch',
  });
  for (const missing of [{ schoolId: 'pu' }, { uid: 'alice' }, {}]) {
    expect(resolveNotificationRow(row, missing)).toMatchObject({ ok: false, code: 'role_denied' });
  }
});

test('a stored inbox row cannot impersonate a device-local assignment reminder', () => {
  const row: Notification = {
    id: 'stored',
    type: 'local_assignment_due_v2',
    title: '',
    body: '',
    read: false,
    data: { uid: 'alice', schoolId: 'pu', groupId: 'course', assignmentId: 'work' },
  };
  expect(resolveNotificationRow(row, { uid: 'alice', schoolId: 'pu' })).toMatchObject({
    ok: true,
    screen: 'LearnHome',
  });
});

test.each([
  ['package', undefined, 'parcels'],
  ['repair', undefined, 'repairs'],
  ['repair', 'leave', 'leave'],
  ['announcement', undefined, 'announcements'],
])('routes dormitory %s (%s) to the resident view %s', (type, dormSection, notificationView) => {
  const data = { type, dormSection, channel: 'dormitory', schoolId: 'pu' };
  expect(resolveNotificationDestination({ data }, { schoolId: 'tw-pu' })).toMatchObject({
    ok: true, mode: 'nested', tab: '助理', nest: '校園', screen: 'Dormitory', params: { notificationView, sourceSchoolId: 'pu' },
  });
  expect(resolveNotificationDestination({ data }, { schoolId: 'nthu' })).toMatchObject({
    ok: false, code: 'school_mismatch',
  });
  expect(resolveNotificationDestination({ data: { ...data, schoolId: undefined } }, { schoolId: 'pu' })).toMatchObject({
    ok: false, code: 'missing_ids',
  });
});

test('validates both inbox school fields and keeps the original payload collection for aliases', () => {
  const row: Notification = {
    id: 'n', type: 'announcement', schoolId: 'pu', title: '公告', body: '', read: false,
    data: { announcementId: 'a' },
  };
  const context = { schoolId: 'pu' };
  expect(resolveNotificationRow(row, context)).toMatchObject({
    ok: true, params: { schoolId: 'pu', sourceKind: 'school-announcement' },
  });
  expect(resolveNotificationRow({ ...row, data: { ...row.data, schoolId: 'tw-pu' } }, context)).toMatchObject({
    ok: true, params: { schoolId: 'tw-pu' },
  });
  for (const source of [
    { ...row, schoolId: 'nthu' },
    { ...row, schoolId: 'nthu', data: { ...row.data, schoolId: 'pu' } },
    { ...row, data: { ...row.data, schoolId: 'nthu' } },
  ]) {
    expect(resolveNotificationRow(source, context)).toMatchObject({ ok: false, code: 'school_mismatch' });
  }
});

test('dorm bulletin IDs stay within the resident dorm route', () => {
  const data = { type: 'announcement', channel: 'dormitory', schoolId: 'pu', dormAnnouncementId: 'dorm_a' };
  expect(resolveNotificationDestination({ data }, { schoolId: 'pu' })).toMatchObject({
    ok: true, tab: '助理', nest: '校園', screen: 'Dormitory', params: { notificationView: 'announcements', dormAnnouncementId: 'dorm_a' },
  });
  expect(resolveNotificationDestination({ data: { ...data, dormAnnouncementId: 'bad/path' } }, { schoolId: 'pu' })).toMatchObject({
    ok: false, code: 'malformed_id',
  });
});

test('matched free lecture receipt opens only its original school announcement', () => {
  const notice = { type: 'announcement', schoolId: 'tw-pu', data: { schoolId: 'tw-pu', announcementId: 'talk1', assistantWatch: 'free-lecture' } };
  expect(resolveNotificationDestination(notice, { uid: 'me', schoolId: 'pu' })).toMatchObject({
    ok: true, screen: '公告詳情', params: { id: 'talk1', schoolId: 'tw-pu', sourceKind: 'school-announcement' },
  });
  expect(resolveNotificationDestination(notice, { uid: 'me', schoolId: 'ntu' })).toMatchObject({ ok: false, code: 'school_mismatch' });
});

test('the private unsubmitted-work receipt always opens its exact assignment in the original school', () => {
  const data = { type: 'assignment', groupId: 'group-a', assignmentId: 'hw-a', schoolId: 'tw-pu', channel: 'assignments', assistantWatch: 'assignment-due-tomorrow' };
  expect(resolveNotificationDestination({ data }, { uid: 'u', schoolId: 'pu', role: 'student' })).toMatchObject({
    ok: true, screen: 'HomeworkSubmit', params: { groupId: 'group-a', assignmentId: 'hw-a', fromReminder: true, sourceUid: 'u', sourceSchoolId: 'tw-pu' },
  });
  expect(resolveNotificationDestination({ data }, { uid: 'u', schoolId: 'ntu' })).toMatchObject({ ok: false, code: 'school_mismatch' });
  expect(resolveNotificationDestination({ data: { ...data, assignmentId: '' } }, { uid: 'u', schoolId: 'pu' })).toMatchObject({ ok: false, code: 'missing_ids' });
});
