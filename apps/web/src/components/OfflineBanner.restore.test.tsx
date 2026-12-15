import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfflineBanner, RESTORED_NOTICE_MS } from './OfflineBanner';

const OFFLINE = '目前沒有網路連線，恢復連線後再試。';
const RESTORED = '裝置已恢復網路連線，可以再試一次。';

function fire(type: 'offline' | 'online') {
  act(() => {
    window.dispatchEvent(new Event(type));
  });
}

describe('OfflineBanner restored notice', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('clears the restored announcement but keeps the live region mounted', () => {
    render(<OfflineBanner />);
    fire('offline');
    expect(screen.getByRole('status').textContent).toBe(OFFLINE);

    fire('online');
    expect(screen.getByRole('status').textContent).toBe(RESTORED);

    act(() => {
      vi.advanceTimersByTime(RESTORED_NOTICE_MS - 1);
    });
    expect(screen.getByRole('status').textContent).toBe(RESTORED);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    const region = screen.getByRole('status');
    expect(region.textContent).toBe('');
    expect(region.getAttribute('aria-live')).toBe('polite');
  });

  it('announces a later outage after the notice has cleared', () => {
    render(<OfflineBanner />);
    fire('offline');
    fire('online');
    act(() => {
      vi.advanceTimersByTime(RESTORED_NOTICE_MS);
    });
    fire('offline');
    expect(screen.getByRole('status').textContent).toBe(OFFLINE);
  });

  it('does not clear the offline message when the connection drops again', () => {
    render(<OfflineBanner />);
    fire('offline');
    fire('online');
    act(() => {
      vi.advanceTimersByTime(RESTORED_NOTICE_MS - 100);
    });
    fire('offline');
    act(() => {
      vi.advanceTimersByTime(RESTORED_NOTICE_MS);
    });
    expect(screen.getByRole('status').textContent).toBe(OFFLINE);
  });
});
