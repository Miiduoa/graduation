import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sheet } from './Sheet';

vi.mock('./modalSession', () => ({
  openModalSession: vi.fn(() => vi.fn()),
  isOutsideDialog: vi.fn(() => false),
}));

let height: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(500);
});

afterEach(() => {
  height.mockRestore();
  vi.useRealTimers();
  delete document.documentElement.dataset.reducedMotion;
  cleanup();
});

function pointer(type: string, clientY: number) {
  return new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
}

function renderSheet(onClose = vi.fn()) {
  render(
    <Sheet isOpen onClose={onClose} title="標題">
      <p>內容</p>
    </Sheet>,
  );
  const dialog = document.querySelector('dialog') as HTMLDialogElement;
  const handle = dialog.querySelector('[data-sheet-handle]') as HTMLElement;
  return { dialog, handle, onClose };
}

function drag(handle: HTMLElement, distance: number) {
  fireEvent(handle, pointer('pointerdown', 100));
  fireEvent(handle, pointer('pointermove', 100 + distance));
  fireEvent(handle, pointer('pointerup', 100 + distance));
}

describe('Sheet', () => {
  it('renders nothing while closed', () => {
    render(
      <Sheet isOpen={false} onClose={() => {}} title="標題">
        <p>內容</p>
      </Sheet>,
    );
    expect(screen.queryByText('內容')).toBeNull();
  });

  it('labels the dialog with its title', () => {
    const { dialog } = renderSheet();
    const labelledBy = dialog.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy as string)?.textContent).toBe('標題');
    expect(screen.getByText('內容')).toBeTruthy();
  });

  it('closes from the close button and from Escape', () => {
    const { dialog, onClose } = renderSheet();
    fireEvent.click(screen.getByLabelText('關閉視窗'));
    expect(onClose).toHaveBeenCalledTimes(1);
    const cancel = new Event('cancel', { cancelable: true });
    fireEvent(dialog, cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('follows a drag and springs back when released short of the threshold', () => {
    const { dialog, handle, onClose } = renderSheet();
    fireEvent(handle, pointer('pointerdown', 100));
    fireEvent(handle, pointer('pointermove', 110));
    expect(dialog.style.transform).toBe('translateY(10px)');
    fireEvent(handle, pointer('pointerup', 110));
    expect(dialog.style.transform).toBe('');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('slides out, then closes, when dragged far enough', () => {
    vi.useFakeTimers();
    const { dialog, handle, onClose } = renderSheet();
    drag(handle, 400);
    expect(dialog.style.transform).toBe('translateY(100%)');
    expect(onClose).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes at once when motion is reduced', () => {
    document.documentElement.dataset.reducedMotion = 'true';
    const { handle, onClose } = renderSheet();
    drag(handle, 400);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onClose once when the close button is used during the exit animation', () => {
    vi.useFakeTimers();
    const { dialog, handle, onClose } = renderSheet();
    drag(handle, 400);
    expect(dialog.style.transform).toBe('translateY(100%)');
    fireEvent.click(screen.getByLabelText('關閉視窗'));
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    // The parent kept the sheet open, so it comes back on screen.
    expect(dialog.style.transform).toBe('');
  });

  it('calls onClose once when Escape is pressed during the exit animation', () => {
    vi.useFakeTimers();
    const { dialog, handle, onClose } = renderSheet();
    drag(handle, 400);
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog.style.transform).toBe('');
  });

  it('settles back under reduced motion when the parent keeps the sheet open', () => {
    document.documentElement.dataset.reducedMotion = 'true';
    const { dialog, handle, onClose } = renderSheet();
    drag(handle, 400);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog.style.transform).toBe('');
    expect(dialog.style.transition).toBe('');
    expect(dialog.dataset.dragging).toBeUndefined();
  });

  it('does not start a drag from the close button', () => {
    const { dialog, onClose } = renderSheet();
    const close = screen.getByLabelText('關閉視窗');
    fireEvent(close, pointer('pointerdown', 100));
    fireEvent(close, pointer('pointermove', 500));
    fireEvent(close, pointer('pointerup', 500));
    expect(dialog.style.transform).toBe('');
    expect(onClose).not.toHaveBeenCalled();
  });
});
