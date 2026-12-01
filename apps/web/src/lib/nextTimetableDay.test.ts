import { describe, expect, it } from 'vitest';
import { buildPersonalToday, classMeetingKey, type ClassException, type PersonalImportRecord } from '@campus/shared';
import { nextTimetableDay } from '@campus/shared/src/nextTimetableDay';
import { currentTimetableTermKey } from '@campus/shared/src/todayPriority';

const monday: PersonalImportRecord = {
  id: 'db', batchId: 'import', importedAt: '', kind: 'timetable', schoolId: 'pu',
  academicYear: '115', semester: '1', title: '資料庫', dayOfWeek: 1,
  startTime: '08:00', endTime: '09:00', location: '主顧樓 303',
  source: { type: 'paste', line: 1, rawText: '' },
};
const preview = (clock: string, records: PersonalImportRecord[]) => {
  const options = { schoolId: 'pu', now: new Date(clock) };
  const today = buildPersonalToday(records, {
    ...options, termKey: currentTimetableTermKey(records, options.schoolId, options.now),
  });
  return nextTimetableDay(records, options, today);
};
const change = (overrides: Partial<ClassException>): ClassException => ({
  id: 'monday-change', originalDate: '2026-12-07', original: monday, kind: 'cancel',
  courseKey: classMeetingKey(monday), createdAt: '', ...overrides,
});

describe('next teaching day', () => {
  it('appears at the exact end of the last class and includes the same weekday next week', () => {
    expect(preview('2026-11-30T07:59:00+08:00', [monday])).toBeNull();
    expect(preview('2026-11-30T08:59:00+08:00', [monday])).toBeNull();
    expect(preview('2026-11-30T09:00:00+08:00', [monday])).toMatchObject({
      date: '2026-12-07', dayLabel: '12/7（週一）', entries: [{ row: { id: 'db' } }],
    });
  });

  it('uses the Taipei date, updated room and all concurrent first meetings', () => {
    const records = [
      { ...monday, classExceptions: [change({ kind: 'room', location: '新教室' })] },
      { ...monday, id: 'other', title: '會計學', startTime: '08:00', endTime: '09:30' },
    ];
    // 00:01 Sunday in Taipei, still Saturday in UTC.
    expect(preview('2026-12-05T16:01:00Z', records)).toMatchObject({
      date: '2026-12-07', dayLabel: '明天（週一）',
      entries: [{ row: { location: '新教室' }, conflict: true }, { row: { id: 'other' }, conflict: true }],
    });
  });

  it('skips cancelled meetings and respects an overnight makeup through its end', () => {
    const records = [{ ...monday, classExceptions: [change({
      kind: 'move', date: '2026-12-09', endDate: '2026-12-10', startTime: '23:30', endTime: '01:00',
    })] }];
    expect(preview('2026-12-06T21:00:00+08:00', records)).toMatchObject({
      date: '2026-12-09', entries: [{ startTime: '23:30', endTime: '01:00' }],
    });
    expect(preview('2026-12-10T00:30:00+08:00', records)).toBeNull();
    expect(preview('2026-12-10T01:00:00+08:00', records)?.date).toBe('2026-12-14');
    expect(preview('2026-12-06T21:00:00+08:00', [
      { ...monday, classExceptions: [change({ kind: 'cancel' })] },
    ])).toBeNull();
  });

  it('limits predictions to a complete schedule in the selected school and current term', () => {
    const tonight = '2026-12-06T19:00:00+08:00';
    expect(preview(tonight, [{ ...monday, academicYear: '114' }])).toBeNull();
    expect(preview(tonight, [{ ...monday, schoolId: 'ncku' }])).toBeNull();
    expect(preview(tonight, [monday, { ...monday, id: 'unknown', dayOfWeek: undefined }])).toBeNull();
    expect(preview('2027-01-31T22:00:00+08:00', [monday])).toBeNull();
    const undated = { ...monday, academicYear: '未填', semester: '未填' };
    expect(preview(tonight, [undated])).toBeNull();
    expect(preview(tonight, [{ ...undated, id: 'manual:db' }])?.date).toBe('2026-12-07');
  });
});
