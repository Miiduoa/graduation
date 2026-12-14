/* eslint-disable @typescript-eslint/no-require-imports */
/* global require */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
const previous = require.extensions['.ts'];
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const C = require('../src/notificationCenter.ts');
const F = require('../src/notificationListFilter.ts');
const N = require('../src/notifications.ts');
const P = require('../src/agentPerception.ts');
require.extensions['.ts'] = previous;

const T = (local) => Date.parse(`${local}+08:00`);

function insight(kind, extra = {}) {
  return {
    id: `${kind}:1`,
    kind,
    stage: 1,
    level: 'soon',
    score: 1,
    title: `${kind} title`,
    body: `${kind} body`,
    reason: '',
    signalIds: [],
    href: '/timetable',
    ask: null,
    when: null,
    validUntil: T('2026-12-14T00:00'),
    standing: true,
    state: 'new',
    firstAt: T('2026-12-13T08:00'),
    raisedAt: T('2026-12-13T09:00'),
    snoozedUntil: null,
    closedAt: null,
    ...extra,
  };
}

test('classes, coursework and life reminders become rows; inbox and summary kinds stay out', () => {
  const rows = C.deviceNotificationRows([
    insight('class_soon'),
    insight('deadline', { state: 'seen' }),
    insight('new_work'),
    insight('order'),
    insight('announcement'),
    insight('notification'),
    insight('morning_brief'),
    insight('coverage_gap'),
    insight('work_done'),
  ]);
  assert.deepEqual(rows.map((row) => [row.id, row.type, row.read]), [
    ['device:class_soon:1', 'class_reminder', false],
    ['device:deadline:1', 'assignment_due', true],
    ['device:new_work:1', 'assignment', false],
    ['device:order:1', 'order', false],
  ]);
  assert.equal(rows[0].createdAt, new Date(T('2026-12-13T09:00')).toISOString());
  assert.equal(rows[0].href, '/timetable');
});

test('device and assistant rows land in the existing segments', () => {
  const [klass, work, order] = C.deviceNotificationRows([insight('class_soon'), insight('deadline'), insight('timer')]);
  assert.equal(F.matchesNotificationSegment(klass, 'course'), true);
  assert.equal(F.matchesNotificationSegment(work, 'course'), true);
  assert.equal(F.matchesNotificationSegment(order, 'life'), true);
  const [reply] = C.assistantReplyRows(C.recordAssistantReplyNotice([], {
    conversationId: 'c1', title: '明天要交什麼', body: '明天要交兩份作業', href: '/?assistant=open', at: T('2026-12-13T10:00'),
  }));
  assert.equal(F.notificationCategory(reply.type), 'assistant');
  assert.equal(F.notificationTypeLabel(reply.type), '助理回覆');
  assert.equal(F.matchesNotificationSegment(reply, 'all'), true);
  assert.equal(F.matchesNotificationSegment(reply, 'course'), false);
  assert.equal(F.notificationTypeLabel('class_reminder'), '上課提醒');
});

test('one notice per conversation, newest first, capped', () => {
  let list = [];
  list = C.recordAssistantReplyNotice(list, { conversationId: 'a', title: 'q1', body: 'r1', href: '/a', at: 1 });
  list = C.recordAssistantReplyNotice(list, { conversationId: 'b', title: 'q2', body: 'r2', href: '/b', at: 2 });
  list = C.recordAssistantReplyNotice(list, { conversationId: 'a', title: 'q3', body: 'r3', href: '/a', at: 3 });
  assert.deepEqual(list.map((row) => [row.conversationId, row.body]), [['a', 'r3'], ['b', 'r2']]);
  for (let i = 0; i < 40; i += 1) list = C.recordAssistantReplyNotice(list, { conversationId: `x${i}`, title: 'q', body: 'r', href: '/', at: 10 + i });
  assert.equal(list.length, C.ASSISTANT_REPLY_NOTICE_MAX);
  assert.equal(list[0].conversationId, 'x39');
});

test('marking read touches only the named conversations and keeps identity when nothing changes', () => {
  const list = [
    { conversationId: 'a', title: 't', body: 'b', href: '/', at: 2, read: false },
    { conversationId: 'b', title: 't', body: 'b', href: '/', at: 1, read: false },
  ];
  const one = C.markAssistantReplyNoticesRead(list, ['a']);
  assert.deepEqual(one.map((row) => row.read), [true, false]);
  const all = C.markAssistantReplyNoticesRead(one);
  assert.deepEqual(all.map((row) => row.read), [true, true]);
  assert.equal(C.markAssistantReplyNoticesRead(all), all);
});

test('previews are one plain line and shortened', () => {
  assert.equal(C.assistantNoticePreview('**明天**有 `兩份`\n\n作業 [看這裡](https://x)'), '明天 有 兩份 作業 看這裡');
  const long = C.assistantNoticePreview('字'.repeat(200));
  assert.equal(Array.from(long).length, 80);
  assert.ok(long.endsWith('…'));
});

test('stored notices are validated', () => {
  assert.deepEqual(C.parseAssistantReplyNotices(null), []);
  const parsed = C.parseAssistantReplyNotices([
    { conversationId: 'a', title: 't', body: 'b', href: '/', at: 1, read: false },
    { conversationId: '', title: 't', body: 'b', href: '/', at: 2, read: false },
    { conversationId: 'c', title: 't', body: 'b', href: '/', at: 'x', read: false },
    { conversationId: 'd', title: 't', body: 'b', href: '/', at: 3, read: true },
  ]);
  assert.deepEqual(parsed.map((row) => row.conversationId), ['d', 'a']);
});

test('rows sort newest first with undated rows last', () => {
  const rows = C.sortNotificationRows([
    { id: 'a', createdAt: null },
    { id: 'b', createdAt: '2026-12-13T01:00:00.000Z' },
    { id: 'c', createdAt: '2026-12-13T03:00:00.000Z' },
  ]);
  assert.deepEqual(rows.map((row) => row.id), ['c', 'b', 'a']);
});

test('badge label', () => {
  assert.equal(C.notificationBadgeLabel(0), null);
  assert.equal(C.notificationBadgeLabel(7), '7');
  assert.equal(C.notificationBadgeLabel(120), '99+');
});

test('pop-ups follow the master switch, their own switch and quiet hours on the Taipei clock', () => {
  const prefs = N.normalizeNotificationPreferences({ quietHoursEnabled: true, quietHoursStart: '22:00', quietHoursEnd: '08:00' });
  assert.equal(prefs.classReminders, true);
  assert.equal(prefs.assistantReplies, true);
  assert.equal(C.notificationPopupAllowed(prefs, 'classReminders', T('2026-12-13T09:00')), true);
  assert.equal(C.notificationPopupAllowed(prefs, 'classReminders', T('2026-12-13T23:30')), false);
  assert.equal(C.notificationPopupAllowed(prefs, 'assistantReplies', T('2026-12-14T07:59')), false);
  assert.equal(C.notificationPopupAllowed({ ...prefs, assistantReplies: false }, 'assistantReplies', T('2026-12-13T12:00')), false);
  assert.equal(C.notificationPopupAllowed({ ...prefs, enabled: false }, 'classReminders', T('2026-12-13T12:00')), false);
  const daytime = { ...prefs, quietHoursStart: '12:00', quietHoursEnd: '13:00' };
  assert.equal(C.notificationPopupAllowed(daytime, 'classReminders', T('2026-12-13T12:30')), false);
  assert.equal(C.notificationPopupAllowed(daytime, 'classReminders', T('2026-12-13T13:00')), true);
});

test('the badge counts new class, coursework and life reminders only', () => {
  assert.equal(
    C.deviceNotificationBadgeCount([
      insight('class_soon'),
      insight('deadline', { state: 'seen' }),
      insight('new_work', { level: 'fyi' }),
      insight('order'),
      insight('notification'),
      insight('morning_brief'),
    ]),
    2,
  );
  assert.equal(C.deviceNotificationBadgeCount([]), 0);
});

test('new switches default on and survive pick and confirm', () => {
  const picked = N.pickNotificationPreferences({ classReminders: false, updatedAt: 1 });
  assert.equal(picked.classReminders, false);
  assert.equal(picked.assistantReplies, true);
  assert.equal('updatedAt' in picked, false);
  const patch = N.notificationPreferencePatch(picked, false);
  assert.equal(N.confirmsNotificationPreferences({ ...picked, updatedAt: 1 }, patch), true);
  assert.equal(N.confirmsNotificationPreferences({ ...picked, classReminders: true }, patch), false);
});

function work(key, title, dueAt, extra = {}) {
  return P.agentSignal({
    domain: 'coursework',
    key,
    kind: 'assignment',
    title,
    context: '通識講座',
    href: `/school-lms?work=${key}`,
    state: 'open',
    dueAt,
    ...extra,
  });
}

function world(now, signals) {
  return P.buildAgentWorld({
    schoolId: 'pu',
    now,
    parts: [{ domain: 'coursework', status: 'ready', checkedAt: now, signals }],
  });
}

test('open coursework is listed: old overdue work the source still lists, and work due within a week', () => {
  const now = T('2026-12-14T20:00');
  const rows = C.courseworkNotificationRows(
    world(now, [
      work('talk5', '演講五(11/05)心得', T('2026-11-06T23:59')),
      work('lab', '實驗報告', T('2026-12-18T23:59'), { detail: '可補交' }),
      work('far', '期末報告', T('2027-01-10T23:59')),
      work('ancient', '上學期作業', T('2026-06-01T23:59')),
      work('done', '已交的作業', T('2026-12-15T23:59'), { state: 'done' }),
      work('undated', '沒有截止日', null),
    ]),
    now,
  );
  assert.deepEqual(
    rows.map((row) => [row.id, row.title, row.body, row.type, row.read, row.source]),
    [
      ['work:coursework:talk5:overdue', '已過截止：演講五(11/05)心得', '通識講座 · 11/6（週五）23:59 截止 · 還列在待繳，請確認能否補交', 'assignment_due', false, 'coursework'],
      ['work:coursework:lab:due', '週五 23:59 截止：實驗報告', '通識講座 · 可補交', 'assignment_due', false, 'coursework'],
    ],
  );
  // An overdue notice dates from its deadline; an upcoming one from when it came within a week.
  assert.equal(rows[0].createdAt, new Date(T('2026-11-06T23:59')).toISOString());
  assert.equal(rows[1].createdAt, new Date(T('2026-12-11T23:59')).toISOString());
  assert.equal(rows[0].href, '/school-lms?work=talk5');
  // 課務 lists them.
  assert.ok(rows.every((row) => F.matchesNotificationSegment(row, 'course')));
});

test('work a deadline insight already raised is left to that row, and read notices stay read', () => {
  const now = T('2026-12-14T20:00');
  const signals = [work('soon', '小考準備', T('2026-12-15T09:00')), work('later', '讀書心得', T('2026-12-19T09:00'))];
  const covered = insight('deadline', { signalIds: ['coursework:soon'] });
  const rows = C.courseworkNotificationRows(world(now, signals), now, {
    insights: [covered, insight('new_work', { id: 'new_work:2', signalIds: ['coursework:later'] })],
    read: new Set(['coursework:later:due']),
  });
  assert.deepEqual(rows.map((row) => [row.sourceId, row.read]), [['coursework:later:due', true]]);
  // Once its deadline passes, the same work comes back as a new, unread overdue notice.
  const after = T('2026-12-20T09:00');
  const overdue = C.courseworkNotificationRows(world(after, signals.slice(1)), after, { read: new Set(['coursework:later:due']) });
  assert.deepEqual(overdue.map((row) => [row.sourceId, row.read]), [['coursework:later:overdue', false]]);
});

test('"不可補交" never reads as late work accepted', () => {
  const now = T('2026-12-14T20:00');
  const [row] = C.courseworkNotificationRows(
    world(now, [work('strict', '期中報告', T('2026-12-10T23:59'), { detail: '不可補交' })]),
    now,
  );
  assert.equal(row.body, '通識講座 · 12/10（週四）23:59 截止 · 還列在待繳，請確認能否補交');
});

test('no world or no clock lists nothing', () => {
  assert.deepEqual(C.courseworkNotificationRows(null, T('2026-12-14T20:00')), []);
  const now = T('2026-12-14T20:00');
  assert.deepEqual(C.courseworkNotificationRows(world(now, [work('a', 'A', now + 60_000)]), 0), []);
});
