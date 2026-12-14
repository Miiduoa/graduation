import { describe, expect, it } from 'vitest';
import { decodeTronClassDatedMeetings } from '@campus/shared/src/tronClassSchedule';

const meeting = { date: '2026-12-14', startTime: '09:10', endTime: '12:00', location: '主顧303' };

describe('TronClass dated meeting contract', () => {
  it('accepts an empty date-range response and canonical, distinct occurrences', () => {
    expect(decodeTronClassDatedMeetings([])).toEqual([]);
    expect(decodeTronClassDatedMeetings([
      { ...meeting, date: '2026-12-21' }, meeting, { ...meeting, location: ' 主顧303 ' },
    ])).toEqual([meeting, { ...meeting, date: '2026-12-21' }]);
  });

  it.each([
    null,
    { meetings: [meeting] },
    [null],
    [{ ...meeting, date: '2026-02-30' }],
    [{ ...meeting, date: '2026/12/14' }],
    [{ ...meeting, date: '2026-12-14T01:10:00Z' }],
    [{ ...meeting, startTime: '9:10' }],
    [{ ...meeting, startTime: '25:10' }],
    [{ ...meeting, startTime: '09:60' }],
    [{ ...meeting, endTime: '09:10' }],
    [{ ...meeting, startTime: '23:00', endTime: '01:00' }],
    [{ ...meeting, endTime: undefined }],
    [{ ...meeting, location: 123 }],
    [{ ...meeting, location: 'x'.repeat(301) }],
    [{ ...meeting, repeats: 'weekly' }],
    Array.from({ length: 501 }, () => meeting),
  ])('rejects malformed dates, times or fields without producing a recurring fallback (%#)', (value) => {
    expect(decodeTronClassDatedMeetings(value)).toBeNull();
  });

  it('validates leap days and does not merge distinct rooms or clock ranges', () => {
    expect(decodeTronClassDatedMeetings([{ ...meeting, date: '2028-02-29' }])).toHaveLength(1);
    expect(decodeTronClassDatedMeetings([{ ...meeting, date: '2027-02-29' }])).toBeNull();
    expect(decodeTronClassDatedMeetings([meeting,
      { ...meeting, location: '主顧304' }, { ...meeting, endTime: '11:00' },
    ])).toHaveLength(3);
  });
});
