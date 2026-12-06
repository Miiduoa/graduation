import { useEffect, type RefObject } from 'react';

/**
 * Grows a textarea with its content where CSS `field-sizing: content` is not
 * available, so a one-line field never hides what was typed into it.
 * Browsers that support the property size the field themselves; this does nothing there.
 */
export function useContentSizedTextarea(
  fieldRef: RefObject<HTMLTextAreaElement | null>,
  value: string,
) {
  useEffect(() => {
    const element = fieldRef.current;
    if (!element || typeof CSS === 'undefined' || typeof CSS.supports !== 'function') return;
    if (CSS.supports('field-sizing', 'content')) return;
    element.style.height = 'auto';
    if (element.scrollHeight > 0) {
      const borders = element.offsetHeight - element.clientHeight;
      element.style.height = `${element.scrollHeight + borders}px`;
    }
  }, [fieldRef, value]);
}
