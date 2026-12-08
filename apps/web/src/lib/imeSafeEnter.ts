import { useCallback } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

/**
 * The parts of a keyboard event that decide what Enter means. Accepts native
 * KeyboardEvents and React keyboard events (which expose `nativeEvent`).
 */
export type EnterKeyEventLike = {
  key: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean; keyCode?: number };
};

/**
 * True while an input method (注音、倉頡、拼音…) is composing. Enter then
 * confirms the candidate. Safari reports the confirming keydown after
 * `compositionend` with keyCode 229 instead of `isComposing`.
 */
export function isImeComposing(event: EnterKeyEventLike): boolean {
  return Boolean(
    event.isComposing ||
    event.nativeEvent?.isComposing ||
    event.keyCode === 229 ||
    event.nativeEvent?.keyCode === 229,
  );
}

/**
 * Enter submits; Shift+Enter (or Alt+Enter) inserts a line break; Ctrl/⌘+Enter
 * also submits. Enter that confirms an IME candidate never submits.
 */
export function shouldSubmitOnEnter(event: EnterKeyEventLike): boolean {
  if (event.key !== 'Enter') return false;
  if (isImeComposing(event)) return false;
  if (event.shiftKey || event.altKey) return false;
  return true;
}

/** onKeyDown handler for composers: prevents the line break and submits when Enter means "send". */
export function createEnterToSubmitHandler<T extends Element = HTMLTextAreaElement>(
  onSubmit: () => void,
) {
  return (event: ReactKeyboardEvent<T>) => {
    if (!shouldSubmitOnEnter(event)) return;
    event.preventDefault();
    onSubmit();
  };
}

/** Hook form of createEnterToSubmitHandler with a stable identity per onSubmit. */
export function useEnterToSubmit<T extends Element = HTMLTextAreaElement>(onSubmit: () => void) {
  return useCallback(
    (event: ReactKeyboardEvent<T>) => createEnterToSubmitHandler<T>(onSubmit)(event),
    [onSubmit],
  );
}
