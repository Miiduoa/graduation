'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '@/components/AuthGuard';
import {
  loadTeacherWorkspace, loadTeacherGradebook, watchTeacherAccess, TeacherCourseError,
  type TeacherGradebook, type TeacherWorkspace, type TeacherView,
} from './teacherCourse';

type State = {
  scope: string; epoch: number; status: 'loading' | 'ready' | 'error';
  data?: TeacherWorkspace | TeacherGradebook; error?: string;
};
export function useTeacherCourse(schoolId: string, courseId: string, view: TeacherView) {
  const { user, loading: authLoading } = useAuth();
  const uid = user?.uid ?? '';
  const [revision, setRevision] = useState(0);
  const scopeKey = JSON.stringify([uid, schoolId, courseId, view, authLoading, revision]);
  const [renderScope, setRenderScope] = useState({ key: scopeKey, epoch: 0 });
  if (renderScope.key !== scopeKey) setRenderScope({ key: scopeKey, epoch: renderScope.epoch + 1 });
  const epoch = renderScope.epoch;
  const activeScope = useRef({ key: scopeKey, epoch });
  const generation = useRef(0);
  useLayoutEffect(() => {
    activeScope.current = { key: scopeKey, epoch };
    generation.current += 1;
  }, [scopeKey, epoch]);
  const [state, setState] = useState<State | null>(null);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const ready = !!uid && !!schoolId && !!courseId && !authLoading &&
    ![uid, schoolId, courseId].some(part => part.startsWith('cw_') || part.includes('/'));
  useEffect(() => {
    if (!ready) return;
    const request = ++generation.current;
    let mounted = true;
    let stop: (() => void) | undefined;
    const isCurrent = () => mounted && activeScope.current.key === scopeKey &&
      activeScope.current.epoch === epoch && generation.current === request;
    const invalidate = () => {
      if (!isCurrent()) return;
      generation.current += 1;
      setState({ scope: scopeKey, epoch, status: 'error', error: '課程權限已變更或無法確認，請重新整理後再試。' });
    };
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState({ scope: scopeKey, epoch, status: 'loading' });
    const scope = { uid, schoolId, courseId };
    void (view === 'workspace' ? loadTeacherWorkspace(scope, isCurrent) : loadTeacherGradebook(scope, isCurrent)).then(data => {
      if (!isCurrent()) return;
      try {
        // Watch the exact freshly authorized role, including transitions between allowed roles.
        stop = watchTeacherAccess(scope, invalidate, data.course.role);
        if (isCurrent()) setState({ scope: scopeKey, epoch, status: 'ready', data });
      } catch { invalidate(); }
    }, error => {
      if (isCurrent()) setState({ scope: scopeKey, epoch, status: 'error', error: error instanceof TeacherCourseError
        ? error.message : '無法讀取課程資料。請確認連線與教師權限後重試。' });
    });
    return () => { mounted = false; generation.current += 1; stop?.(); };
  }, [uid, schoolId, courseId, ready, scopeKey, epoch, view]);
  const visible = ready && renderScope.key === scopeKey && state?.scope === scopeKey && state.epoch === epoch ? state : null;
  return { state: visible, refresh, authLoading, signedIn: Boolean(uid) };
}
