import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOLD_TO_CONFIRM_MS, HoldToConfirm } from './HoldToConfirm';

function pointer(
  target: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  init: { x?: number; y?: number; pointerType?: string } = {},
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.x ?? 0,
    clientY: init.y ?? 0,
    button: 0,
  });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: init.pointerType ?? 'touch' },
    isPrimary: { value: true },
  });
  act(() => {
    target.dispatchEvent(event);
  });
}

describe('HoldToConfirm', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  function setup(props: { disabled?: boolean } = {}) {
    const onConfirm = vi.fn();
    render(
      <HoldToConfirm onConfirm={onConfirm} {...props}>
        確認繳交這段原文
      </HoldToConfirm>,
    );
    return { onConfirm, button: screen.getByRole('button', { name: '確認繳交這段原文' }) };
  }

  it('confirms once after the full hold', () => {
    const { onConfirm, button } = setup();
    pointer(button, 'pointerdown');
    expect(button.getAttribute('data-holding')).toBe('true');
    act(() => {
      vi.advanceTimersByTime(HOLD_TO_CONFIRM_MS - 1);
    });
    expect(onConfirm).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(button.getAttribute('data-holding')).toBeNull();
    pointer(button, 'pointerup');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('cancels when released early', () => {
    const { onConfirm, button } = setup();
    pointer(button, 'pointerdown');
    act(() => {
      vi.advanceTimersByTime(400);
    });
    pointer(button, 'pointerup');
    expect(button.getAttribute('data-holding')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('cancels when the pointer moves off the button', () => {
    const { onConfirm, button } = setup();
    pointer(button, 'pointerdown');
    pointer(button, 'pointermove', { x: 200, y: 200 });
    expect(button.getAttribute('data-holding')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('cancels on pointercancel', () => {
    const { onConfirm, button } = setup();
    pointer(button, 'pointerdown');
    pointer(button, 'pointercancel');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('lets keyboard and programmatic activation confirm directly', () => {
    const { onConfirm, button } = setup();
    fireEvent.click(button);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('does nothing while disabled', () => {
    const { onConfirm, button } = setup({ disabled: true });
    pointer(button, 'pointerdown');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    fireEvent.click(button);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
