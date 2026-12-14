'use client';

import { useState, useSyncExternalStore } from 'react';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { schoolTimetableRecords } from './schoolTimetableRecords';
import { useTronClassCoursework } from './useTronClassCoursework';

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

export function useSchoolTimetable(schoolId: string) {
  const enabled = useTronClassConnectEnabled();
  const nuni = useOptionalNuniSession();
  const [clock] = useState(createClock);
  const now = useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getServerSnapshot);
  const session = nuni?.session && !nuni.loading && !nuni.error && !nuni.pendingLogout
    ? { accountId: nuni.session.platformAccountId, context: nuni.session.context }
    : null;
  const coursework = useTronClassCoursework({
    session,
    schoolId,
    paused: !enabled,
    loginRevision: nuni?.session?.courseworkRevision,
    timetableOnly: true,
    autoRead: true,
    onSessionInvalidated: () => { void nuni?.refresh(); },
  });
  return {
    ...schoolTimetableRecords(coursework.view, schoolId, now),
    phase: coursework.view.phase,
    reload: () => coursework.load(coursework.view.phase === 'ready'),
  };
}
