import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMinuteClock } from './useMinuteClock';

function Clock({ label }: { label: string }) {
  const now = useMinuteClock();
  return <p aria-label={label}>{now === null ? 'unknown' : new Date(now).toISOString()}</p>;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-06T08:00:30.000Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('shares one minute timer across every reader and updates them together at the boundary', () => {
  const timeouts = vi.spyOn(globalThis, 'setTimeout');
  const intervals = vi.spyOn(globalThis, 'setInterval');
  render(
    <>
      {Array.from({ length: 30 }, (_, index) => (
        <Clock key={index} label={`row-${index}`} />
      ))}
    </>,
  );
  expect(intervals).not.toHaveBeenCalled();
  expect(timeouts).toHaveBeenCalledTimes(1);
  const before = screen.getByLabelText('row-0').textContent;
  expect(new Date(before!).getUTCMinutes()).toBe(0);

  act(() => {
    vi.advanceTimersByTime(29_000);
  });
  expect(screen.getByLabelText('row-29').textContent).toBe(before);

  act(() => {
    vi.advanceTimersByTime(1_100);
  });
  const after = screen.getByLabelText('row-0').textContent!;
  expect(new Date(after).getUTCMinutes()).toBe(1);
  expect(screen.getByLabelText('row-29').textContent).toBe(after);
});

it('stops its timer once nobody reads the clock', () => {
  const clear = vi.spyOn(globalThis, 'clearTimeout');
  const view = render(<Clock label="only" />);
  view.unmount();
  expect(clear).toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
