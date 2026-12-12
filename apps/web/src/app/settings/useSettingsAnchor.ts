'use client';

import { useEffect, useRef } from 'react';
import { useLocationHash } from '@/lib/useLocationHash';

/** A direct settings link also reveals a collapsed panel after its data mounts. */
export function useSettingsAnchor<T extends HTMLElement>(id: string, ready = true) {
  const ref = useRef<T>(null);
  const hash = useLocationHash();
  useEffect(() => {
    const target = ref.current;
    if (!ready || hash !== `#${id}` || !target) return;
    if (target instanceof HTMLDetailsElement) target.open = true;
    target.scrollIntoView?.({ block: 'start' });
    target.focus({ preventScroll: true });
  }, [hash, id, ready]);
  return ref;
}
