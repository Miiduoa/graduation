import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { isImeComposing, shouldSubmitOnEnter, useEnterToSubmit } from './imeSafeEnter';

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
