import { act, cleanup, fireEvent, render } from '@testing-library/react';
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

  it('ignores a hash-only popstate when the router path is decoded and the URL is encoded', () => {
    route.pathname = '/café/menu';
    route.search = 'tag=a%20b&q=x+y';
    render(<HistoryNavigationGuard />);
    // Percent-encoded path, trailing slash, '+' vs %20 and a different parameter order.
    popTo('/caf%C3%A9/menu/?q=x%20y&tag=a+b#top');
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);
  });

  it('ignores a hash-only popstate when the router path is encoded and the URL is decoded', () => {
    route.pathname = '/caf%C3%A9/menu';
    render(<HistoryNavigationGuard />);
    popTo('/café/menu#top');
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);
  });

  it('ignores a hash-only popstate on a path with a trailing slash', () => {
    route.pathname = '/study';
    render(<HistoryNavigationGuard />);
    popTo('/study/#section');
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);
  });

  it('keeps a malformed escape comparable instead of throwing', () => {
    route.pathname = '/100%';
    render(<HistoryNavigationGuard />);
    popTo('/100%#section');
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);
  });

  it('still marks a real change between differently encoded URLs', () => {
    route.pathname = '/café/menu';
    route.search = 'q=x+y';
    render(<HistoryNavigationGuard />);
    popTo('/caf%C3%A9/other');
    expect(document.documentElement.getAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe('true');

    // A literal '+' (%2B) is not a space.
    popTo('/caf%C3%A9/menu?q=x%2By');
    expect(document.documentElement.getAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe('true');
  });

  it('clears the mark on the next link click', () => {
    render(<HistoryNavigationGuard />);
    popTo('/study');
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(true);

    const anchor = document.createElement('a');
    anchor.href = '/life';
    anchor.addEventListener('click', (event) => event.preventDefault());
    document.body.appendChild(anchor);
    act(() => {
      anchor.click();
    });
    anchor.remove();
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(false);
  });

  it('keeps the mark for non-link clicks and modified link clicks', () => {
    render(<HistoryNavigationGuard />);
    popTo('/study');

    const button = document.createElement('button');
    const anchor = document.createElement('a');
    anchor.href = '/life';
    anchor.addEventListener('click', (event) => event.preventDefault());
    document.body.append(button, anchor);

    act(() => {
      button.click();
    });
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(true);

    act(() => {
      fireEvent.click(anchor, { ctrlKey: true });
    });
    expect(document.documentElement.hasAttribute(HISTORY_NAVIGATION_ATTRIBUTE)).toBe(true);

    button.remove();
    anchor.remove();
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
