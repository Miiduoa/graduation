import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isImeComposing,
  shouldSubmitOnEnter,
  TOUCH_COMPOSER_QUERY,
  useComposerEnterKey,
  useEnterToSubmit,
} from './imeSafeEnter';

describe('shouldSubmitOnEnter', () => {
  it('submits on Enter and on Ctrl/⌘+Enter', () => {
    expect(shouldSubmitOnEnter({ key: 'Enter' })).toBe(true);
    expect(shouldSubmitOnEnter({ key: 'Enter', ctrlKey: true })).toBe(true);
    expect(shouldSubmitOnEnter({ key: 'Enter', metaKey: true })).toBe(true);
  });

  it('keeps Shift+Enter and Alt+Enter as line breaks', () => {
    expect(shouldSubmitOnEnter({ key: 'Enter', shiftKey: true })).toBe(false);
    expect(shouldSubmitOnEnter({ key: 'Enter', altKey: true })).toBe(false);
  });

  it('never submits while an input method is composing', () => {
    expect(shouldSubmitOnEnter({ key: 'Enter', isComposing: true })).toBe(false);
    expect(shouldSubmitOnEnter({ key: 'Enter', nativeEvent: { isComposing: true } })).toBe(false);
    // Safari confirms a candidate after compositionend with keyCode 229.
    expect(shouldSubmitOnEnter({ key: 'Enter', keyCode: 229 })).toBe(false);
    expect(shouldSubmitOnEnter({ key: 'Enter', nativeEvent: { keyCode: 229 } })).toBe(false);
    expect(isImeComposing({ key: 'Process', keyCode: 229 })).toBe(true);
  });

  it('keeps plain Enter as a line break when a touch composer asks for it', () => {
    const touch = { newlineOnEnter: true };
    expect(shouldSubmitOnEnter({ key: 'Enter' }, touch)).toBe(false);
    // A hardware keyboard on a tablet can still send.
    expect(shouldSubmitOnEnter({ key: 'Enter', ctrlKey: true }, touch)).toBe(true);
    expect(shouldSubmitOnEnter({ key: 'Enter', metaKey: true }, touch)).toBe(true);
    expect(shouldSubmitOnEnter({ key: 'Enter', metaKey: true, isComposing: true }, touch)).toBe(
      false,
    );
    expect(shouldSubmitOnEnter({ key: 'Enter' }, { newlineOnEnter: false })).toBe(true);
  });

  it('ignores other keys', () => {
    expect(shouldSubmitOnEnter({ key: 'a' })).toBe(false);
    expect(shouldSubmitOnEnter({ key: 'NumpadEnter' })).toBe(false);
    expect(shouldSubmitOnEnter({ key: 'Escape' })).toBe(false);
  });
});

function Composer({ onSubmit }: { onSubmit: () => void }) {
  const onKeyDown = useEnterToSubmit(onSubmit);
  return <textarea aria-label="問題" onKeyDown={onKeyDown} />;
}

describe('useEnterToSubmit', () => {
  it('submits on Enter, keeps Shift+Enter and IME confirmation in the field', () => {
    const submit = vi.fn();
    render(<Composer onSubmit={submit} />);
    const field = screen.getByRole('textbox', { name: '問題' });

    const shift = fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
    expect(shift).toBe(true);
    const composing = fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    expect(composing).toBe(true);
    const safari = fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 });
    expect(safari).toBe(true);
    expect(submit).not.toHaveBeenCalled();

    // fireEvent returns false when the handler prevented the default line break.
    const enter = fireEvent.keyDown(field, { key: 'Enter' });
    expect(enter).toBe(false);
    expect(submit).toHaveBeenCalledTimes(1);
  });
});

function stubPointer(coarse: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: coarse,
    media: TOUCH_COMPOSER_QUERY,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => query),
  );
  return {
    set(next: boolean) {
      query.matches = next;
      listeners.forEach((listener) => listener());
    },
  };
}

function TouchAwareComposer({ onSubmit }: { onSubmit: () => void }) {
  const enterKey = useComposerEnterKey();
  const onKeyDown = useEnterToSubmit(onSubmit, enterKey);
  return <textarea aria-label="訊息" enterKeyHint={enterKey.enterKeyHint} onKeyDown={onKeyDown} />;
}

describe('useComposerEnterKey', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends on Enter with a mouse or trackpad', () => {
    stubPointer(false);
    const submit = vi.fn();
    render(<TouchAwareComposer onSubmit={submit} />);
    const field = screen.getByRole('textbox', { name: '訊息' });
    expect(field.getAttribute('enterkeyhint')).toBe('send');
    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('adds a line on Return with touch, labels the key accordingly, and follows a pointer change', () => {
    const pointer = stubPointer(true);
    const submit = vi.fn();
    render(<TouchAwareComposer onSubmit={submit} />);
    const field = screen.getByRole('textbox', { name: '訊息' });
    expect(field.getAttribute('enterkeyhint')).toBe('enter');
    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(true);
    expect(submit).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(field, { key: 'Enter', metaKey: true })).toBe(false);
    expect(submit).toHaveBeenCalledTimes(1);

    act(() => pointer.set(false));
    expect(field.getAttribute('enterkeyhint')).toBe('send');
    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false);
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it('falls back to Enter = send where matchMedia is missing', () => {
    vi.stubGlobal('matchMedia', undefined);
    const submit = vi.fn();
    render(<TouchAwareComposer onSubmit={submit} />);
    fireEvent.keyDown(screen.getByRole('textbox', { name: '訊息' }), { key: 'Enter' });
    expect(submit).toHaveBeenCalledTimes(1);
  });
});
