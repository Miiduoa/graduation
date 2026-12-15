import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { motion } from '../motion/reducedMotion';
import { ToastProvider, useToast } from './Toast';

function ToastControls() {
  const toast = useToast();
  return (
    <>
      <button onClick={() => toast.success('已儲存', '你的變更已儲存。')}>儲存</button>
      <button onClick={() => toast.error('同步失敗', '請稍後再試。')}>同步</button>
      <button onClick={() => toast.info('更新完成')}>更新</button>
      <button onClick={() => toast.showToast({ type: 'info', title: '上傳中', duration: 0 })}>
        上傳
      </button>
      <button onClick={() => toast.showToast({ type: 'warning', title: '待確認', duration: -1 })}>
        保留提示
      </button>
      <button onClick={toast.dismissAll}>清除通知</button>
    </>
  );
}

function renderToasts(maxToasts?: number) {
  return render(
    <ToastProvider maxToasts={maxToasts}>
      <ToastControls />
    </ToastProvider>,
  );
}

const EXIT = motion.duration.exit + 100;

function settleExit() {
  act(() => {
    vi.advanceTimersByTime(EXIT);
  });
}

// A notification whose time is up starts leaving; it is removed once the exit ends.
function expectActive(role: 'status' | 'alert') {
  expect(screen.getByRole(role).closest('[data-leaving]')).toBeNull();
}

function expectLeavingThenRemoved(role: 'status' | 'alert') {
  expect(screen.getByRole(role).closest('[data-leaving]')).not.toBeNull();
  settleExit();
  expect(screen.queryByRole(role)).toBeNull();
}

let visible = true;
let windowFocused = true;

function setVisible(next: boolean) {
  visible = next;
  fireEvent(document, new Event('visibilitychange'));
}

function setWindowFocused(next: boolean) {
  windowFocused = next;
  fireEvent(window, new Event(next ? 'focus' : 'blur'));
}

beforeEach(() => {
  visible = true;
  windowFocused = true;
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() =>
    visible ? 'visible' : 'hidden',
  );
  vi.spyOn(document, 'hasFocus').mockImplementation(() => windowFocused);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ToastProvider', () => {
  it('announces ordinary updates as status and errors as alerts with named dismiss buttons', () => {
    renderToasts();
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    fireEvent.click(screen.getByRole('button', { name: '同步' }));

    expect(screen.getByRole('status').textContent).toContain('已儲存');
    expect(screen.getByRole('alert').textContent).toContain('同步失敗');
    expect(screen.getByRole('alert').getAttribute('aria-atomic')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '關閉通知：已儲存' }));
    expectLeavingThenRemoved('status');
    expectActive('alert');
  });

  it('keeps each notification on its original deadline when another notification appears', () => {
    renderToasts();
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    act(() => vi.advanceTimersByTime(2500));
    fireEvent.click(screen.getByRole('button', { name: '同步' }));

    act(() => vi.advanceTimersByTime(1500));
    expect(screen.getByText('已儲存').closest('[data-leaving]')).not.toBeNull();
    settleExit();
    expect(screen.queryByText('已儲存')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('同步失敗');
    act(() => vi.advanceTimersByTime(4499 - EXIT));
    expectActive('alert');
    act(() => vi.advanceTimersByTime(1));
    expectLeavingThenRemoved('alert');
  });

  it('pauses while hovered or focused and resumes only the remaining time after both leave', () => {
    renderToasts();
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    const notice = screen.getByRole('status').parentElement!;
    const close = screen.getByRole('button', { name: '關閉通知：已儲存' });
    act(() => vi.advanceTimersByTime(1500));

    fireEvent.mouseEnter(notice);
    act(() => vi.advanceTimersByTime(10000));
    expectActive('status');
    fireEvent.focus(close);
    fireEvent.mouseLeave(notice);
    act(() => vi.advanceTimersByTime(10000));
    expectActive('status');

    fireEvent.blur(close, { relatedTarget: screen.getByRole('button', { name: '儲存' }) });
    act(() => vi.advanceTimersByTime(2499));
    expectActive('status');
    act(() => vi.advanceTimersByTime(1));
    expectLeavingThenRemoved('status');
  });

  it('preserves unread time while the window is unfocused', () => {
    renderToasts();
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    act(() => vi.advanceTimersByTime(1500));

    setWindowFocused(false);
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.getByRole('status').textContent).toContain('已儲存');
    expectActive('status');
    expect(vi.getTimerCount()).toBe(0);

    setWindowFocused(true);
    act(() => vi.advanceTimersByTime(2499));
    expectActive('status');
    act(() => vi.advanceTimersByTime(1));
    expectLeavingThenRemoved('status');
  });

  it('waits for both tab visibility and window focus before resuming', () => {
    renderToasts();
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    act(() => vi.advanceTimersByTime(1000));

    setVisible(false);
    setWindowFocused(false);
    act(() => vi.advanceTimersByTime(10000));
    setWindowFocused(true);
    act(() => vi.advanceTimersByTime(10000));
    expectActive('status');

    setWindowFocused(false);
    setVisible(true);
    act(() => vi.advanceTimersByTime(10000));
    expectActive('status');
    setWindowFocused(true);
    act(() => vi.advanceTimersByTime(2999));
    expectActive('status');
    act(() => vi.advanceTimersByTime(1));
    expectLeavingThenRemoved('status');
  });

  it('gives notifications created in a background tab their full reading time on return', () => {
    visible = false;
    windowFocused = false;
    renderToasts();
    fireEvent.click(screen.getByRole('button', { name: '同步' }));
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.getByRole('alert').textContent).toContain('同步失敗');
    expect(vi.getTimerCount()).toBe(0);

    setVisible(true);
    setWindowFocused(true);
    act(() => vi.advanceTimersByTime(5999));
    expectActive('alert');
    act(() => vi.advanceTimersByTime(1));
    expectLeavingThenRemoved('alert');
  });

  it('keeps hover and keyboard reading pauses when the page becomes active again', () => {
    renderToasts();
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    const notice = screen.getByRole('status').parentElement!;
    const close = screen.getByRole('button', { name: '關閉通知：已儲存' });
    act(() => vi.advanceTimersByTime(500));
    fireEvent.mouseEnter(notice);
    fireEvent.focus(close);
    setVisible(false);
    setWindowFocused(false);
    fireEvent.mouseLeave(notice);
    act(() => vi.advanceTimersByTime(10000));

    setVisible(true);
    setWindowFocused(true);
    act(() => vi.advanceTimersByTime(10000));
    expectActive('status');
    fireEvent.blur(close, { relatedTarget: screen.getByRole('button', { name: '儲存' }) });
    act(() => vi.advanceTimersByTime(3499));
    expectActive('status');
    act(() => vi.advanceTimersByTime(1));
    expectLeavingThenRemoved('status');
  });

  it('preserves independent remaining times when several notifications pause together', () => {
    renderToasts();
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    act(() => vi.advanceTimersByTime(1000));
    fireEvent.click(screen.getByRole('button', { name: '同步' }));
    act(() => vi.advanceTimersByTime(1000));
    setVisible(false);
    act(() => vi.advanceTimersByTime(60000));
    setVisible(true);

    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByRole('status').closest('[data-leaving]')).not.toBeNull();
    settleExit();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('同步失敗');
    act(() => vi.advanceTimersByTime(2999 - EXIT));
    expectActive('alert');
    act(() => vi.advanceTimersByTime(1));
    expectLeavingThenRemoved('alert');
  });

  it.each([
    ['上傳', '上傳中'],
    ['保留提示', '待確認'],
  ])('keeps persistent notification %s until explicitly dismissed', (trigger, title) => {
    renderToasts();
    fireEvent.click(screen.getByRole('button', { name: trigger }));
    setWindowFocused(false);
    setVisible(false);
    act(() => vi.advanceTimersByTime(60000));
    setWindowFocused(true);
    setVisible(true);
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.getByRole('status').textContent).toContain(title);
    expect(vi.getTimerCount()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: `關閉通知：${title}` }));
    expectLeavingThenRemoved('status');
  });

  it('cancels removed notification timers when the limit is reached or the list is cleared', () => {
    renderToasts(1);
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    fireEvent.click(screen.getByRole('button', { name: '更新' }));
    expect(screen.queryByText('已儲存')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('更新完成');
    expect(vi.getTimerCount()).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: '清除通知' }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels pending dismissal when the provider unmounts', () => {
    const view = renderToasts();
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not resurrect dismissed notifications after returning from the background', () => {
    const view = renderToasts();
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    setWindowFocused(false);
    fireEvent.click(screen.getByRole('button', { name: '清除通知' }));
    setWindowFocused(true);
    act(() => vi.advanceTimersByTime(60000));
    expect(screen.queryByRole('status')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    setVisible(false);
    fireEvent.click(screen.getByRole('button', { name: '同步' }));
    view.unmount();
    setVisible(true);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('fades a dismissed notification out before removing it, unless motion is reduced', () => {
    try {
      renderToasts();
      fireEvent.click(screen.getByRole('button', { name: '儲存' }));
      fireEvent.click(screen.getByRole('button', { name: '關閉通知：已儲存' }));
      const leaving = screen.getByText('已儲存').closest('[data-leaving]');
      expect(leaving).not.toBeNull();
      expect(leaving?.hasAttribute('inert')).toBe(true);
      // Only the exit fallback is pending; a second dismissal does not start another exit.
      expect(vi.getTimerCount()).toBe(1);
      fireEvent.click(screen.getByRole('button', { name: '關閉通知：已儲存' }));
      expect(vi.getTimerCount()).toBe(1);
      // A transition ending on a child does not remove the toast; its own does.
      fireEvent.transitionEnd(screen.getByRole('button', { name: '關閉通知：已儲存' }));
      expect(screen.getByText('已儲存')).toBeTruthy();
      fireEvent.transitionEnd(leaving as Element);
      expect(screen.queryByText('已儲存')).toBeNull();
      expect(vi.getTimerCount()).toBe(0);

      document.documentElement.dataset.reducedMotion = 'true';
      fireEvent.click(screen.getByRole('button', { name: '儲存' }));
      fireEvent.click(screen.getByRole('button', { name: '關閉通知：已儲存' }));
      expect(screen.queryByText('已儲存')).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      delete document.documentElement.dataset.reducedMotion;
    }
  });

  it('stops counting once an expired notification starts leaving, and removes it when the exit ends', () => {
    renderToasts();
    fireEvent.click(screen.getByRole('button', { name: '儲存' }));
    act(() => vi.advanceTimersByTime(4000));
    expect(screen.getByText('已儲存').closest('[data-leaving]')).not.toBeNull();
    // The reading countdown is gone; only the exit fallback remains.
    expect(vi.getTimerCount()).toBe(1);
    settleExit();
    expect(screen.queryByText('已儲存')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('slides the remaining notifications into place with a transform when the list changes', () => {
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    const originalOffsetTop = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop');
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
    Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
      configurable: true,
      get(this: HTMLElement) {
        const siblings = this.parentElement ? Array.from(this.parentElement.children) : [];
        return Math.max(0, siblings.indexOf(this)) * 60;
      },
    });
    try {
      renderToasts();
      fireEvent.click(screen.getByRole('button', { name: '儲存' }));
      expect(animate).not.toHaveBeenCalled();
      // The new notification enters on top and pushes the first one down a row.
      fireEvent.click(screen.getByRole('button', { name: '同步' }));
      expect(animate).toHaveBeenCalledTimes(1);
      expect(animate).toHaveBeenCalledWith(
        [{ transform: 'translateY(-60px)' }, { transform: 'translateY(0px)' }],
        expect.objectContaining({ duration: expect.any(Number) }),
      );
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'animate');
      if (originalOffsetTop) {
        Object.defineProperty(HTMLElement.prototype, 'offsetTop', originalOffsetTop);
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'offsetTop');
      }
    }
  });
});
