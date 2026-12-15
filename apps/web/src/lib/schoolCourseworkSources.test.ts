import { describe, expect, it } from 'vitest';
import { schoolCourseworkGapCopy } from './schoolCourseworkSources';

describe('schoolCourseworkGapCopy', () => {
  it('names the failed source instead of a generic partial banner', () => {
    expect(schoolCourseworkGapCopy([
      { courseId: null, area: 'announcements', message: '全校公告暫時無法讀取。' },
    ])).toBe('全校公告暫時無法讀取。');
    expect(schoolCourseworkGapCopy([
      { courseId: 12, area: 'homework', message: '部分作業暫時無法讀取。' },
    ])).toBe('部分作業暫時無法讀取。');
  });

  it('keeps the generic line only when no enabled source named a failure', () => {
    expect(schoolCourseworkGapCopy([])).toBe('部分學校課務尚未取得。');
  });

  it('joins distinct failed areas without dropping either source', () => {
    expect(schoolCourseworkGapCopy([
      { courseId: null, area: 'announcements', message: '全校公告暫時無法讀取。' },
      { courseId: 12, area: 'homework', message: '資料庫管理的作業尚未完整讀取，請重新整理。' },
    ])).toBe('全校公告暫時無法讀取。資料庫管理的作業尚未完整讀取，請重新整理。');
  });
});
