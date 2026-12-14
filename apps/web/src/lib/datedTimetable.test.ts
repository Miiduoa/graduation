import { expect, it } from 'vitest';
import { buildPersonalToday, type PersonalImportRecord } from '@campus/shared';
import { nextTimetableDay } from '@campus/shared/src/nextTimetableDay';
import { previewPersonalCalendar } from '@campus/shared/src/timetable/personalCalendarExport';
import { classMeetingKey } from '@campus/shared/src/timetable/classExceptions';

function meeting(patch: Partial<PersonalImportRecord> = {}): PersonalImportRecord {
  return {
    id: 'dated-class', kind: 'timetable', title: '單次專題實作', schoolId: 'pu', academicYear: '115', semester: '1',
    date: '2026-12-14', dayOfWeek: 1, startTime: '09:00', endTime: '11:30', location: '主顧 301',
    source: { type: 'file', name: 'TronClass', line: 1, rawText: '' }, batchId: 'tronclass', importedAt: '',
    ...patch,
  };
}
const options = { schoolId: 'pu', termKey: '115|1' };

it('shows a dated lesson only on its actual Taipei date, never on the same weekday in later weeks', () => {
  const records = [meeting()];
  const today = buildPersonalToday(records, { ...options, now: new Date('2026-12-14T08:00:00+08:00') });
  expect(today.today).toHaveLength(1);
  expect(today.today[0]).toMatchObject({ startTime: '09:00', endTime: '11:30' });
  expect(buildPersonalToday(records, { ...options, now: new Date('2026-12-21T08:00:00+08:00') }).today).toEqual([]);
  const after = buildPersonalToday(records, { ...options, now: new Date('2026-12-14T12:00:00+08:00') });
  expect(nextTimetableDay(records, { schoolId: 'pu', now: new Date('2026-12-14T12:00:00+08:00') }, after)).toBeNull();
});

it('exports each dated lesson once even when the export covers multiple weeks', () => {
  const preview = previewPersonalCalendar([meeting()], { ...options, start: '2026-12-01', end: '2026-12-31' });
  expect(preview.events).toHaveLength(1);
  expect(preview.events[0].originalDate).toBe('2026-12-14');
});

it.each([
  { date: '2026-02-30' },
  { date: '2026-12-14', dayOfWeek: 2 },
  { date: '' },
])('does not turn an invalid dated lesson into a weekly course: %j', patch => {
  const result = buildPersonalToday([meeting(patch)], { ...options, now: new Date('2026-12-14T08:00:00+08:00') });
  expect(result.today).toEqual([]);
  expect(result.unplacedCount).toBe(1);
  const preview = previewPersonalCalendar([meeting(patch)], { ...options, start: '2026-12-01', end: '2026-12-31' });
  expect(preview.events).toEqual([]);
  expect(preview.skipped).toHaveLength(1);
});

it('continues to show real recurring lessons weekly when the source has no date', () => {
  const course = meeting();
  delete course.date;
  expect(buildPersonalToday([course], { ...options, now: new Date('2026-12-21T08:00:00+08:00') }).today).toHaveLength(1);
});

it('applies a move only to the dated source occurrence', () => {
  const original = meeting();
  const record = meeting({ classExceptions: [{ id: 'moved', kind: 'move', courseKey: classMeetingKey(original),
    originalDate: '2026-12-14', date: '2026-12-16', startTime: '13:00', endTime: '14:00',
    createdAt: '2026-12-12T00:00:00Z', original }] });
  const originalDay = buildPersonalToday([record], { ...options, now: new Date('2026-12-14T08:00:00+08:00') });
  expect(originalDay.today).toEqual([]);
  const moved = buildPersonalToday([record], { ...options, now: new Date('2026-12-16T08:00:00+08:00') });
  expect(moved.today).toHaveLength(1);
  expect(moved.today[0]).toMatchObject({ startTime: '13:00', endTime: '14:00', originalDate: '2026-12-14' });
  expect(buildPersonalToday([record], { ...options, now: new Date('2026-12-23T08:00:00+08:00') }).today).toEqual([]);
});

it('shows an identical manual weekly class once on the dated lesson day without deleting later manual weeks', () => {
  const manual = meeting({ id: 'manual:mine' });
  delete manual.date;
  const records = [manual, meeting()];
  const day = buildPersonalToday(records, { ...options, now: new Date('2026-12-14T08:00:00+08:00') });
  expect(day.today).toHaveLength(1);
  expect(day.today[0].row.id).toBe('dated-class');
  expect(day.today[0].conflict).toBe(false);
  const next = buildPersonalToday(records, { ...options, now: new Date('2026-12-21T08:00:00+08:00') });
  expect(next.today).toHaveLength(1);
  expect(next.today[0].row.id).toBe('manual:mine');
  expect(records).toHaveLength(2);
});
