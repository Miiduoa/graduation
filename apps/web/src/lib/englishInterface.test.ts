import { describe, expect, it } from 'vitest';
import table from './i18n/en.json';
import { createEnglishTranslator } from './englishInterface';

const translate = createEnglishTranslator({
  切換校園: 'Switch campus',
  不限校園: 'All campuses',
  課表: 'Timetable',
  的相關服務: 'related services',
  設定: 'Settings',
});

describe('english interface', () => {
  it('swaps whole phrases and keeps surrounding whitespace', () => {
    expect(translate('設定')).toBe('Settings');
    expect(translate('  課表\n')).toBe('  Timetable\n');
  });

  it('translates labels composed from known phrases', () => {
    expect(translate('切換校園：不限校園')).toBe('Switch campus: All campuses');
    expect(translate('課表的相關服務')).toBe('Timetable related services');
  });

  it('formats dates, weekdays and counts written in code', () => {
    expect(translate('12 月 12 日・星期六')).toBe('Dec 12 · Saturday');
    expect(translate('2026年3月5日')).toBe('Mar 5, 2026');
    expect(translate('30 分鐘')).toBe('30 min');
  });

  it('leaves text without Chinese and unknown words alone', () => {
    expect(translate('nuni')).toBe('nuni');
    expect(translate('魑魅')).toBe('魑魅');
    expect(translate('課表魑魅')).toBe('課表魑魅');
    expect(translate('課表與設定')).toBe('Timetable and Settings');
  });

  it('ships an English entry for every shell phrase', () => {
    const entries = table as Record<string, string>;
    for (const phrase of ['跳到主要內容', '不限校園', '選擇你的學校']) {
      expect(entries[phrase], phrase).toMatch(/[A-Za-z]/);
    }
    for (const [zh, en] of Object.entries(entries)) {
      expect(typeof en, zh).toBe('string');
      expect(en.trim(), zh).not.toBe('');
    }
  });
});
