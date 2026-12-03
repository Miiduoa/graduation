// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextProvidenceSceneWakeDelay, subscribeProvidenceSceneClock } from './providenceReferenceSceneClock';
import type { DatedProvidenceBatch } from './providenceReferenceScene';

const first: DatedProvidenceBatch = {
  observedDate: '2026-12-01', expiresAt: Date.parse('2026-12-08T00:00:00Z'), buildings: [],
};
const second: DatedProvidenceBatch = {
  observedDate: '2026-12-03', expiresAt: Date.parse('2026-12-10T00:00:00Z'), buildings: [],
};
const batches = [first, second];
let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('multi-batch reference scene clock', () => {
  it('keeps the newer batch clock active after the older one expires', () => {
    expect(nextProvidenceSceneWakeDelay('pu', batches, first.expiresAt - 1)).toBe(1);
    expect(nextProvidenceSceneWakeDelay('pu', batches, first.expiresAt)).toBe(30_000);
    expect(nextProvidenceSceneWakeDelay('pu', batches, second.expiresAt - 1)).toBe(1);
    expect(nextProvidenceSceneWakeDelay('pu', batches, second.expiresAt)).toBeNull();
  });

  it('rejects other schools, invalid dates, extended retention and invalid clocks', () => {
    expect(nextProvidenceSceneWakeDelay('other', batches, first.expiresAt - 1)).toBeNull();
    expect(nextProvidenceSceneWakeDelay('pu', batches, NaN)).toBeNull();
    expect(nextProvidenceSceneWakeDelay('pu', [null, { ...first, observedDate: '2026-11-31' },
      { ...first, expiresAt: second.expiresAt }], first.expiresAt - 1)).toBeNull();
    expect(nextProvidenceSceneWakeDelay('pu', [second], Date.parse('2026-12-02T23:59:59.999Z'))).toBe(1);
  });

  it('notifies at both exact deadlines and stops after the final batch', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.setSystemTime(first.expiresAt - 1);
    const notify = vi.fn();
    cleanup = subscribeProvidenceSceneClock('pu', batches, notify);
    expect(notify).toHaveBeenLastCalledWith(first.expiresAt - 1);
    vi.advanceTimersByTime(1);
    expect(notify).toHaveBeenLastCalledWith(first.expiresAt);
    expect(vi.getTimerCount()).toBe(1);
    vi.setSystemTime(second.expiresAt - 30_000);
    vi.advanceTimersByTime(30_000);
    expect(notify).toHaveBeenLastCalledWith(second.expiresAt);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('suspends Safari pagehide even when document is visible and reconciles on pageshow', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.setSystemTime(first.expiresAt - 1);
    const notify = vi.fn();
    cleanup = subscribeProvidenceSceneClock('pu', batches, notify);
    window.dispatchEvent(new Event('pagehide'));
    expect(vi.getTimerCount()).toBe(0);
    vi.setSystemTime(first.expiresAt);
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(notify).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('pageshow'));
    expect(notify).toHaveBeenLastCalledWith(first.expiresAt);
    expect(vi.getTimerCount()).toBe(1);
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
    window.dispatchEvent(new Event('focus'));
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('does not run a timer in a hidden tab and rechecks on visibility return', () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.setSystemTime(first.expiresAt - 1);
    const notify = vi.fn();
    cleanup = subscribeProvidenceSceneClock('pu', batches, notify);
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(vi.getTimerCount()).toBe(0);
    vi.setSystemTime(second.expiresAt);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(notify).toHaveBeenLastCalledWith(second.expiresAt);
    expect(vi.getTimerCount()).toBe(0);
  });
});
