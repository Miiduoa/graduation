'use client';

import { useState, useSyncExternalStore } from 'react';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { savedSchoolTimetableRecords } from './schoolTimetableRecords';
import { useTronClassTimetable } from './useTronClassTimetable';

function createClock() {
  let now = Date.now();
  return {
    getSnapshot: () => now,
    getServerSnapshot: () => 0,
    subscribe(notify: () => void) {
      const update = () => {
        const next = Date.now();
        if (next !== now) { now = next; notify(); }
      };
      const timer = window.setInterval(update, 30_000);
      window.addEventListener('focus', update);
      document.addEventListener('visibilitychange', update);
      update();
      return () => {
        window.clearInterval(timer);
        window.removeEventListener('focus', update);
        document.removeEventListener('visibilitychange', update);
      };
    },
  };
}

export function useSchoolTimetable(schoolId: string, paused = false) {
  const enabled = useTronClassConnectEnabled();
  const nuni = useOptionalNuniSession();
  const [clock] = useState(createClock);
  const now = useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getServerSnapshot);
  const session = nuni?.session && !nuni.loading && !nuni.error && !nuni.pendingLogout
    ? { accountId: nuni.session.platformAccountId, context: nuni.session.context }
    : null;
  const timetable = useTronClassTimetable({
    session,
    schoolId,
    paused: !enabled || paused || !!nuni?.loading || !!nuni?.error,
    loginRevision: nuni?.session?.courseworkRevision,
  });
  return {
    ...savedSchoolTimetableRecords(timetable.view, schoolId, now),
    phase: timetable.view.phase,
    view: timetable.view,
    reload: () => timetable.load(true),
  };
}
