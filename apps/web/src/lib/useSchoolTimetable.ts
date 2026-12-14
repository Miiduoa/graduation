'use client';

import { useState, useSyncExternalStore } from 'react';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { savedSchoolTimetableRecords } from './schoolTimetableRecords';
import { useTronClassTimetable } from './useTronClassTimetable';
import { usePuEcampusTimetable } from './usePuEcampusTimetable';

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
  const ecampus = usePuEcampusTimetable(schoolId, paused);
  const tronclass = savedSchoolTimetableRecords(timetable.view, schoolId, now);
  // E campus supplies the official weekly schedule. Combining those recurring
  // rows with dated TronClass rows would put the same lesson on screen twice.
  const useEcampus = ecampus.connected && !!ecampus.view.snapshot && !!ecampus.revision;
  const selected = useEcampus ? {
    records: ecampus.records, loading: ecampus.loading, updating: ecampus.updating,
    error: ecampus.error, connected: ecampus.connected, emptySchedule: ecampus.emptySchedule,
    revision: ecampus.revision, fetchedAt: ecampus.fetchedAt, window: undefined,
  } : tronclass;
  return {
    ...selected,
    phase: useEcampus ? ecampus.view.phase : timetable.view.phase,
    view: timetable.view,
    source: useEcampus ? 'pu-ecampus' as const : 'tronclass' as const,
    ecampus,
    reload: async () => {
      // The explicit action is the only repeat school read. A completed E campus
      // schedule needs no second timetable scrape from a different school source.
      if (useEcampus) await ecampus.reload();
      else await Promise.all([timetable.load(true), ecampus.reload()]);
    },
  };
}
