/* eslint-disable @typescript-eslint/no-require-imports */
/* global require, __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
const original = require.extensions['.ts'];
require.extensions['.ts'] = (mod, filename) => {
  const options = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 };
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: options }).outputText,
    filename,
  );
};
const {
  parseLectureWatchRequest,
  formatLectureWatchWindow,
  buildLectureAvailability,
  lectureOccurrence,
  lectureFitsAvailability,
  readLectureWatch,
} = require('../src/lectureWatch.ts');
const { matchesLectureWatchEdit, parseLectureWatchEdit } = require('../src/assistantWatchRules.ts');
const { resolveAssistantServiceIntent } = require('../src/assistantServices.ts');
const {
  lectureRuleId,
  lectureRuleSchool,
  readAssignmentWatch,
} = require('../src/assistantWatchRules.ts');
const { classMeetingKey } = require('../src/timetable/classExceptions.ts');
require.extensions['.ts'] = original;
const w = { weekday: 3, startMinute: 720, endMinute: 1080 };
const now = new Date('2026-12-05T00:00:00Z');
const wed = '2026-12-09';
const time = (clock, date = wed) => Date.parse(date + 'T' + clock + ':00+08:00');
const base = {
  id: 'private-id',
  title: 'Private title',
  schoolId: 'pu',
  academicYear: '115',
  semester: '1',
  batchId: 'batch',
  importedAt: now.toISOString(),
  source: { type: 'paste', line: 1, rawText: 'private source' },
};
const monday = { ...base, kind: 'timetable', dayOfWeek: 1, startTime: '13:00', endTime: '14:00' };
const meeting = { ...monday, id: 'wed-class', dayOfWeek: 3, startTime: '14:00', endTime: '15:20' };
const event = { ...base, kind: 'events', date: wed, startTime: '13:00', endTime: '14:00' };
function saved(records) {
  return {
    version: 1,
    enabled: true,
    ...w,
    sourceId: 'client-web',
    schoolId: 'pu',
    availability: buildLectureAvailability(records, 'pu', w, now),
  };
}

test('the actual request becomes a removable weekly condition; compound or one-off instructions do not', () => {
  const input = '週三下午我有空，又有我關注的講座就提醒我';
  assert.deepEqual(parseLectureWatchRequest(input), w);
  assert.deepEqual(resolveAssistantServiceIntent(input).lectureWatch, w);
  for (const variation of [
    '如果我週三下午有空，剛好又有我追蹤的演講，就通知我。',
    '幫我記住這個條件：每週三下午如果有我關注的講座，而且我有空的時候請提醒我',
  ]) {
    assert.deepEqual(parseLectureWatchRequest(variation), w);
  }
  assert.equal(resolveAssistantServiceIntent(input).service.id, 'lecture-watch');
  assert.equal(formatLectureWatchWindow(w), '每週三下午 12:00–18:00（台灣時間）');
  assert.deepEqual(
    parseLectureWatchRequest('每個禮拜天晚上有我追蹤的演講，而且我有空，請通知我。'),
    { weekday: 7, startMinute: 1080, endMinute: 1320 },
  );
  for (const s of [
    '下週三下午我有空，又有我關注的講座就提醒我',
    input + '，並幫我報名',
    '不要' + input,
    '週三下午我很忙，有講座就提醒我',
    '每週三的講座有什麼？',
  ])
    assert.equal(parseLectureWatchRequest(s), null);
});

test('separates publication, deadlines, cancellations and ambiguous times from the actual lecture', () => {
  const source = {
    title: 'AI 講座',
    body: '報名截止：2026/12/08 15:00。講座時間：115年12月9日（週三）13:00–16:00。',
    publishedAt: now,
  };
  assert.deepEqual(lectureOccurrence(source), { startAt: time('13:00'), endAt: time('16:00') });
  for (const body of [
    '報名時間：2026/12/09 13:00–16:00',
    '講座時間：2026/02/30 13:00–16:00',
    '講座時間：2026/12/09（六）13:00–16:00',
    '活動時間：2026/12/09 13:00',
    '講座時間：2026/12/09 13:00–16:00 UTC',
    '講座時間：2026/12/09 13:00–16:00 或 18:00–20:00',
    '講座時間：2026/12/09 13:00–16:00。講座時間：2026/12/16 14:00–16:00',
    '活動時間：2026/12/09 18:00–17:00',
    '講座時間：2026/12/09 13:00–16:00。講座已延期。',
  ]) {
    assert.equal(lectureOccurrence({ ...source, body }), null, body);
  }
  assert.equal(lectureOccurrence({ ...source, title: '原講座取消' }), null);
  assert.equal(lectureOccurrence({ ...source, startsAt: '2026-12-09', endsAt: null }), null);
  assert.equal(lectureOccurrence({ ...source, startsAt: null, endsAt: null }), null);
  assert.deepEqual(
    lectureOccurrence({
      title: 'AI 的未來',
      eventKind: 'lecture',
      startsAt: '2026-12-09T14:00:00+08:00',
      endsAt: '2026-12-09T15:00:00+08:00',
    }),
    { startAt: time('14:00'), endAt: time('15:00') },
  );
  assert.equal(
    lectureOccurrence({ title: '一般社團公告', body: '活動時間：2026/12/09 14:00-15:00' }),
    null,
  );
  assert.deepEqual(
    lectureOccurrence({
      title: 'Quantum Seminar',
      startsAt: { toMillis: () => time('14:00') },
      endsAt: '2026-12-09T07:00:00Z',
    }),
    { startAt: time('14:00'), endAt: time('15:00') },
  );
});

test('subtracts the union of actual class and calendar occupancy; the entire lecture must fit', () => {
  const watch = saved([
    meeting,
    event,
    { ...event, title: 'other school', schoolId: 'fcu', startTime: '15:20', endTime: '18:00' },
  ]);
  assert.deepEqual(watch.availability.days[wed], [720, 780, 920, 1080]);
  assert.equal(lectureFitsAvailability(watch, time('15:20'), time('18:00')), true);
  assert.equal(lectureFitsAvailability(watch, time('12:00'), time('13:00')), true);
  for (const [a, b] of [
    ['13:00', '14:00'],
    ['14:30', '16:00'],
    ['11:59', '12:10'],
    ['17:00', '18:01'],
  ]) {
    assert.equal(lectureFitsAvailability(watch, time(a), time(b)), false);
  }
  assert.equal(
    lectureFitsAvailability(watch, time('15:20', '2026-12-16'), time('16:00', '2026-12-16')),
    true,
  );
  assert.ok(readLectureWatch(watch, 'tw-pu'));
  assert.equal(readLectureWatch(watch, 'fcu'), null);
  assert.doesNotMatch(JSON.stringify(watch.availability), /private|title|batch|wed-class|campus/i);
  assert.ok(watch.availability.throughDate < '2027-02-01');
});

test('covers cancellations and moved classes, all-day exclusive end, uncertain timetable and damaged events', () => {
  const exception = {
    id: 'x',
    courseKey: classMeetingKey(meeting),
    originalDate: wed,
    original: meeting,
    kind: 'cancel',
    createdAt: now.toISOString(),
  };
  assert.deepEqual(
    saved([{ ...meeting, classExceptions: [exception] }]).availability.days[wed],
    [720, 1080],
  );
  const move = { ...exception, kind: 'move', date: wed, startTime: '16:00', endTime: '17:00' };
  assert.deepEqual(
    saved([{ ...meeting, classExceptions: [move] }]).availability.days[wed],
    [720, 960, 1020, 1080],
  );
  const allDay = {
    ...base,
    kind: 'events',
    date: '2026-12-08',
    endDate: '2026-12-10',
    allDay: true,
  };
  assert.equal(saved([monday, allDay]).availability.days[wed], undefined);
  assert.deepEqual(
    saved([monday, { ...allDay, endDate: wed }]).availability.days[wed],
    [720, 1080],
  );
  for (const rows of [
    [],
    [event],
    [{ ...meeting, academicYear: '112' }],
    [monday, { ...event, startTime: '' }],
    [monday, { ...meeting, dayOfWeek: 0 }],
    [{ ...meeting, classExceptions: [{ ...exception, originalDate: '2026-12-08' }] }],
  ]) {
    assert.equal(saved(rows).availability.days[wed], undefined);
  }
  const valid = saved([monday]);
  for (const slots of [
    [0, 1080],
    [720, 1000, 950, 1080],
    [720, 900, 1020],
    ['720', 1080],
    [720, 1081],
  ]) {
    const damaged = { ...valid, availability: { ...valid.availability, days: { [wed]: slots } } };
    assert.equal(lectureFitsAvailability(damaged, time('13:00'), time('14:00')), false);
    assert.equal(readLectureWatch(damaged, 'pu'), null);
  }
});

test('routes creation, targeted changes, and listing independently', () => {
  assert.deepEqual(resolveAssistantServiceIntent('週三下午有空就提醒我關注的講座').lectureWatch, w);
  const assignment = resolveAssistantServiceIntent('作業明天到期但我還沒交就提醒我');
  assert.equal(assignment.service.id, 'assignment-due-watch');
  for (const q of ['如果明天截止的作業我尚未繳交，請提醒我', '每天提醒我明天到期但還沒交的作業']) {
    assert.equal(resolveAssistantServiceIntent(q).service.id, assignment.service.id);
  }
  for (const [q, expected] of [
    ['把講座改到週四', { weekday: 4 }],
    ['把週三的講座改為星期四', { fromWeekday: 3, weekday: 4 }],
    ['請把講座提醒從週三移到週日', { fromWeekday: 3, weekday: 7 }],
  ]) {
    const result = resolveAssistantServiceIntent(q);
    assert.equal(result.service.id, 'lecture-watch');
    assert.deepEqual(result.lectureWatchEdit, expected);
    assert.equal(result.lectureWatch, undefined);
  }
  assert.equal(resolveAssistantServiceIntent('我有哪些提醒條件？').service.id, 'watch-rules');
  for (const q of [
    '我有哪些明天到期還沒交的作業？',
    '作業明天到期但我已經交了就提醒我',
    '把講座改到週四並刪除作業提醒',
    '把老師的作業改到週四',
    '不要把講座改到週四',
    '週三下午有空就提醒我關注的講座再幫我報名',
  ]) {
    assert.equal(resolveAssistantServiceIntent(q), null, q);
  }
});

test('legacy and additional lecture IDs resolve to their own campus; homework has an independent schema', () => {
  const id = lectureRuleId('tw-pu', 'rule_123');
  assert.equal(id, 'pu~rule_123');
  assert.equal(lectureRuleSchool(id), 'pu');
  assert.equal(lectureRuleSchool('pu'), 'pu');
  for (const invalid of [
    'tw-pu',
    'tw-pu~rule_123',
    'pu~short',
    'pu~rule_123~ignored',
    'pu~',
    'guest',
    'pu/school',
  ]) {
    assert.equal(lectureRuleSchool(invalid), null, invalid);
  }
  assert.throws(() => lectureRuleId('guest', 'rule_123'));
  assert.throws(() => lectureRuleId('pu', 'bad/path'));
  const row = { version: 1, enabled: true, kind: 'unsubmitted-due-tomorrow', schoolId: 'pu' };
  assert.deepEqual(readAssignmentWatch({ ...row, updatedAt: new Date() }, 'tw-pu'), row);
  for (const invalid of [
    null,
    { ...row, version: 2 },
    { ...row, enabled: false },
    { ...row, schoolId: 'fcu' },
    { ...row, kind: 'lecture' },
  ])
    assert.equal(readAssignmentWatch(invalid, 'pu'), null);
});

test('two explicit conditions in a single message retain both proposals and accept no extra action', () => {
  for (const input of [
    '同時幫我記住這兩條條件：「週三下午有空就提醒我關注的講座」跟「作業明天到期但我還沒交就提醒我」',
    '作業明天到期但我還沒交就提醒我；週三下午有空就提醒我關注的講座',
    '週三下午有空就提醒我關注的講座，另外作業明天到期但我還沒交也要提醒我',
  ]) {
    const result = resolveAssistantServiceIntent(input);
    assert.equal(result?.service.id, 'watch-rules', input);
    assert.equal(result.assignmentWatchRequested, true);
    assert.deepEqual(result.lectureWatch, w);
  }
  assert.equal(
    resolveAssistantServiceIntent(
      '週三下午有空就提醒我關注的講座，作業明天到期但我還沒交就提醒我，再幫我繳交',
    ),
    null,
  );
});

test('a spoken source weekday and period selects just that rule and leaves its hours intact', () => {
  const edit = parseLectureWatchEdit('把週三下午的講座改到週四');
  assert.deepEqual(edit, { weekday: 4, fromWeekday: 3, fromStartMinute: 720 });
  const siblings = [w, { weekday: 3, startMinute: 480, endMinute: 720 }, { ...w, weekday: 4 }];
  assert.deepEqual(
    siblings.filter((rule) => matchesLectureWatchEdit(rule, edit)),
    [w],
  );
  assert.deepEqual(
    siblings.filter((rule) => matchesLectureWatchEdit(rule, { weekday: 4 })),
    siblings,
  );
  assert.equal(parseLectureWatchEdit('把週三下午的講座改到週四上午'), null);
});
