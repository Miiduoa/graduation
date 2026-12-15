import { describe, expect, it } from 'vitest';
import {
  schoolCourseworkGapCopy,
  schoolCourseworkHomeworkDetails,
  schoolCourseworkNoticeErrors,
} from './schoolCourseworkSources';
import type { TronClassSyncError } from './tronClassIntegrationTypes';

const homework = (
  courseId: number,
  name: string,
  extra: Partial<TronClassSyncError> = {},
): TronClassSyncError => ({
  courseId,
  area: 'homework',
  message: `${name}的作業尚未完整讀取，請重新整理。`,
  kind: 'transient',
  courseScope: 'current',
  courseName: name,
  ...extra,
});

describe('schoolCourseworkGapCopy', () => {
  it('names the failed source instead of a generic partial banner', () => {
    expect(
      schoolCourseworkGapCopy([
        { courseId: null, area: 'announcements', message: '全校公告暫時無法讀取。' },
      ]),
    ).toBe('全校公告暫時無法讀取。');
    expect(
      schoolCourseworkGapCopy([
        { courseId: 12, area: 'homework', message: '部分作業暫時無法讀取。' },
      ]),
    ).toBe('部分作業暫時無法讀取。');
  });

  it('does not invent a banner when nothing failed', () => {
    expect(schoolCourseworkGapCopy([])).toBe('');
    expect(schoolCourseworkNoticeErrors([])).toEqual([]);
  });

  it('summarises one current-term homework miss with the course name', () => {
    expect(schoolCourseworkGapCopy([homework(12, '資料庫管理')])).toBe(
      '資料庫管理的作業暫時讀不到。',
    );
  });

  it('summarises two or more current-term homework misses in one line', () => {
    expect(
      schoolCourseworkGapCopy([
        homework(12, '統計學(一)'),
        homework(13, '專案實作(二)'),
        homework(14, '藝術經典與美學素養'),
      ]),
    ).toBe('有 3 門課的作業暫時讀不到，請重試。');
  });

  it('ignores old-term and shared-space homework errors', () => {
    expect(
      schoolCourseworkGapCopy([
        homework(1, '112-2 英文(二)重要通知', { courseScope: 'non_course' }),
        homework(2, '109(1)營養代謝', { courseScope: 'past' }),
      ]),
    ).toBe('');
    expect(
      schoolCourseworkNoticeErrors([
        homework(1, '112-2 英文(二)重要通知', { courseScope: 'non_course' }),
        homework(2, '109(1)營養代謝', { courseScope: 'past' }),
      ]),
    ).toEqual([]);
  });

  it('keeps a site-wide announcement miss next to the homework summary', () => {
    expect(
      schoolCourseworkGapCopy([
        { courseId: null, area: 'announcements', message: '全校公告暫時無法讀取。' },
        homework(12, '資料庫管理'),
      ]),
    ).toBe('2 項學校課務尚未完整讀取，請重新整理。');
  });

  it('does not treat skipped rows as unread courses', () => {
    expect(
      schoolCourseworkGapCopy([
        homework(12, '統計學(一)', {
          kind: 'partial',
          message: '統計學(一)有 1 筆作業資料無法解析。',
        }),
      ]),
    ).toBe('');
  });

  it('does not surface the budget progress line as a banner', () => {
    expect(
      schoolCourseworkGapCopy([
        {
          courseId: null,
          area: 'homework',
          message: '已讀 1／共 4 門。',
          kind: 'transient',
          courseScope: 'current',
        },
        homework(12, '統計學(一)'),
        homework(13, '專案實作(二)'),
      ]),
    ).toBe('有 2 門課的作業暫時讀不到，請重試。');
    expect(
      schoolCourseworkNoticeErrors([
        {
          courseId: null,
          area: 'homework',
          message: '已讀 1／共 4 門。',
          kind: 'transient',
          courseScope: 'current',
        },
      ]),
    ).toEqual([]);
  });

  it('lists at most five course names in the collapsed details', () => {
    const errors = Array.from({ length: 12 }, (_, index) =>
      homework(index + 1, `課程${index + 1}`),
    );
    expect(schoolCourseworkHomeworkDetails(errors)).toEqual({
      labels: ['課程1', '課程2', '課程3', '課程4', '課程5'],
      extra: 7,
    });
  });

  it('joins distinct failed areas without dropping either source', () => {
    expect(schoolCourseworkGapCopy([
      { courseId: null, area: 'announcements', message: '全校公告暫時無法讀取。' },
      { courseId: 12, area: 'homework', message: '資料庫管理的作業尚未完整讀取，請重新整理。' },
    ])).toBe('2 項學校課務尚未完整讀取，請重新整理。');
  });
});
