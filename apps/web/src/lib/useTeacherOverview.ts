'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '@/components/AuthGuard';
import { TeacherCourseError, watchTeacherAccess } from './teacherCourse';
import { isTeacherOverviewId, loadTeacherOverview, type TeacherOverview } from './teacherOverview';

type State = { epoch: number; status: 'loading' | 'ready' | 'error'; data?: TeacherOverview; error?: string };
export function useTeacherOverview(schoolId: string, enabled = true) {
  const { user, loading: authLoading } = useAuth();
  const uid = user?.uid ?? '';
  const [revision, setRevision] = useState(0);
  const identity = JSON.stringify([uid, schoolId, authLoading, enabled, revision]);
  const [scope, setScope] = useState({ identity, epoch: 0 });
  if (scope.identity !== identity) setScope({ identity, epoch: scope.epoch + 1 });
  const epoch = scope.epoch;
  const active = useRef({ identity, epoch });
  const generation = useRef(0);
  const [state, setState] = useState<State | null>(null);
  const ready = enabled && !authLoading && isTeacherOverviewId(uid) && isTeacherOverviewId(schoolId);
  useLayoutEffect(() => {
    active.current = { identity, epoch };
    generation.current += 1;
  }, [identity, epoch]);
  useEffect(() => {
    if (!ready) return;
    const request = ++generation.current;
    let mounted = true;
    const stops: Array<() => void> = [];
    const isCurrent = () => mounted && active.current.identity === identity && active.current.epoch === epoch &&
      generation.current === request;
    const invalidate = () => {
      if (!isCurrent()) return;
      generation.current += 1;
      setState({ epoch, status: 'error', error: '授課權限已變更或無法確認，請重新讀取。' });
    };
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState({ epoch, status: 'loading' });
    void loadTeacherOverview({ uid, schoolId }, isCurrent).then(data => {
      if (!isCurrent()) return;
      try {
        for (const course of data.courses) {
          if (!isCurrent()) break;
          stops.push(watchTeacherAccess({ uid, schoolId, courseId: course.id }, invalidate, course.role));
        }
        if (isCurrent()) setState({ epoch, status: 'ready', data });
      } catch { invalidate(); }
    }, error => {
      if (isCurrent()) setState({ epoch, status: 'error', error: error instanceof TeacherCourseError
        ? error.message : '目前無法讀取授課總覽，請重新確認連線與教師權限。' });
    });
    return () => { mounted = false; generation.current += 1; stops.forEach(stop => stop()); };
  }, [uid, schoolId, ready, identity, epoch]);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const visible = ready && scope.identity === identity && state?.epoch === epoch ? state : null;
  return { state: visible, refresh, authLoading, signedIn: isTeacherOverviewId(uid) };
}
