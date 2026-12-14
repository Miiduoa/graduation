import { describe, expect, it } from 'vitest';
import { diningOpenState, sortDiningForLunch } from '@campus/shared/src/diningSort';
import { buildDiningSections, filterDiningSections, DEFAULT_DINING_FILTERS } from './cafeteriaBrowse';

// 2026-12-14 is a Monday; 12:00 Taipei = 04:00 UTC. Lunch sorting uses Taipei time (UTC+8), not the viewer's timezone.
const mondayNoonTaipei = new Date('2026-12-14T04:00:00Z');

describe('dining open state', () => {
  it('reads weekday hours in Taipei time', () => {
    expect(diningOpenState('平日 11:00–14:00', mondayNoonTaipei)).toBe('open');
    expect(diningOpenState('平日 17:00–20:00', mondayNoonTaipei)).toBe('closed');
    expect(diningOpenState('週六 11:00–14:00', mondayNoonTaipei)).toBe('closed');
    expect(diningOpenState('11:00–14:00、17:00–20:00', mondayNoonTaipei)).toBe('open');
  });

  it('keeps unreadable hours unknown instead of guessing', () => {
    expect(diningOpenState('營業時間待確認', mondayNoonTaipei)).toBe('unknown');
    expect(diningOpenState('', mondayNoonTaipei)).toBe('unknown');
    expect(diningOpenState(undefined, mondayNoonTaipei)).toBe('unknown');
  });
});

describe('lunch sorting', () => {
  it('puts open shops first, then nearest, unknown hours before closed', () => {
    const shops = [
      { name: '已打烊近店', openingHours: '平日 07:00–10:00', distanceMeters: 50 },
      { name: '營業中遠店', openingHours: '平日 11:00–14:00', distanceMeters: 800 },
      { name: '時間未確認店', openingHours: '待確認', distanceMeters: 100 },
      { name: '營業中近店', openingHours: '平日 11:00–14:00', distanceMeters: 200 },
      { name: '營業中距離未知店', openingHours: '平日 11:00–14:00' },
    ];
    expect(sortDiningForLunch(shops, mondayNoonTaipei).map((shop) => shop.name)).toEqual([
      '營業中近店',
      '營業中遠店',
      '營業中距離未知店',
      '時間未確認店',
      '已打烊近店',
    ]);
  });
});


describe('cafeteria list default sort', () => {
  it('defaults to open-first and keeps name/price sorts available', () => {
    expect(DEFAULT_DINING_FILTERS.sort).toBe('open');
    const sections = buildDiningSections(
      [
        { id: 'closed', name: '甲店', openingHours: '平日 07:00–10:00' },
        { id: 'open', name: '乙店', openingHours: '平日 11:00–14:00', distanceMeters: 300 },
      ],
      [],
    );
    const sorted = filterDiningSections(sections, DEFAULT_DINING_FILTERS, mondayNoonTaipei);
    expect(sorted.map((section) => section.cafeteria.id)).toEqual(['open', 'closed']);
  });
});
