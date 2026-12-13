import { describe, expect, it } from 'vitest';
import { parsePersonalImport } from '@campus/shared';
import {
  prepareTimetableImage,
  readMeetingText,
  readTimetableOcr,
} from '@campus/shared/src/imports/timetableImage';

/** One OCR word as a Tesseract TSV level-5 row. */
function word(text: string, x: number, y: number, w = text.length * 30, h = 30, confidence = 95) {
  return ['5', '1', '1', '1', String(y), '1', x, y, w, h, confidence, text].join('\t');
}
const tsv = (...rows: string[]) => rows.join('\n');

function parse(text: string | null) {
  expect(text).not.toBeNull();
  return parsePersonalImport(text!, {
    kind: 'timetable',
    schoolId: 'pu',
    academicYear: '115',
    semester: '1',
    periodProfile: 'pu',
    source: { type: 'screenshot', name: 'test.png' },
  }).rows.map((row) => [row.title, row.dayOfWeek, row.startPeriod, row.endPeriod, row.location ?? '']);
}

describe('readMeetingText', () => {
  it('reads the course list time column', () => {
    expect(readMeetingText('二(Tue) 3, 4:PH303')).toEqual([{ day: 2, start: 3, end: 4, room: 'PH303' }]);
    expect(readMeetingText('一(Mon) 2,3,4:PH217')).toEqual([{ day: 1, start: 2, end: 4, room: 'PH217' }]);
  });

  it('trusts the English day when OCR misreads the Chinese one', () => {
    expect(readMeetingText('=(Wed) 5,6,7:PH113')[0]).toMatchObject({ day: 3, start: 5, end: 7 });
    expect(readMeetingText('一(Tue)3, 4:PH303')[0]).toMatchObject({ day: 2 });
  });
});

describe('readTimetableOcr', () => {
  it('reads an unruled weekly grid from its weekday header and period labels', () => {
    const header = ['星期一', '星期二', '星期三', '星期四', '星期五'].map((day, i) => word(day, 300 + i * 340, 100, 99));
    const labels = [1, 2, 3, 4].map((period) => word(`第${period}節`, 30, 200 + (period - 1) * 120, 90));
    const times = ['08:10-09:00', '09:10-10:00', '10:10-11:00', '11:10-12:00'].map((time, i) =>
      word(time, 20, 240 + i * 120, 140, 20));
    const text = readTimetableOcr(
      tsv(
        ...header,
        ...labels,
        ...times,
        // 作業系統 in periods 2–4 on Monday, one block per period.
        ...[1, 2, 3].flatMap((row) => [
          word('作業系統', 250, 190 + row * 120, 120),
          word('2645', 250, 225 + row * 120, 58, 20),
          word('主顧217', 270, 250 + row * 120, 110, 22),
        ]),
        word('計算機概論(二)', 590, 310, 200),
        word('計算機概論(二)', 590, 430, 200),
      ),
      { tables: [] },
    );
    expect(parse(text)).toEqual([
      ['作業系統', 1, 2, 4, '主顧217'],
      ['計算機概論(二)', 2, 2, 3, ''],
    ]);
  });

  it('spans a merged ruled cell across every period it covers', () => {
    // Columns: label, 一…五; only 四 of the header was read. The cell under 一 spans periods 1–3.
    const table = {
      xs: [0, 200, 500, 800, 1100, 1400, 1700],
      ys: [0, 60, 160, 260, 360],
      joined: [
        [false, false, false, false, false, false],
        [false, true, false, false, false, false],
        [false, true, false, false, false, false],
      ],
    };
    const text = readTimetableOcr(
      tsv(
        word('四', 1230, 15),
        word('1', 90, 95, 15),
        word('8:10-9:00', 40, 130, 120, 20),
        word('9:10-10:00', 40, 230, 120, 20),
        word('10:10-11:00', 40, 330, 120, 20),
        word('作業系統', 210, 190, 120),
        word('/', 335, 190, 8),
        word('馬宏論', 350, 190, 90),
        word('主顧217(PH217)', 210, 230, 200),
      ),
      { tables: [table] },
    );
    expect(parse(text)).toEqual([['作業系統', 1, 1, 3, '主顧217(PH217)']]);
  });

  it('reads a course list by its header columns and course codes', () => {
    const text = readTimetableOcr(
      tsv(
        word('選課代號', 20, 20, 120),
        word('科目', 300, 20, 60),
        word('學分', 600, 20, 60),
        word('上課時間地點', 800, 20, 180),
        word('2599', 20, 120, 70),
        word('計算機概論(二', 300, 105, 200),
        word('INTRODUCTION', 300, 140, 200, 24),
        word('2', 620, 120, 15),
        word('二(Tue)', 800, 120, 90),
        word('3,', 920, 120, 20),
        word('4:PH303', 950, 120, 110),
        word('2647', 20, 220, 70),
        word('專案實作(一)', 300, 205, 180),
        word('2', 620, 220, 15),
      ),
      { tables: [] },
    );
    const rows = parse(text);
    expect(rows[0]).toEqual(['計算機概論(二)', 2, 3, 4, 'PH303']);
    expect(rows[1]?.[0]).toBe('專案實作(一)');
    expect(rows[1]?.[1]).toBeUndefined();
  });

  it('returns null when nothing looks like a timetable', () => {
    expect(readTimetableOcr(tsv(word('收據', 10, 10), word('總計 120 元', 10, 60)), { tables: [] })).toBeNull();
  });
});

describe('prepareTimetableImage', () => {
  function ruledImage() {
    const width = 900, height = 420;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    const ink = (x: number, y: number) => data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
    const xs = [10, 300, 600, 890], ys = [10, 110, 210, 310, 410];
    for (const y of ys) for (let x = 10; x <= 890; x++) for (let d = 0; d < 2; d++) ink(x, y + d);
    for (const x of xs) for (let y = 10; y <= 411; y++) for (let d = 0; d < 2; d++) ink(x + d, y);
    // Remove the rule between rows 1 and 2 in the middle column: a merged cell.
    for (let x = 302; x < 600; x++) for (let d = 0; d < 2; d++) data.fill(255, ((210 + d) * width + x) * 4, ((210 + d) * width + x) * 4 + 3);
    return { width, height, data };
  }

  it('finds the ruled grid, its merged cells, and erases the rules', () => {
    const prepared = prepareTimetableImage(ruledImage());
    expect(prepared.tables).toHaveLength(1);
    const [table] = prepared.tables;
    expect(table.xs).toHaveLength(4);
    expect(table.ys).toHaveLength(5);
    expect(table.joined[1]).toEqual([false, true, false]);
    const s = prepared.scale;
    const at = (x: number, y: number) => prepared.data[(Math.round(y * s) * prepared.width + Math.round(x * s)) * 4];
    expect(at(150, 110)).toBe(255);
    expect(at(300, 60)).toBe(255);
  });

  it('turns a coloured page background white but keeps text dark', () => {
    const width = 400, height = 200;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) data.set([200, 190, 230, 255], i * 4);
    for (let y = 90; y < 110; y++) for (let x = 100; x < 140; x++) data.set([20, 20, 20, 255], (y * width + x) * 4);
    const prepared = prepareTimetableImage({ width, height, data });
    const s = prepared.scale;
    expect(prepared.data[(Math.round(20 * s) * prepared.width + Math.round(20 * s)) * 4]).toBe(255);
    expect(prepared.data[(Math.round(100 * s) * prepared.width + Math.round(120 * s)) * 4]).toBeLessThan(60);
  });
});
