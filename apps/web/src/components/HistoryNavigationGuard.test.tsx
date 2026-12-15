import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HISTORY_NAVIGATION_ATTRIBUTE,
  HISTORY_NAVIGATION_HOLD_MS,
  HistoryNavigationGuard,
} from './HistoryNavigationGuard';

describe('HistoryNavigationGuard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    document.documentElement.removeAttribute(HISTORY_NAVIGATION_ATTRIBUTE);
  });

  it('marks the document while a back/forward navigation settles, then clears it', () => {
    render(<HistoryNavigationGuard />);
    const root = document.documentElement;
    expect(root.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(root.getAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe('true');

    act(() => {
      vi.advanceTimersByTime(HISTORY_NAVIGATION_HOLD_MS - 1);
    });
    expect(root.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(root.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);
  });

  it('extends the hold when popstate fires again', () => {
    render(<HistoryNavigationGuard />);
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
      vi.advanceTimersByTime(HISTORY_NAVIGATION_HOLD_MS - 100);
      window.dispatchEvent(new PopStateEvent('popstate'));
      vi.advanceTimersByTime(HISTORY_NAVIGATION_HOLD_MS - 100);
    });
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(true);
  });

  it('removes the listener and the attribute on unmount', () => {
    const view = render(<HistoryNavigationGuard />);
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    view.unmount();
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);
  });
});
