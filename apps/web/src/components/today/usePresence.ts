'use client';

import { useCallback, useState } from 'react';
import { prefersReducedMotion } from '@/components/motion/reducedMotion';

export type PresentEntry<T> = { key: string; value: T; exiting: boolean };

function canAnimateExit(): boolean {
  return (
    typeof Element !== 'undefined' &&
    typeof Element.prototype.getAnimations === 'function' &&
    !prefersReducedMotion()
  );
}

function sameItems<T>(
  entries: readonly PresentEntry<T>[],
  items: readonly T[],
  keyOf: (item: T) => string,
) {
  const live = entries.filter((entry) => !entry.exiting);
  return (
    live.length === items.length &&
    live.every((entry, index) => entry.value === items[index] && entry.key === keyOf(items[index]))
  );
}

/**
 * Keeps items that just left a list for one exit animation. The caller renders
 * `exiting` entries as inert ghosts and calls `onExited(key)` from the ghost's
 * own `animationend`. Without animation support or with reduced motion, items
 * leave immediately; nothing waits on a timer.
 *
 * `leftForGood` decides whether a removed key really left (and animates out)
 * or only moved somewhere else on the page (and leaves this list at once).
 *
 * Items are compared by identity, so pass values that are stable across
 * renders (a sorted copy of props is fine; freshly mapped objects are not).
 */
export function usePresence<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  leftForGood?: (key: string) => boolean,
) {
  const [entries, setEntries] = useState<PresentEntry<T>[]>(() =>
    items.map((value) => ({ key: keyOf(value), value, exiting: false })),
  );
  let current = entries;
  if (!sameItems(entries, items, keyOf)) {
    const next: PresentEntry<T>[] = items.map((value) => ({
      key: keyOf(value),
      value,
      exiting: false,
    }));
    if (canAnimateExit()) {
      const kept = new Set(next.map((entry) => entry.key));
      let anchor = -1;
      for (const previous of entries) {
        if (kept.has(previous.key)) {
          anchor = next.findIndex((entry) => entry.key === previous.key);
          continue;
        }
        // A ghost from an earlier change is dropped instead of queued again,
        // and an item that only moved elsewhere leaves this list at once.
        if (previous.exiting || (leftForGood && !leftForGood(previous.key))) continue;
        next.splice(anchor + 1, 0, { ...previous, exiting: true });
        anchor += 1;
      }
    }
    current = next;
    setEntries(next);
  }
  const onExited = useCallback((key: string) => {
    setEntries((value) => value.filter((entry) => !(entry.exiting && entry.key === key)));
  }, []);
  return { entries: current, onExited };
}
