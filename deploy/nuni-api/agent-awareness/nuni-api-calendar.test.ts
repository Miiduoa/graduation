import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { classDate, currentTermClassCalendarMeetings } from './nuni-api-calendar.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

function identifier(source: string, ...parts: unknown[]): string {
  return `${source}:${createHash('sha256').update(JSON.stringify(parts)).digest('hex')}`;
}

test('class meetings keep the Web collector observation ids', () => {
  const mondayNoon = new Date('2026-12-07T12:00:00+08:00');
  assert.equal(classDate(mondayNoon), '2026-12-07');
  const row = {
    id: 'class-db',
    kind: 'timetable',
    title: '資料庫',
    schoolId: 'pu',
    academicYear: '115',
    semester: '1',
    dayOfWeek: 1,
    startTime: '08:10',
    endTime: '09:00',
  };
  const result = currentTermClassCalendarMeetings([row], 'pu', mondayNoon);
  assert.equal(result.hasCurrentTerm, true);
  assert.equal(result.unplacedCount, 0);
  assert.equal(result.classes.length, 1);
  assert.equal(result.classes[0].id, 'class-db');
  assert.equal(
    identifier('calendar', 'class', result.classes[0].id, classDate(mondayNoon)),
    identifier('calendar', 'class', 'class-db', '2026-12-07'),
  );
  assert.equal(result.classes[0].startAt, Date.parse('2026-12-07T08:10:00+08:00'));
});

test('period-mapped timetable rows still produce class observations', () => {
  const mondayNoon = new Date('2026-12-07T12:00:00+08:00');
  const result = currentTermClassCalendarMeetings([{
    id: 'class-period',
    kind: 'timetable',
    title: '程式設計',
    schoolId: 'pu',
    academicYear: '115',
    semester: '1',
    dayOfWeek: 1,
    startPeriod: 1,
    endPeriod: 2,
  }], 'pu', mondayNoon);
  assert.equal(result.classes.length, 1);
  assert.equal(result.classes[0].id, 'class-period');
  assert.equal(result.classes[0].startAt, Date.parse('2026-12-07T08:10:00+08:00'));
  assert.equal(result.classes[0].endAt, Date.parse('2026-12-07T10:00:00+08:00'));
});

test('the packaged calendar reader expands classes instead of skipping timetable rows', () => {
  const source = readFileSync(join(HERE, 'nuni-api-sources.ts'), 'utf8');
  assert.match(source, /identifier\('calendar', 'class'/);
  assert.match(source, /currentTermClassCalendarMeetings/);
  assert.doesNotMatch(source, /event\.kind === 'timetable'\) \{ partial = true; continue; \}/);
});
