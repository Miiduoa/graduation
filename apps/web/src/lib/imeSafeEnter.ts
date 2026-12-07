import { useCallback, useSyncExternalStore } from 'react';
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

export type EnterToSubmitOptions = {
  /**
   * Plain Enter inserts a line break instead of submitting. Multi-line
   * composers set this on touch screens (see `useComposerEnterKey`); Ctrl/⌘+Enter
   * from a hardware keyboard still submits.
   */
  newlineOnEnter?: boolean;
};

/**
 * Enter submits; Shift+Enter (or Alt+Enter) inserts a line break; Ctrl/⌘+Enter
 * also submits. Enter that confirms an IME candidate never submits. With
 * `newlineOnEnter`, only Ctrl/⌘+Enter submits.
 */
export function shouldSubmitOnEnter(
  event: EnterKeyEventLike,
  { newlineOnEnter = false }: EnterToSubmitOptions = {},
): boolean {
  if (event.key !== 'Enter') return false;
  if (isImeComposing(event)) return false;
  if (event.shiftKey || event.altKey) return false;
  if (newlineOnEnter) return Boolean(event.ctrlKey || event.metaKey);
  return true;
}

/**
 * Decision (2026-12): on touch screens a multi-line composer's Return key
 * inserts a line break and the visible send button sends, as in the major chat
 * apps; with a mouse or trackpad, Enter sends and Shift+Enter breaks the line.
 * The query matches the CSS that hides 「Enter 送出」 hints on touch screens.
 * Single-line fields (search) keep Enter = submit everywhere.
 */
export const TOUCH_COMPOSER_QUERY = '(pointer: coarse)';

function touchQuery(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  return window.matchMedia(TOUCH_COMPOSER_QUERY);
}

function subscribeToPointer(onChange: () => void) {
  const query = touchQuery();
  if (!query) return () => {};
  query.addEventListener?.('change', onChange);
  return () => query.removeEventListener?.('change', onChange);
}

/** True when the primary pointer is touch, so a composer's Return key should add a line. */
export function prefersNewlineOnEnter(): boolean {
  return touchQuery()?.matches ?? false;
}

export type ComposerEnterKey = {
  /** Pass to `shouldSubmitOnEnter(event, enterKey)`. */
  newlineOnEnter: boolean;
  /** Pass to the textarea's `enterKeyHint`, so the on-screen key says what it does. */
  enterKeyHint: 'send' | 'enter';
};

/**
 * Enter behaviour for a multi-line composer (a `<textarea>` with a send
 * button). Server and first client render use the desktop behaviour, then the
 * pointer query takes over; it also follows a pointer change (e.g. a tablet
 * keyboard with a trackpad attached).
 */
export function useComposerEnterKey(): ComposerEnterKey {
  const newlineOnEnter = useSyncExternalStore(
    subscribeToPointer,
    prefersNewlineOnEnter,
    () => false,
  );
  return { newlineOnEnter, enterKeyHint: newlineOnEnter ? 'enter' : 'send' };
}

/** onKeyDown handler for composers: prevents the line break and submits when Enter means "send". */
export function createEnterToSubmitHandler<T extends Element = HTMLTextAreaElement>(
  onSubmit: () => void,
  options?: EnterToSubmitOptions,
) {
  return (event: ReactKeyboardEvent<T>) => {
    if (!shouldSubmitOnEnter(event, options)) return;
    event.preventDefault();
    onSubmit();
  };
}

/**
 * Hook form of createEnterToSubmitHandler with a stable identity per onSubmit.
 * Pass `useComposerEnterKey()` as options for multi-line composers.
 */
export function useEnterToSubmit<T extends Element = HTMLTextAreaElement>(
  onSubmit: () => void,
  options?: EnterToSubmitOptions,
) {
  const newlineOnEnter = options?.newlineOnEnter ?? false;
  return useCallback(
    (event: ReactKeyboardEvent<T>) =>
      createEnterToSubmitHandler<T>(onSubmit, { newlineOnEnter })(event),
    [onSubmit, newlineOnEnter],
  );
}
