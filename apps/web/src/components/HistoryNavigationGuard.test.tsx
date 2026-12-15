import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HISTORY_NAVIGATION_ATTRIBUTE,
  HISTORY_NAVIGATION_HOLD_MS,
  HISTORY_NAVIGATION_SETTLE_MS,
  HistoryNavigationGuard,
} from './HistoryNavigationGuard';

const route = vi.hoisted(() => ({ pathname: '/', search: '' }));

vi.mock('next/navigation', () => ({
  usePathname: () => route.pathname,
  useSearchParams: () => new URLSearchParams(route.search),
}));

/** The browser has already moved to `url` when popstate fires. */
function popTo(url: string) {
  window.history.replaceState(null, '', url);
  act(() => {
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
}

describe('HistoryNavigationGuard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    route.pathname = '/';
    route.search = '';
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    window.history.replaceState(null, '', '/');
    document.documentElement.removeAttribute(HISTORY_NAVIGATION_ATTRIBUTE);
  });

  it('holds the mark until the route commits, however slow, then clears it', () => {
    const view = render(<HistoryNavigationGuard />);
    const root = document.documentElement;
    expect(root.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);

    popTo('/study');
    expect(root.getAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe('true');

    // A slow load: well past the old fixed 700ms hold.
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(root.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(true);

    route.pathname = '/study';
    view.rerender(<HistoryNavigationGuard />);
    expect(root.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(true);

    act(() => {
      vi.advanceTimersByTime(HISTORY_NAVIGATION_SETTLE_MS - 1);
    });
    expect(root.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(root.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);
  });

  it('treats a query-only step as a route change', () => {
    const view = render(<HistoryNavigationGuard />);
    popTo('/?tab=2');
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(true);

    route.search = 'tab=2';
    view.rerender(<HistoryNavigationGuard />);
    act(() => {
      vi.advanceTimersByTime(HISTORY_NAVIGATION_SETTLE_MS);
    });
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);
  });

  it('falls back to a timeout when the route never commits', () => {
    render(<HistoryNavigationGuard />);
    popTo('/study');

    act(() => {
      vi.advanceTimersByTime(HISTORY_NAVIGATION_HOLD_MS - 1);
    });
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);
  });

  it('extends the fallback when popstate fires again', () => {
    render(<HistoryNavigationGuard />);
    popTo('/study');
    act(() => {
      vi.advanceTimersByTime(HISTORY_NAVIGATION_HOLD_MS - 100);
    });
    popTo('/life');
    act(() => {
      vi.advanceTimersByTime(HISTORY_NAVIGATION_HOLD_MS - 100);
    });
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(true);
  });

  it('ignores a hash-only popstate', () => {
    render(<HistoryNavigationGuard />);
    popTo('/#section');
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);
  });

  it('removes the listener and the attribute on unmount', () => {
    const view = render(<HistoryNavigationGuard />);
    popTo('/study');
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(true);
    view.unmount();
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);

    popTo('/life');
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);
  });
});
