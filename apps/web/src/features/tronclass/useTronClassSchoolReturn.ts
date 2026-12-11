'use client';

import { useCallback, useEffect, useRef } from 'react';

/** Watch only a student-initiated school visit. Focus and visibility may both fire on return. */
export function useTronClassSchoolReturn() {
  const active = useRef<(() => void) | null>(null);
  useEffect(() => () => active.current?.(), []);
  return useCallback((onReturn: () => void) => {
    active.current?.();
    let left = false;
    function leave() { left = true; }
    function resume() {
      if (!left || document.visibilityState === 'hidden') return;
      cancel();
      onReturn();
    }
    function visibility() {
      if (document.visibilityState === 'hidden') leave();
      else resume();
    }
    function cancel() {
      window.removeEventListener('blur', leave);
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', visibility);
      if (active.current === cancel) active.current = null;
    }
    active.current = cancel;
    window.addEventListener('blur', leave);
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', visibility);
    return cancel;
  }, []);
}
