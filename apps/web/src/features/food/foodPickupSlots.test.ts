import { describe, expect, it } from 'vitest';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import { classMeetingKey } from '@campus/shared/src/timetable/classExceptions';
import { findFoodPickupSlots } from './foodPickupSlots';

const now = Date.parse('2026-11-30T10:00:00+08:00');
const base = {
  schoolId: 'pu',
  academicYear: '115',
  semester: '1',
  batchId: 'test',
  importedAt: '2026-11-29T08:00:00+08:00',
  source: { type: 'paste' as const, line: 1, rawText: '' },
};
function course(
  id: string,
  startTime: string,
  endTime: string,
  patch: Partial<PersonalImportRecord> = {},
): PersonalImportRecord {
  return { ...base, id, kind: 'timetable', title: id, dayOfWeek: 1, startTime, endTime, ...patch };
}
function event(
  startTime: string,
  endTime: string,
  patch: Partial<PersonalImportRecord> = {},
): PersonalImportRecord {
  return {
    ...base,
    id: 'event',
    title: '個人行程',
    kind: 'events',
    date: '2026-11-30',
    startTime,
    endTime,
    allDay: false,
    ...patch,
  };
}
const input = { schoolId: 'pu', now, date: '2026-11-30', durationMinutes: 15 };

describe('findFoodPickupSlots', () => {
  it('finds a gap after both classes and calendar events, leaving ten minutes on each side', () => {
    const records = [
      course('morning', '09:00', '11:00'),
      course('afternoon', '13:00', '14:00'),
      event('11:30', '12:15'),
    ];
    const result = findFoodPickupSlots({ ...input, records });
    expect(result.status).toBe('ready');
    expect(result.slots[0]).toEqual({
      startAt: Date.parse('2026-11-30T12:25:00+08:00'),
      endAt: Date.parse('2026-11-30T12:40:00+08:00'),
      value: '2026-11-30T12:25',
    });
    expect(result.slots).toHaveLength(3);
    expect(findFoodPickupSlots({ ...input, records, pickup: '2026-11-30T12:45' }).overlaps).toBe(
      true,
    );
  });

  it('uses the selected duration and rejects gaps too short to include it', () => {
    const records = [
      course('morning', '09:00', '11:00'),
      course('afternoon', '13:00', '14:00'),
      event('11:30', '12:15'),
    ];
    const result = findFoodPickupSlots({ ...input, records, durationMinutes: 30 });
    expect(result.slots[0].value).toBe('2026-11-30T14:10');
    expect(result.slots[0].endAt - result.slots[0].startAt).toBe(30 * 60_000);
  });

  it('can use a confirmed day with a single class or no meetings without fabricating a timetable', () => {
    expect(
      findFoodPickupSlots({ ...input, records: [course('one', '09:00', '11:00')] }).slots[0].value,
    ).toBe('2026-11-30T11:10');
    expect(
      findFoodPickupSlots({
        ...input,
        records: [course('tomorrow', '09:00', '11:00', { dayOfWeek: 2 })],
      }).slots[0].value,
    ).toBe('2026-11-30T10:30');
    expect(findFoodPickupSlots({ ...input, records: [] }).status).toBe('missing-timetable');
  });

  it('does not use another campus or an old semester as proof of a free day', () => {
    expect(
      findFoodPickupSlots({
        ...input,
        records: [course('other', '09:00', '11:00', { schoolId: 'nthu' })],
      }).status,
    ).toBe('missing-timetable');
    expect(
      findFoodPickupSlots({
        ...input,
        records: [course('old', '09:00', '11:00', { academicYear: '114' })],
      }).status,
    ).toBe('missing-timetable');
    const scoped = findFoodPickupSlots({
      ...input,
      records: [course('pu', '09:00', '11:00'), event('00:00', '23:59', { schoolId: 'nthu' })],
    });
    expect(scoped.slots[0].value).toBe('2026-11-30T11:10');
  });

  it('keeps all-day and overnight events occupied with exclusive all-day end dates', () => {
    const records = [course('tomorrow', '09:00', '11:00', { dayOfWeek: 2 })];
    const allDay = event('', '', { allDay: true, startTime: undefined, endTime: undefined });
    expect(findFoodPickupSlots({ ...input, records: [...records, allDay] }).slots).toEqual([]);
    expect(
      findFoodPickupSlots({
        ...input,
        records: [...records, { ...allDay, date: '2026-11-29', endDate: '2026-11-30' }],
      }).slots[0].value,
    ).toBe('2026-11-30T10:30');
    const overnight = event('23:00', '11:00', { date: '2026-11-29', endDate: '2026-11-30' });
    expect(findFoodPickupSlots({ ...input, records: [...records, overnight] }).slots[0].value).toBe(
      '2026-11-30T11:10',
    );
  });

  it('honors class moves and cancellations from the shared timetable engine', () => {
    const original = course('moved', '09:00', '11:00');
    const change = {
      id: 'move',
      courseKey: classMeetingKey(original),
      originalDate: '2026-11-30',
      original,
      createdAt: '2026-11-29T00:00:00Z',
      kind: 'move' as const,
      date: '2026-11-30',
      startTime: '10:00',
      endTime: '12:00',
    };
    const result = findFoodPickupSlots({
      ...input,
      records: [{ ...original, classExceptions: [change] }],
    });
    expect(result.slots[0].value).toBe('2026-11-30T12:10');
    const cancelled = findFoodPickupSlots({
      ...input,
      records: [{ ...original, classExceptions: [{ ...change, kind: 'cancel' }] }],
    });
    expect(cancelled.slots[0].value).toBe('2026-11-30T10:30');
  });

  it.each([
    [course('unplaced', '', '', { startTime: undefined, endTime: undefined, periodLabel: '待定' })],
    [course('class', '09:00', '11:00'), event('11:00', '')],
    [course('class', '09:00', '11:00'), event('11:00', '12:00', { date: '2026-02-30' })],
  ])('withholds suggestions for incomplete source times', (...records) => {
    expect(findFoodPickupSlots({ ...input, records }).status).toBe('incomplete');
  });

  it.each(['2026-11-29', '2026-12-07', '2026-02-30', 'not-a-date'])(
    'rejects unsupported date %s',
    (date) => {
      expect(
        findFoodPickupSlots({ ...input, date, records: [course('class', '09:00', '11:00')] })
          .status,
      ).toBe('invalid-date');
    },
  );

  it('does not extend the last pickup past the planning day', () => {
    expect(
      findFoodPickupSlots({
        ...input,
        now: Date.parse('2026-11-30T21:30:00+08:00'),
        records: [course('class', '09:00', '11:00')],
      }).slots,
    ).toEqual([]);
  });
});
