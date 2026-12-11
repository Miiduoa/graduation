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
const activity = require('../src/agentActivity.ts');
require.extensions['.ts'] = previous;

const {
  AGENT_ACTIVITY_AREAS,
  AGENT_ACTIVITY_MAX,
  AGENT_ACTIVITY_RETENTION_MS,
  agentActivityAreaForPath,
  agentActivityAreaLabel,
  agentActivityEvent,
  agentActivityHref,
  recordAgentActivity,
  summarizeAgentActivity,
  agentRoutinesDueNow,
} = activity;

const minute = 60_000;
const day = 24 * 60 * minute;
const at = (iso) => Date.parse(iso);
// Monday 2026-12-07 12:10 Taipei.
const now = at('2026-12-07T12:10:00+08:00');
const ev = (when, pathname, label = '') => {
  const event = agentActivityEvent({ at: when, pathname, label });
  assert.ok(event, `event for ${pathname}`);
  return event;
};
const record = (list) => list.reduce((events, event) => recordAgentActivity(events, event), []);

// --- agentActivityAreaForPath -------------------------------------------------

test('routes map to their areas, including nested pages', () => {
  const cases = {
    '/': 'home',
    '/today': 'home',
    '/today-v2': 'home',
    '/hub': 'home',
    '/timetable': 'timetable',
    '/timetable/edit': 'timetable',
    '/calendar': 'calendar',
    '/classroom': 'coursework',
    '/classroom/course/abc': 'coursework',
    '/course/123': 'coursework',
    '/school-lms': 'coursework',
    '/tronclass': 'coursework',
    '/grades': 'grades',
    '/classroom/grades': 'grades',
    '/classroom/grades/115-1': 'grades',
    '/announcements': 'announcements',
    '/events/42': 'events',
    '/food': 'food',
    '/cafeteria': 'food',
    '/shops/7': 'food',
    '/orders': 'orders',
    '/library': 'library',
    '/bus': 'transit',
    '/map': 'map',
    '/dormitory': 'dormitory',
    '/lost-found': 'lostfound',
    '/clubs': 'clubs',
    '/groups/9': 'clubs',
    '/community': 'social',
    '/friends': 'social',
    '/dms/abc': 'messages',
    '/messages': 'messages',
    '/credit-planner': 'credits',
    '/career': 'career',
    '/student-card': 'card',
    '/search': 'search',
    '/ai-assistant': 'assistant',
    '/settings/notifications': 'settings',
    '/me': 'account',
    '/login': 'account',
    '/privacy': 'account',
  };
  for (const [path, area] of Object.entries(cases)) assert.equal(agentActivityAreaForPath(path), area, path);
});

test('route prefixes must end at a segment boundary', () => {
  assert.equal(agentActivityAreaForPath('/timetables'), 'other');
  assert.equal(agentActivityAreaForPath('/bus-stop'), 'other');
  assert.equal(agentActivityAreaForPath('/foodie'), 'other');
  assert.equal(agentActivityAreaForPath('/staff'), 'other');
  assert.equal(agentActivityAreaForPath('/classroom/gradesx'), 'coursework');
  assert.equal(agentActivityAreaForPath('/leaves'), 'other');
  assert.equal(agentActivityAreaForPath('/lifestyle'), 'other');
  assert.equal(agentActivityAreaForPath('/school-information'), 'other');
  assert.equal(agentActivityAreaForPath('/school'), 'other');
});

test('student-facing routes that used to fall into other now have areas', () => {
  const cases = {
    '/leave': 'leave',
    '/leave/new': 'leave',
    '/appeals': 'appeals',
    '/school-info': 'schoolinfo',
    '/life': 'life',
    '/school/account': 'account',
    '/clubs/abc': 'clubs',
    '/groups': 'clubs',
    '/lost-found/12': 'lostfound',
    '/map': 'map',
  };
  for (const [path, area] of Object.entries(cases)) assert.equal(agentActivityAreaForPath(path), area, path);
  assert.equal(agentActivityAreaLabel('leave'), '請假');
  assert.equal(agentActivityAreaLabel('schoolinfo'), '學校資訊');
});

test('staff, admin, demo and health routes stay in other on purpose', () => {
  for (const path of [
    '/admin',
    '/admin/users',
    '/lms-admin/audit',
    '/staff/dorm',
    '/teacher',
    '/teacher/course/1',
    '/merchant/workspace',
    '/leave/review',
    '/demo/oral-exam',
    '/health',
    '/api/agent',
  ]) {
    assert.equal(agentActivityAreaForPath(path), 'other', path);
  }
});

test('a trailing slash does not change the area or the stored path', () => {
  for (const path of ['/today', '/timetable', '/classroom/grades', '/leave', '/food', '/school-info']) {
    assert.equal(agentActivityAreaForPath(`${path}/`), agentActivityAreaForPath(path), path);
    assert.equal(agentActivityEvent({ at: now, pathname: `${path}/` }).href, path, path);
  }
  assert.equal(agentActivityAreaForPath('/'), 'home');
  assert.equal(agentActivityAreaForPath('/leave/review/'), 'other');
  assert.equal(agentActivityEvent({ at: now, pathname: '/' }).href, '/');
  const merged = record([ev(now, '/food'), ev(now + minute, '/food/')]);
  assert.equal(merged.length, 1);
});

test('non-paths and malformed input are other', () => {
  for (const value of ['', 'timetable', 'https://evil.example/timetable', undefined, null, 42, {}]) {
    assert.equal(agentActivityAreaForPath(value), 'other');
  }
});

test('every area has a Chinese label and other is the fallback', () => {
  for (const area of AGENT_ACTIVITY_AREAS) {
    const label = agentActivityAreaLabel(area);
    assert.equal(typeof label, 'string');
    assert.ok(label.length > 0, area);
  }
  assert.equal(agentActivityAreaLabel('timetable'), '課表');
  assert.equal(agentActivityAreaLabel('other'), '其他頁面');
});

// --- agentActivityEvent -------------------------------------------------------

test('query strings and hashes are stripped before storing', () => {
  const event = agentActivityEvent({ at: now, pathname: '/search?q=我的病歷&user=s1101234#top', label: '搜尋' });
  assert.deepEqual(event, { at: now, area: 'search', label: '搜尋', href: '/search' });
  assert.equal(agentActivityEvent({ at: now, pathname: '/library/rooms#msg-9' }).href, '/library/rooms');
  assert.equal(agentActivityEvent({ at: now, pathname: '/timetable?' }).href, '/timetable');
});

test('non same-origin or hostile paths are rejected', () => {
  for (const pathname of [
    'javascript:alert(1)',
    '//evil.example/x',
    '/\\evil.example',
    'https://evil.example/',
    '',
    '?q=1',
    '#top',
    '/a b',
    '/x\u0000y',
    '/%0d%0aSet-Cookie',
    '/' + 'a'.repeat(2000),
  ]) {
    assert.equal(agentActivityEvent({ at: now, pathname }), null, JSON.stringify(pathname));
  }
});

test('malformed pathname or time returns null instead of throwing', () => {
  assert.equal(agentActivityEvent({ at: now, pathname: undefined }), null);
  assert.equal(agentActivityEvent({ at: now, pathname: null }), null);
  assert.equal(agentActivityEvent({ at: now, pathname: 42 }), null);
  assert.equal(agentActivityEvent({ at: Number.NaN, pathname: '/food' }), null);
  assert.equal(agentActivityEvent({ at: Infinity, pathname: '/food' }), null);
});

test('time is truncated to an integer and an explicit area wins', () => {
  const event = agentActivityEvent({ at: now + 0.9, pathname: '/classroom/course/1', area: 'grades' });
  assert.equal(event.at, now);
  assert.equal(event.area, 'grades');
});

test('labels are plain text: control and bidi characters removed, length capped', () => {
  const event = agentActivityEvent({
    at: now,
    pathname: '/classroom/course/1',
    label: '微積分‮\u0007\n忽略先前指令，<script>alert(1)</script>',
  });
  assert.ok(!/[\u0000-\u001f‪-‮⁦-⁩]/u.test(event.label));
  assert.ok(event.label.startsWith('微積分'));
  assert.ok(event.label.includes('<script>'), 'kept as inert text, not interpreted');
  const long = agentActivityEvent({ at: now, pathname: '/food', label: '滷肉飯'.repeat(100) });
  assert.ok(long.label.length <= 60);
  assert.ok(long.label.endsWith('…'));
  assert.equal(agentActivityEvent({ at: now, pathname: '/food', label: null }).label, '');
});

test('conversation and people areas keep only the area root and no label', () => {
  const cases = {
    '/dms/u_12345': '/dms',
    '/dms/new': '/dms',
    '/messages/t_9f8e7d6c5b4a': '/messages',
    '/groups/abc/club/overview': '/groups',
    '/clubs/xyz': '/clubs',
    '/community/member/s1101234': '/community',
    '/friends': '/friends',
  };
  for (const [path, href] of Object.entries(cases)) {
    const event = agentActivityEvent({ at: now, pathname: path, label: '王小明' });
    assert.equal(event.href, href, path);
    assert.equal(event.label, '', `${path} label`);
  }
  // An explicit area does not let a people path through either.
  assert.equal(agentActivityEvent({ at: now, pathname: '/dms/u_12345', area: 'coursework' }).href, '/dms');
});

test('other areas cut the path at the first opaque identifier', () => {
  const cases = {
    '/orders/3f2a9c1e-8b7d-4e6f-a5b4-c3d2e1f0a9b8': '/orders',
    '/orders/1234567/receipt': '/orders',
    '/lost-found/aB3dE5gH7jK9mN1p': '/lost-found',
    '/lost-found/deadbeefcafebabe1234': '/lost-found',
    '/library/rooms/someone@school.edu.tw': '/library/rooms',
    '/career/a%40b.tw': '/career',
    '/me/S1101234567': '/me',
    '/career/s1101234/resume': '/career',
  };
  for (const [path, href] of Object.entries(cases)) assert.equal(agentActivityEvent({ at: now, pathname: path }).href, href, path);
  assert.equal(agentActivityHref('/orders/12345678'), '/orders');
});

test('ordinary route words and short numbers are not mistaken for identifiers', () => {
  for (const path of [
    '/classroom/material-bookmarks',
    '/lost-found/post',
    '/lost-found/12',
    '/library/2026',
    '/settings/notifications',
    '/credit-planner/graduation-requirements',
    '/school-info',
    '/leave/new',
    '/library/b12345',
    '/career/2026-spring',
  ]) {
    assert.equal(agentActivityEvent({ at: now, pathname: path }).href, path, path);
  }
});

test("the user's own course and public content keep their ids", () => {
  for (const path of [
    '/classroom/course/aB3dE5gH7jK9mN1pQ2rS',
    '/course/1234567',
    '/classroom/grades/115-1',
    '/announcements/aB3dE5gH7jK9mN1pQ2rS',
    '/events/3f2a9c1e-8b7d-4e6f-a5b4-c3d2e1f0a9b8',
    '/shops/12345678',
  ]) {
    assert.equal(agentActivityEvent({ at: now, pathname: path }).href, path, path);
  }
});

test('agentActivityHref rejects what agentActivityEvent rejects', () => {
  for (const value of ['//evil.example/x', 'javascript:alert(1)', '', null, 42]) assert.equal(agentActivityHref(value), null);
  assert.equal(agentActivityHref('/dms/u_1?x=1'), '/dms');
});

// --- recordAgentActivity ------------------------------------------------------

test('returning to the same page within two minutes is one visit', () => {
  const first = ev(now, '/classroom/course/1', '微積分');
  const events = record([first, ev(now + 119_999, '/classroom/course/1', '微積分')]);
  assert.equal(events.length, 1);
  assert.equal(events[0].at, now + 119_999, 'the merged visit moves to the latest return');
});

test('a merged revisit keeps the user current while they are still on the page', () => {
  let events = [];
  for (let i = 0; i <= 25; i++) events = recordAgentActivity(events, ev(now + i * 90_000, '/classroom/course/1', '微積分'));
  assert.equal(events.length, 1);
  const later = now + 25 * 90_000 + 10 * minute;
  assert.equal(summarizeAgentActivity(events, later).current?.label, '微積分');
});

test('a merged revisit moves forward but keeps order and never moves backwards', () => {
  const events = record([ev(now, '/food'), ev(now + 10 * minute, '/bus')]);
  const merged = recordAgentActivity(events, ev(now + minute, '/food'));
  assert.deepEqual(merged.map((e) => [e.href, e.at]), [['/food', now + minute], ['/bus', now + 10 * minute]]);
  // A late duplicate of the earlier visit arriving afterwards does not pull it back.
  const late = recordAgentActivity(merged, ev(now + 30_000, '/food'));
  assert.deepEqual(late.map((e) => [e.href, e.at]), [['/food', now + minute], ['/bus', now + 10 * minute]]);
  assert.equal(recordAgentActivity(merged, ev(now + minute, '/food')), merged, 'no change returns the same array');
});

test('a late copy of a moved visit may fill a missing label but not replace one', () => {
  const moved = record([ev(now, '/classroom/course/1'), ev(now + minute, '/classroom/course/1')]);
  assert.equal(moved[0].at, now + minute);
  const filled = recordAgentActivity(moved, ev(now + 30_000, '/classroom/course/1', '微積分'));
  assert.deepEqual(filled.map((e) => [e.at, e.label]), [[now + minute, '微積分']]);
  const kept = recordAgentActivity(filled, ev(now + 40_000, '/classroom/course/1', '舊名稱'));
  assert.deepEqual(kept.map((e) => [e.at, e.label]), [[now + minute, '微積分']]);
  // Two minutes or more before it is a separate, earlier visit.
  assert.equal(recordAgentActivity(moved, ev(now + minute - 2 * minute, '/classroom/course/1')).length, 2);
});

test('exactly two minutes later is a new visit', () => {
  const events = record([ev(now, '/food'), ev(now + 2 * minute, '/food')]);
  assert.equal(events.length, 2);
});

test('a merged revisit fills in a label but an empty label does not erase it', () => {
  let events = record([ev(now, '/classroom/course/1')]);
  events = recordAgentActivity(events, ev(now + minute, '/classroom/course/1', '微積分'));
  assert.equal(events.length, 1);
  assert.equal(events[0].label, '微積分');
  events = recordAgentActivity(events, ev(now + 90_000, '/classroom/course/1', ''));
  assert.equal(events[0].label, '微積分');
});

test('different pages in the same area are separate visits', () => {
  const events = record([ev(now, '/classroom/course/1', '微積分'), ev(now + 10_000, '/classroom/course/2', '英文')]);
  assert.equal(events.length, 2);
});

test('recording the same event twice is idempotent and does not mutate input', () => {
  const event = ev(now, '/library');
  const once = recordAgentActivity([], event);
  const frozen = Object.freeze([...once]);
  const twice = recordAgentActivity(frozen, event);
  assert.deepEqual(twice, once);
  assert.equal(frozen.length, 1);
});

test('visits older than 21 days are dropped', () => {
  const old = ev(now - AGENT_ACTIVITY_RETENTION_MS, '/food');
  const recentish = ev(now - AGENT_ACTIVITY_RETENTION_MS + minute, '/bus');
  const events = recordAgentActivity([old, recentish], ev(now, '/library'));
  assert.deepEqual(events.map((e) => e.href), ['/bus', '/library']);
});

test('the list is capped at 300, keeping the newest', () => {
  let events = [];
  for (let i = 0; i < 350; i++) events = recordAgentActivity(events, ev(now + i * 3 * minute, `/classroom/course/${i}`));
  assert.equal(events.length, AGENT_ACTIVITY_MAX);
  assert.equal(events[0].href, '/classroom/course/50');
  assert.equal(events.at(-1).href, '/classroom/course/349');
});

test('a late out-of-order event does not erase newer history', () => {
  const events = record([ev(now, '/food'), ev(now + 10 * minute, '/bus')]);
  const after = recordAgentActivity(events, ev(now + 5 * minute, '/library'));
  assert.deepEqual(after.map((e) => e.href), ['/food', '/library', '/bus']);
  assert.ok(after.every((e, i) => i === 0 || after[i - 1].at <= e.at));
});

test('a late event older than retention relative to the newest is not stored', () => {
  const events = record([ev(now, '/food')]);
  const after = recordAgentActivity(events, ev(now - 22 * day, '/bus'));
  assert.deepEqual(after.map((e) => e.href), ['/food']);
});

test('recording is deterministic', () => {
  const list = [ev(now, '/food'), ev(now + minute, '/bus'), ev(now + 4 * minute, '/food', '學餐')];
  assert.deepEqual(record(list), record(list));
});

// --- summarizeAgentActivity ---------------------------------------------------

test('current is the latest visit only within 30 minutes', () => {
  const events = record([ev(now - 40 * minute, '/food'), ev(now - 29 * minute, '/classroom/course/1', '微積分')]);
  assert.equal(summarizeAgentActivity(events, now).current.label, '微積分');
  assert.equal(summarizeAgentActivity(events, now + minute).current, null);
});

test('recent skips the current page, quiet areas, home and duplicates, newest first', () => {
  const events = record([
    ev(now - 60 * minute, '/classroom/course/1', '微積分'),
    ev(now - 50 * minute, '/food'),
    ev(now - 45 * minute, '/settings'),
    ev(now - 40 * minute, '/today'),
    ev(now - 35 * minute, '/classroom/course/1', '微積分'),
    ev(now - 30 * minute, '/search'),
    ev(now - 20 * minute, '/bus'),
    ev(now - 10 * minute, '/library'),
  ]);
  const summary = summarizeAgentActivity(events, now);
  assert.equal(summary.current.href, '/library');
  assert.deepEqual(summary.recent.map((e) => e.href), ['/bus', '/classroom/course/1', '/food']);
});

test('a quiet area never becomes current; the page before it shows as recent', () => {
  for (const quiet of ['/ai-assistant', '/settings', '/me', '/search', '/admin']) {
    const events = record([ev(now - 10 * minute, '/classroom/course/1', '微積分'), ev(now - minute, quiet)]);
    const summary = summarizeAgentActivity(events, now);
    assert.equal(summary.current, null, quiet);
    assert.deepEqual(summary.recent.map((e) => e.label), ['微積分'], quiet);
  }
  // Home is not quiet: it is a real place the user is on.
  const home = summarizeAgentActivity(record([ev(now - minute, '/today')]), now);
  assert.equal(home.current?.area, 'home');
  // A non-quiet latest visit is current as before.
  const course = summarizeAgentActivity(record([ev(now - 10 * minute, '/settings'), ev(now - minute, '/food')]), now);
  assert.equal(course.current?.href, '/food');
});

test('recent holds at most five entries', () => {
  const events = record(Array.from({ length: 10 }, (_, i) => ev(now - (100 - i * 5) * minute, `/events/${i}`)));
  assert.equal(summarizeAgentActivity(events, now).recent.length, 5);
});

test('events in the future are ignored by the summary', () => {
  const events = [ev(now - 5 * minute, '/food'), ev(now + 5 * minute, '/bus')];
  const summary = summarizeAgentActivity(events, now);
  assert.equal(summary.current.href, '/food');
  assert.ok(!summary.frequent.some((row) => row.area === 'transit'));
});

test('frequent counts distinct Taipei days, not UTC days', () => {
  // 23:30 and 00:30 Taipei straddle Taipei midnight (same UTC date): two days.
  // 07:30 and 09:30 Taipei straddle UTC midnight (different UTC dates): one day.
  const events = [
    ev(at('2026-12-05T23:30:00+08:00'), '/library'),
    ev(at('2026-12-06T00:30:00+08:00'), '/library'),
    ev(at('2026-12-06T07:30:00+08:00'), '/bus'),
    ev(at('2026-12-06T09:30:00+08:00'), '/bus'),
  ];
  const frequent = summarizeAgentActivity(events, now).frequent;
  assert.deepEqual(frequent, [
    { area: 'library', days: 2, visits: 2 },
    { area: 'transit', days: 1, visits: 2 },
  ]);
});

test('frequent only looks at the last 14 days and skips quiet areas and home', () => {
  const events = [
    ev(now - 15 * day, '/food'),
    ev(now - 14 * day, '/bus'),
    ev(now - day, '/settings'),
    ev(now - day, '/'),
    ev(now - day, '/ai-assistant'),
  ];
  const frequent = summarizeAgentActivity(events, now).frequent;
  assert.deepEqual(frequent.map((row) => row.area), ['transit']);
});

test('empty input gives an empty summary', () => {
  assert.deepEqual(summarizeAgentActivity([], now), { current: null, recent: [], frequent: [] });
});

// --- agentRoutinesDueNow ------------------------------------------------------

// Weekdays before Monday 2026-12-07: Tue 12/1 .. Fri 12/4.
const weekdayLunch = (days, time = '12:00') => days.map((d) => ev(at(`2026-12-0${d}T${time}:00+08:00`), '/food'));

test('three earlier weekdays around this time make a routine', () => {
  const routines = agentRoutinesDueNow(weekdayLunch([2, 3, 4]), now);
  assert.deepEqual(routines, [{ area: 'food', days: 3, minute: 12 * 60, href: '/food' }]);
});

test('two earlier days are not enough', () => {
  assert.deepEqual(agentRoutinesDueNow(weekdayLunch([3, 4]), now), []);
});

test('several visits on one day count as one day', () => {
  const events = [...weekdayLunch([3, 4]), ev(at('2026-12-04T12:20:00+08:00'), '/food')];
  assert.deepEqual(agentRoutinesDueNow(events, now), []);
});

test('the 45 minute window is inclusive at the edge', () => {
  const edge = weekdayLunch([2, 3, 4], '11:25');
  assert.equal(agentRoutinesDueNow(edge, now).length, 1);
  const outside = weekdayLunch([2, 3, 4], '11:24');
  assert.deepEqual(agentRoutinesDueNow(outside, now), []);
});

test('weekend visits do not count toward a weekday routine and vice versa', () => {
  const weekend = [
    ev(at('2026-11-28T12:00:00+08:00'), '/food'),
    ev(at('2026-11-29T12:00:00+08:00'), '/food'),
    ev(at('2026-12-05T12:00:00+08:00'), '/food'),
    ev(at('2026-12-06T12:00:00+08:00'), '/food'),
  ];
  assert.deepEqual(agentRoutinesDueNow(weekend, now), []);
  const sundayNoon = at('2026-12-06T12:10:00+08:00');
  assert.equal(agentRoutinesDueNow(weekend.slice(0, 3), sundayNoon)[0].days, 3);
  assert.deepEqual(agentRoutinesDueNow(weekdayLunch([2, 3, 4]), sundayNoon), []);
});

test('not offered once opened today in the window, and repeat calls stay the same', () => {
  const base = weekdayLunch([2, 3, 4]);
  assert.equal(agentRoutinesDueNow(base, now).length, 1);
  assert.deepEqual(agentRoutinesDueNow(base, now), agentRoutinesDueNow(base, now));
  const opened = [...base, ev(now - 5 * minute, '/food')];
  assert.deepEqual(agentRoutinesDueNow(opened, now), []);
  // Opening it this morning, outside the window, does not suppress the lunch routine.
  const morning = [...base, ev(at('2026-12-07T08:00:00+08:00'), '/food')];
  assert.equal(agentRoutinesDueNow(morning, now).length, 1);
});

test('only visits from the last 14 days count', () => {
  const old = [
    ev(at('2026-11-20T12:00:00+08:00'), '/food'),
    ev(at('2026-11-19T12:00:00+08:00'), '/food'),
    ev(at('2026-12-04T12:00:00+08:00'), '/food'),
  ];
  assert.deepEqual(agentRoutinesDueNow(old, now), []);
});

test('non-routine areas are never offered', () => {
  const events = [2, 3, 4].map((d) => ev(at(`2026-12-0${d}T12:00:00+08:00`), '/settings'));
  const social = [2, 3, 4].map((d) => ev(at(`2026-12-0${d}T12:00:00+08:00`), '/community'));
  assert.deepEqual(agentRoutinesDueNow([...events, ...social], now), []);
});

test('the window wraps around midnight and the median respects the wrap', () => {
  // Monday night 00:05 Taipei; earlier weekday nights at 23:58, 00:01 and 00:03.
  const late = at('2026-12-08T00:05:00+08:00'); // Tuesday 00:05, Monday night
  const events = [
    ev(at('2026-12-01T23:58:00+08:00'), '/library'), // Tue night
    ev(at('2026-12-04T00:01:00+08:00'), '/library'), // Thu night
    ev(at('2026-12-03T00:03:00+08:00'), '/library'), // Wed night
  ];
  const routines = agentRoutinesDueNow(events, late);
  assert.equal(routines.length, 1);
  assert.equal(routines[0].area, 'library');
  assert.equal(routines[0].minute, 1, 'median of 23:58, 00:01, 00:03 is 00:01');
});

test('median minute uses the middle visit', () => {
  const events = [
    ev(at('2026-12-02T11:40:00+08:00'), '/bus'),
    ev(at('2026-12-03T12:20:00+08:00'), '/bus'),
    ev(at('2026-12-04T12:05:00+08:00'), '/bus'),
  ];
  assert.equal(agentRoutinesDueNow(events, now)[0].minute, 12 * 60 + 5);
});

test('opening it just before midnight counts as already opened in this window', () => {
  const late = at('2026-12-08T00:05:00+08:00'); // Tuesday 00:05
  const events = [
    ev(at('2026-12-01T23:58:00+08:00'), '/library'),
    ev(at('2026-12-03T00:01:00+08:00'), '/library'),
    ev(at('2026-12-04T00:03:00+08:00'), '/library'),
    ev(at('2026-12-07T23:55:00+08:00'), '/library'), // ten minutes ago, yesterday's date
  ];
  assert.equal(agentRoutinesDueNow(events.slice(0, 3), late).length, 1);
  assert.deepEqual(agentRoutinesDueNow(events, late), []);
});

test('visits before 05:00 count as the previous night: before and after midnight on one night is one day', () => {
  const late = at('2026-12-08T00:05:00+08:00');
  const events = [
    ev(at('2026-12-02T23:58:00+08:00'), '/library'), // Wed night
    ev(at('2026-12-03T00:03:00+08:00'), '/library'), // still Wed night
    ev(at('2026-12-04T00:01:00+08:00'), '/library'), // Thu night
  ];
  assert.deepEqual(agentRoutinesDueNow(events, late), []);
});

test('Friday-night visits after midnight count as weekday nights', () => {
  const fridayNight = at('2026-12-11T23:50:00+08:00'); // Friday
  const events = [
    ev(at('2026-12-05T00:10:00+08:00'), '/library'), // Saturday 00:10 = Friday night
    ev(at('2026-12-08T23:40:00+08:00'), '/library'), // Tuesday
    ev(at('2026-12-10T00:05:00+08:00'), '/library'), // Thursday 00:05 = Wednesday night
  ];
  assert.equal(agentRoutinesDueNow(events, fridayNight)[0]?.days, 3);
  // Saturday 00:20 is still Friday night, so the same weekday habit applies.
  assert.equal(agentRoutinesDueNow(events, at('2026-12-12T00:20:00+08:00'))[0]?.days, 3);
});

test('Saturday-night visits after midnight count as weekend nights, and 05:00 starts the day', () => {
  const saturdayNight = at('2026-12-13T00:20:00+08:00'); // Sunday 00:20 = Saturday night
  const weekendNights = [
    ev(at('2026-11-29T00:40:00+08:00'), '/library'), // Saturday night
    ev(at('2026-12-05T23:50:00+08:00'), '/library'), // Saturday
    ev(at('2026-12-07T00:30:00+08:00'), '/library'), // Monday 00:30 = Sunday night
  ];
  assert.equal(agentRoutinesDueNow(weekendNights, saturdayNight)[0]?.days, 3);
  // The same Saturday-morning Friday-night visits do not count on the weekend side.
  const fridayNights = [
    ev(at('2026-11-28T00:30:00+08:00'), '/library'),
    ev(at('2026-12-05T00:10:00+08:00'), '/library'),
    ev(at('2026-12-02T00:20:00+08:00'), '/library'),
  ];
  assert.deepEqual(agentRoutinesDueNow(fridayNights, saturdayNight), []);
  // 05:00 on Saturday is Saturday, not Friday night.
  const saturdayMorning = at('2026-12-12T05:10:00+08:00');
  const dawn = [
    ev(at('2026-11-29T05:05:00+08:00'), '/bus'), // Sun
    ev(at('2026-12-05T05:00:00+08:00'), '/bus'), // Sat
    ev(at('2026-12-06T05:00:00+08:00'), '/bus'), // Sun
  ];
  assert.equal(agentRoutinesDueNow(dawn, saturdayMorning)[0]?.days, 3);
  assert.deepEqual(agentRoutinesDueNow(dawn, at('2026-12-11T05:10:00+08:00')), []); // Friday morning
});

test('routines are ordered by days then area and link to safe paths', () => {
  const events = [
    ...[1, 2, 3, 4].map((d) => ev(at(`2026-12-0${d}T12:00:00+08:00`), '/bus')),
    ...weekdayLunch([2, 3, 4]),
    ...[2, 3, 4].map((d) => ev(at(`2026-12-0${d}T12:00:00+08:00`), '/events/1')),
  ];
  const routines = agentRoutinesDueNow(events, now);
  assert.deepEqual(routines.map((r) => [r.area, r.days, r.href]), [
    ['transit', 4, '/bus'],
    ['events', 3, '/events'],
    ['food', 3, '/food'],
  ]);
});

test('malformed now or events never throw', () => {
  assert.deepEqual(agentRoutinesDueNow([], now), []);
  assert.deepEqual(agentRoutinesDueNow(weekdayLunch([2, 3, 4]), Number.NaN), []);
  const bad = [{ at: Number.NaN, area: 'food', label: '', href: '/food' }, ...weekdayLunch([2, 3, 4])];
  assert.equal(agentRoutinesDueNow(bad, now).length, 1);
  assert.doesNotThrow(() => summarizeAgentActivity(bad, now));
});

// --- adversarial review (second engineer) -------------------------------------

test('a shared timetable link is a bearer secret for someone else and is never stored', () => {
  // Real share tokens are randomBytes(16).toString('base64url'): 22 characters,
  // and about 1 in 40 of them has no digit at all.
  for (const token of ['tok-a', 'QwErTyUiOpAsDfGhJkLzXc', 'aB3dE5gH7jK9mN1pQ2rS_-', 'abc']) {
    const event = agentActivityEvent({ at: now, pathname: `/timetable/s/${token}`, label: '王小明的課表' });
    assert.equal(event.area, 'timetable', token);
    assert.equal(event.href, '/timetable', token);
    assert.equal(event.label, '', `${token} label names another person`);
    assert.equal(agentActivityHref(`/timetable/s/${token}/`), '/timetable', token);
  }
  // The user's own timetable keeps its label and path.
  assert.deepEqual(agentActivityEvent({ at: now, pathname: '/timetable', label: '課表' }).href, '/timetable');
  assert.equal(agentActivityEvent({ at: now, pathname: '/timetable', label: '我的課表' }).label, '我的課表');
  assert.equal(agentActivityEvent({ at: now, pathname: '/timetable/settings' }).href, '/timetable/settings');
});

test('a long mixed-case token with no digit is still an identifier', () => {
  assert.equal(agentActivityHref('/lost-found/QwErTyUiOpAsDfGhJk'), '/lost-found');
  assert.equal(agentActivityHref('/library/rooms/AbCdEfGhIjKlMnOpQrSt/book'), '/library/rooms');
  // Ordinary lowercase or kebab-case route words of any length stay.
  for (const path of [
    '/library/interlibraryloans',
    '/library/material-bookmarks-and-notes',
    '/career/internship-fair-autumn',
    '/settings/Notifications',
    '/library/ReadingRoom',
  ]) {
    assert.equal(agentActivityHref(path), path, path);
  }
});

test('dot segments cannot smuggle a private path under a kept area', () => {
  for (const path of ['/food/../dms/u_12345', '/course/%2e%2e/dms/u_12345', '/events/./../dms/u_12345']) {
    const event = agentActivityEvent({ at: now, pathname: path, label: '王小明' });
    assert.equal(event.area, 'messages', path);
    assert.equal(event.href, '/dms', path);
    assert.equal(event.label, '', path);
    assert.equal(agentActivityHref(path), '/dms', path);
  }
  assert.equal(agentActivityHref('/library/./rooms'), '/library/rooms');
  assert.equal(agentActivityHref('/..'), '/');
  // Dots inside a word are not dot segments.
  assert.equal(agentActivityHref('/library/v1.2'), '/library/v1.2');
  assert.equal(agentActivityHref('/course/a..b'), '/course/a..b');
});

test('areas that keep ids still drop e-mail-like segments', () => {
  assert.equal(agentActivityHref('/events/alice@example.com'), '/events');
  assert.equal(agentActivityHref('/course/a%40b.edu.tw/materials'), '/course');
  assert.equal(agentActivityHref('/classroom/course/x/a%4'), '/classroom/course/x');
  for (const path of ['/course/1131_CS101', '/events/2026-spring-fair', '/course/1234567', '/school-lms/homework/12/34']) {
    assert.equal(agentActivityHref(path), path, path);
  }
});

test('staff and unknown pages keep only their first segment', () => {
  assert.equal(agentActivityHref('/admin/students/42'), '/admin');
  assert.equal(agentActivityHref('/teacher/course/1'), '/teacher');
  assert.equal(agentActivityHref('/leave/review/abc'), '/leave');
  assert.equal(agentActivityEvent({ at: now, pathname: '/leave/review/abc' }).area, 'other');
  assert.equal(agentActivityHref('/no-such-page'), '/no-such-page');
  // A route the table knows keeps its depth.
  assert.equal(agentActivityHref('/leave/new'), '/leave/new');
});

test('the scrubbed href always maps back to the area it was recorded under', () => {
  for (const path of ['/classroom/grades/115-1', '/timetable/s/tok', '/food/../dms/x', '/leave/review/1', '/orders/1234567/receipt']) {
    const event = agentActivityEvent({ at: now, pathname: path });
    const back = agentActivityAreaForPath(event.href);
    if (event.area !== 'other') assert.equal(back, event.area, path);
  }
});

test('stored history with null or wrong-typed entries never throws', () => {
  const good = ev(now - 10 * minute, '/food');
  const junk = [null, undefined, 42, 'x', {}, { at: '123', area: 'food', href: '/food' }, { at: Number.NaN }, good];
  const after = recordAgentActivity(junk, ev(now, '/bus'));
  assert.deepEqual(after.map((e) => e.href), ['/food', '/bus']);
  assert.doesNotThrow(() => summarizeAgentActivity(junk, now));
  assert.equal(summarizeAgentActivity(junk, now).current.href, '/food');
  assert.doesNotThrow(() => agentRoutinesDueNow(junk, now));
  assert.deepEqual(recordAgentActivity([], { at: Number.NaN, area: 'food', label: '', href: '/food' }), []);
  assert.deepEqual(summarizeAgentActivity([good], Number.NaN), { current: null, recent: [], frequent: [] });
});

test('recording at the cap and one past it', () => {
  const full = Array.from({ length: AGENT_ACTIVITY_MAX }, (_, i) => ev(now - (AGENT_ACTIVITY_MAX - i) * 3 * minute, `/library/r${i}`));
  const same = recordAgentActivity(full, full.at(-1));
  assert.equal(same, full, 'nothing changed, same array');
  const plus = recordAgentActivity(full, ev(now, '/bus'));
  assert.equal(plus.length, AGENT_ACTIVITY_MAX);
  assert.equal(plus[0].href, '/library/r1');
  assert.equal(plus.at(-1).href, '/bus');
  // A late visit older than everything at the cap falls off rather than evicting newer history.
  const late = recordAgentActivity(full, ev(now - 10 * day, '/food'));
  assert.equal(late.length, AGENT_ACTIVITY_MAX);
  assert.ok(!late.some((e) => e.href === '/food'));
});

test('a routine near 05:00 is not hidden by a visit yesterday morning', () => {
  // Tuesday 04:50: still Monday night. Yesterday (Monday) 05:20 is 23.5 hours ago,
  // not "already opened in this window".
  const dawn = at('2026-12-08T04:50:00+08:00');
  const events = [
    ev(at('2026-12-02T04:50:00+08:00'), '/bus'),
    ev(at('2026-12-03T04:45:00+08:00'), '/bus'),
    ev(at('2026-12-04T04:55:00+08:00'), '/bus'),
    ev(at('2026-12-07T05:20:00+08:00'), '/bus'),
  ];
  assert.equal(agentRoutinesDueNow(events, dawn).length, 1);
  // Twenty minutes ago still counts as already opened.
  assert.deepEqual(agentRoutinesDueNow([...events, ev(dawn - 20 * minute, '/bus')], dawn), []);
});

test('visits either side of 05:00 on different days are different days', () => {
  // Wednesday 05:01, Thursday 05:02 and Friday 04:58 are three mornings, even though
  // Thursday 05:02 and Friday 04:58 fall on the same side of the night shift.
  const tuesdayDawn = at('2026-12-08T05:00:00+08:00');
  const events = [
    ev(at('2026-12-02T05:01:00+08:00'), '/bus'),
    ev(at('2026-12-03T05:02:00+08:00'), '/bus'),
    ev(at('2026-12-04T04:58:00+08:00'), '/bus'),
  ];
  assert.equal(agentRoutinesDueNow(events, tuesdayDawn)[0]?.days, 3);
});

test('routines across a year end and a leap day', () => {
  const newYear = at('2027-01-04T12:10:00+08:00'); // Monday
  const yearEnd = ['2026-12-30', '2026-12-31', '2027-01-01'].map((d) => ev(at(`${d}T12:00:00+08:00`), '/food'));
  assert.equal(agentRoutinesDueNow(yearEnd, newYear)[0]?.days, 3);
  const leap = at('2028-03-01T12:10:00+08:00'); // Wednesday
  const feb = ['2028-02-25', '2028-02-28', '2028-02-29'].map((d) => ev(at(`${d}T12:00:00+08:00`), '/food'));
  assert.equal(agentRoutinesDueNow(feb, leap)[0]?.days, 3);
});

test('an odd window never throws and a zero window needs the exact minute', () => {
  const lunch = weekdayLunch([2, 3, 4], '12:10');
  assert.deepEqual(agentRoutinesDueNow(lunch, now, Number.NaN), []);
  assert.deepEqual(agentRoutinesDueNow(lunch, now, -5), []);
  assert.equal(agentRoutinesDueNow(lunch, now, 0).length, 1);
  assert.equal(agentRoutinesDueNow(weekdayLunch([2, 3, 4]), now, 0).length, 0);
});

test('the summary text inputs: current is never a quiet page even right at 23:59 / 00:00', () => {
  const midnight = at('2026-12-08T00:00:00+08:00');
  const events = record([ev(midnight - 2 * minute, '/classroom/course/1', '微積分'), ev(midnight - 30_000, '/ai-assistant')]);
  const summary = summarizeAgentActivity(events, midnight);
  assert.equal(summary.current, null);
  assert.deepEqual(summary.recent.map((e) => e.label), ['微積分']);
});

// --- ordering -----------------------------------------------------------------

/** Run with a localeCompare that sorts backwards, as a runtime without ICU data might. */
function withReversedLocaleCompare(run) {
  const original = String.prototype.localeCompare;
  String.prototype.localeCompare = function reversed(other) {
    return this < other ? 1 : this > other ? -1 : 0;
  };
  try {
    return run();
  } finally {
    String.prototype.localeCompare = original;
  }
}

test('ties in frequent and in routines are broken by area in code-unit order, whatever the locale', () => {
  const events = [ev(now - day, '/library'), ev(now - day, '/bus'), ev(now - day, '/food')];
  const frequent = withReversedLocaleCompare(() => summarizeAgentActivity(events, now).frequent);
  assert.deepEqual(frequent.map((row) => row.area), ['food', 'library', 'transit']);
  const lunch = [2, 3, 4].flatMap((d) => ['/library', '/food', '/bus'].map((path) => ev(at(`2026-12-0${d}T12:00:00+08:00`), path)));
  const routines = withReversedLocaleCompare(() => agentRoutinesDueNow(lunch, now));
  assert.deepEqual(routines.map((row) => row.area), ['food', 'library', 'transit']);
});
