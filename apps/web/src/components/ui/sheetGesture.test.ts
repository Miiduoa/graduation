import { describe, expect, it } from 'vitest';
import {
  SHEET_RUBBER_LIMIT,
  releaseVelocity,
  sheetOffset,
  shouldDismissSheet,
} from './sheetGesture';

describe('sheetOffset', () => {
  it('follows the finger downward', () => {
    expect(sheetOffset(30)).toBe(30);
    expect(sheetOffset(0)).toBe(0);
  });

  it('resists upward pulls and never passes the limit', () => {
    expect(sheetOffset(-10)).toBeLessThan(0);
    expect(sheetOffset(-10)).toBeGreaterThan(-10);
    expect(sheetOffset(-100000)).toBeGreaterThan(-SHEET_RUBBER_LIMIT);
    expect(sheetOffset(-200)).toBeLessThan(sheetOffset(-50));
  });
});

describe('releaseVelocity', () => {
  it('measures px per ms over the last 100ms', () => {
    expect(releaseVelocity([{ t: 0, y: 0 }, { t: 50, y: 25 }])).toBeCloseTo(0.5);
  });

  it('ignores older samples and lone samples', () => {
    expect(
      releaseVelocity([{ t: 0, y: 0 }, { t: 500, y: 100 }, { t: 550, y: 105 }]),
    ).toBeCloseTo(0.1);
    expect(releaseVelocity([{ t: 0, y: 0 }])).toBe(0);
    expect(releaseVelocity([])).toBe(0);
  });
});

describe('shouldDismissSheet', () => {
  it('dismisses on a downward flick', () => {
    expect(shouldDismissSheet(100, 0.8, 500)).toBe(true);
    expect(shouldDismissSheet(10, 0.8, 500)).toBe(false);
  });

  it('dismisses a slow drag only past 40% of the height', () => {
    expect(shouldDismissSheet(250, 0, 500)).toBe(true);
    expect(shouldDismissSheet(100, 0, 500)).toBe(false);
  });

  it('never dismisses on an upward flick', () => {
    expect(shouldDismissSheet(300, -0.5, 500)).toBe(false);
  });
});
