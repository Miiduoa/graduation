'use client';

import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { lectureWatchSchoolId } from '@campus/shared/src/lectureWatch';
import { useAuth } from './AuthGuard';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
import { LECTURE_WATCH_CHANGE, refreshLectureWatch, type LectureScope } from '@/lib/lectureWatch';
import { PERSONAL_IMPORT_CHANGE } from '@/lib/personalImports';
import { PERSONAL_TIMETABLE_CHANGE } from '@/lib/timetable/store';

export function useLectureWatchScope() {
  const { user } = useAuth();
  const { scope, canPrepareSchoolDraft } = usePersonalImportScope();
  const uid = user?.uid;
  const schoolId = scope.schoolId;
  return useMemo(
    () =>
      uid &&
      canPrepareSchoolDraft &&
      scope.owner === 'school:' + uid &&
      lectureWatchSchoolId(schoolId)
        ? { uid, schoolId }
        : null,
    [uid, canPrepareSchoolDraft, scope.owner, schoolId],
  );
}

export function LectureWatchBridge() {
  const scope = useLectureWatchScope();
  const current = useRef<LectureScope | null>(null);
  useLayoutEffect(() => {
    current.current = scope;
    return () => {
      current.current = null;
    };
  }, [scope]);
  useEffect(() => {
    if (!scope) return;
    let running = false;
    let dirty = false;
    let disposed = false;
    const active = () => !disposed && current.current === scope;
    const refresh = async () => {
      if (!active()) return;
      dirty = true;
      if (running) return;
      running = true;
      try {
        while (dirty && active()) {
          dirty = false;
          try {
            await refreshLectureWatch(scope, active);
          } catch {
            /* Retry on the next foreground, reconnect or ledger update. */
          }
        }
      } finally {
        running = false;
      }
    };
    const awake = () => {
      if (document.visibilityState !== 'hidden') void refresh();
    };
    const timetableChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ owner: string; schoolId: string }>).detail;
      if (detail?.owner === 'school:' + scope.uid && detail.schoolId === scope.schoolId)
        void refresh();
    };
    let midnight: ReturnType<typeof setTimeout>;
    const scheduleRollover = () => {
      const day = 86_400_000;
      const delay = day - ((Date.now() + 8 * 3_600_000) % day);
      midnight = setTimeout(() => {
        awake();
        scheduleRollover();
      }, delay + 100);
    };
    scheduleRollover();
    void refresh();
    window.addEventListener('focus', awake);
    window.addEventListener('online', awake);
    window.addEventListener('storage', awake);
    window.addEventListener(PERSONAL_IMPORT_CHANGE, refresh);
    window.addEventListener(PERSONAL_TIMETABLE_CHANGE, timetableChanged);
    window.addEventListener(LECTURE_WATCH_CHANGE, refresh);
    document.addEventListener('visibilitychange', awake);
    return () => {
      disposed = true;
      clearTimeout(midnight);
      window.removeEventListener('focus', awake);
      window.removeEventListener('online', awake);
      window.removeEventListener('storage', awake);
      window.removeEventListener(PERSONAL_IMPORT_CHANGE, refresh);
      window.removeEventListener(PERSONAL_TIMETABLE_CHANGE, timetableChanged);
      window.removeEventListener(LECTURE_WATCH_CHANGE, refresh);
      document.removeEventListener('visibilitychange', awake);
    };
  }, [scope]);
  return null;
}
