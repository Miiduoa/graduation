'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { NuniError, nuniErrorMessage } from '@campus/shared/src/nuni';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { toCampusRole } from '@campus/shared/src/roles';
import {
  mergeTodaySnapshots,
  selectFocusTasks,
  type CanonicalTask,
  type SourceSnapshotInput,
  type TodaySnapshot,
} from '@campus/shared/src/todaySnapshot';
import { useAuth } from '@/components/AuthGuard';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { browserRequest, useNuniSession } from '@/features/nuni/Session';
import { isRetryableSchoolReadCode, loadHomeData, type HomeData } from '@/lib/homeOverview';
import { loadNuniHomeSections } from '@/lib/nuniHomeOverview';
import { agentTodayOwnerKey, publishAgentTodayReading } from '@/lib/agentPerception/readings';
import { useClientHydrated } from '@/lib/useClientHydrated';
import type { SchoolRole } from '@/lib/schoolRoles';
import { useAppealReviewAssignment, useSchoolRole } from '@/lib/useSchoolRole';
import { useTodayCoursework } from '@/lib/useTodayCoursework';
import { useSchoolTimetable } from '@/lib/useSchoolTimetable';
import { tronClassTodaySource } from '@/lib/tronClassTodaySnapshot';

export type ActiveSource = 'nuni' | 'school' | 'tronclass';
type StoredSource = Exclude<ActiveSource, 'tronclass'>;

export interface SourceState {
  data?: HomeData;
  error: string | null;
  loading: boolean;
  updatedAt: Date | null;
  requiresConnection?: boolean;
  /** Verified school binding used to retire any animated rows at an identity boundary. */
  revision?: string;
}

export interface ActiveSession {
  ownerKey: string | null;
  uid: string | null;
  platformSession: { accountId: string; context: string; courseworkRevision?: string } | null;
  schoolId: string | null | undefined;
  schoolCourseworkCampusId: 'pu' | null;
  signedIn: boolean;
  loading: boolean;
  blocked: boolean;
  pendingLogout: boolean;
  error: string | null;
  isPlatformOperator: boolean;
  /** Schools this account works for; shows the way to the school page. */
  schoolRoles?: SchoolRole[];
  rawSchoolRole: ReturnType<typeof useSchoolRole>;
  /** 本校課務申訴的授課指派（伺服器確認）。 */
  appealsAssigned: boolean;
  campusRole: string | null;
  activeSources: ActiveSource[];
  refreshSession: () => Promise<void>;
  logoutSession: () => Promise<void>;
}

export interface UseTodaySnapshotResult {
  session: ActiveSession;
  snapshot: TodaySnapshot;
  mergedHomeData: HomeData | null;
  sourceRows: Partial<Record<ActiveSource, SourceState>>;
  focusTasks: CanonicalTask[];
  now: Date | null;
  loading: boolean;
  failed: boolean;
  busy: boolean;
  courseDataResolved: boolean;
  lmsUnconnected: boolean;
  updatedAt: Date | null;
  error: string;
  refresh: () => Promise<void>;
  retrySource: (source: ActiveSource) => void;
  retryIncompleteSources: () => void;
  /** The single school LMS read behind the `tronclass` row; never start a second one. */
  schoolCoursework: ReturnType<typeof useTodayCoursework>;
  schoolTimetable: ReturnType<typeof useSchoolTimetable>;
}

export function useTodaySnapshot(): UseTodaySnapshotResult {
  const hydrated = useClientHydrated();
  const { user, loading: authLoading } = useAuth();
  const nuni = useNuniSession();
  const school = useOptionalSelectedSchool();

  const uid = hydrated ? (user?.uid ?? null) : null;
  const context = hydrated ? (nuni.session?.context ?? null) : null;
  const accountId = hydrated ? (nuni.session?.platformAccountId ?? null) : null;
  const rawSchoolRole = useSchoolRole(uid ?? undefined, school?.selectedSchoolId);
  const appealsAssigned = useAppealReviewAssignment(uid, school?.selectedSchoolId, rawSchoolRole);
  const campusRole = uid ? (toCampusRole(rawSchoolRole) ?? null) : null;

  const sessionLoading = !hydrated || authLoading || nuni.loading;
  const blocked = nuni.pendingLogout || (Boolean(nuni.error) && !uid);

  // One definition, shared with the assistant, so a reading published below is always found by it.
  const ownerKey = agentTodayOwnerKey({ context, accountId, uid });

  const directSources = useMemo<StoredSource[]>(() => {
    const list: StoredSource[] = [];
    if (context && accountId) list.push('nuni');
    if (uid) list.push('school');
    return list;
  }, [context, accountId, uid]);

  const schoolId =
    school?.loading || school?.catalogStatus === 'loading'
      ? undefined
      : (school?.selectedSchoolId ?? null);

  // A selected ID alone does not establish that the campus catalog is ready.
  const schoolCourseworkCampusId: 'pu' | null =
    school && isProvidenceSchoolId(school.selectedSchoolId) && !school.loading && school.catalogStatus === 'ready'
      ? 'pu'
      : null;

  const refreshSession = nuni.refresh;
  const logoutSession = nuni.logout;
  const hasSchoolCoursework = Boolean(context && accountId && schoolCourseworkCampusId && !nuni.error);
  const schoolTimetable = useSchoolTimetable(schoolCourseworkCampusId ?? '',
    !hasSchoolCoursework || sessionLoading || blocked || !!nuni.error);
  // Home and its task planner share this one verified school read.
  const schoolCoursework = useTodayCoursework({
    session: hasSchoolCoursework && !sessionLoading && !blocked ? { accountId: accountId!, context: context! } : null,
    schoolId: schoolCourseworkCampusId,
    paused: sessionLoading || blocked || Boolean(nuni.error),
    loginRevision: nuni.session?.courseworkRevision,
    onSessionInvalidated: refreshSession,
  });
  // A disabled school integration is not a pending source.
  const schoolCourseworkEnabled = hasSchoolCoursework && schoolCoursework.view.phase !== 'disabled';
  const activeSources = useMemo<ActiveSource[]>(() => schoolCourseworkEnabled
    ? [...directSources, 'tronclass'] : directSources, [directSources, schoolCourseworkEnabled]);
  const courseworkRef = useRef(schoolCoursework);
  useLayoutEffect(() => { courseworkRef.current = schoolCoursework; });
  const refreshCoursework = useCallback(async () => {
    const current = courseworkRef.current;
    await current.load(current.view.phase === 'ready');
  }, []);

  const session = useMemo<ActiveSession>(
    () => ({
      ownerKey,
      uid,
      platformSession:
        context && accountId && !sessionLoading && !blocked && !nuni.error
          ? { accountId, context, courseworkRevision: nuni.session?.courseworkRevision }
          : null,
      schoolId,
      schoolCourseworkCampusId,
      signedIn: Boolean(ownerKey) && !blocked,
      loading: sessionLoading,
      blocked,
      pendingLogout: nuni.pendingLogout,
      error: nuni.error ?? null,
      isPlatformOperator: nuni.session?.isPlatformOperator === true,
      schoolRoles: nuni.session?.schoolRoles,
      rawSchoolRole,
      appealsAssigned,
      campusRole,
      activeSources,
      refreshSession,
      logoutSession,
    }),
    [
      ownerKey,
      uid,
      context,
      accountId,
      sessionLoading,
      blocked,
      nuni.error,
      nuni.pendingLogout,
      nuni.session?.isPlatformOperator,
      nuni.session?.schoolRoles,
      nuni.session?.courseworkRevision,
      schoolId,
      schoolCourseworkCampusId,
      rawSchoolRole,
      appealsAssigned,
      campusRole,
      activeSources,
      refreshSession,
      logoutSession,
    ],
  );

  const [store, setStore] = useState<{
    ownerKey: string | null;
    rows: Partial<Record<StoredSource, SourceState>>;
  }>({ ownerKey: null, rows: {} });

  const [now, setNow] = useState<Date | null>(null);
  const [clockMs] = useState(() => Date.now());
  const generationRef = useRef(0);
  const attemptsRef = useRef<Record<StoredSource, number>>({ nuni: 0, school: 0 });
  const inFlightRef = useRef<Partial<Record<StoredSource, number>>>({});

  const readSource = useCallback(
    async (source: StoredSource, requestId: number) => {
      if (!ownerKey || sessionLoading || blocked) return;
      if (inFlightRef.current[source] === requestId) return;

      inFlightRef.current[source] = requestId;
      const attempt = ++attemptsRef.current[source];

      const commit = (patch: Partial<SourceState>, preserveExistingData = false) => {
        if (requestId !== generationRef.current || attempt !== attemptsRef.current[source]) return;
        setStore((current) => {
          const prevRows = current.ownerKey === ownerKey ? current.rows : {};
          const prevRow = prevRows[source];
          return {
            ownerKey,
            rows: {
              ...prevRows,
              [source]: {
                data:
                  preserveExistingData && prevRow?.data
                    ? prevRow.data
                    : 'data' in patch
                      ? patch.data
                      : prevRow?.data,
                error: patch.error !== undefined ? patch.error : (prevRow?.error ?? null),
                loading: patch.loading ?? false,
                updatedAt:
                  patch.updatedAt !== undefined ? patch.updatedAt : (prevRow?.updatedAt ?? null),
              },
            },
          };
        });
      };

      commit({ loading: true, error: null });

      try {
        const next =
          source === 'nuni'
            ? await loadNuniHomeSections(
                (path, input) => browserRequest(path, context!, input),
                accountId!,
                (courses) => commit({ data: courses, loading: true }, true),
              )
            : await loadHomeData(uid!);

        commit({ data: next, loading: false, error: null, updatedAt: new Date() });
      } catch (failure) {
        const schoolCode =
          source === 'school' && failure && typeof failure === 'object' && 'code' in failure
            ? failure.code
            : undefined;
        const accessRevoked =
          source === 'nuni'
            ? failure instanceof NuniError &&
              (failure.status === 401 ||
                failure.status === 403 ||
                failure.code === 'SESSION_CHANGED')
            : schoolCode === 'permission-denied' || schoolCode === 'unauthenticated';
        const recoverable =
          source === 'school'
            ? isRetryableSchoolReadCode(schoolCode)
            : failure instanceof NuniError &&
              (failure.status >= 500 || failure.code === 'NETWORK_ERROR');

        commit({
          ...(accessRevoked || !recoverable ? { data: undefined, updatedAt: null } : {}),
          loading: false,
          error:
            source === 'nuni'
              ? nuniErrorMessage(failure)
              : schoolCode === 'permission-denied'
                ? '校園課程存取權限已失效，請確認課程權限後重試。'
                : schoolCode === 'unauthenticated'
                  ? '校園登入驗證已失效，請重新登入後重試。'
                  : '課程暫時讀不到，請再試一次。',
        });

        if (
          requestId === generationRef.current &&
          attempt === attemptsRef.current[source] &&
          source === 'nuni' &&
          failure instanceof NuniError &&
          (failure.status === 401 || failure.code === 'SESSION_CHANGED')
        ) {
          void refreshSession();
        }
      } finally {
        if (inFlightRef.current[source] === requestId) {
          delete inFlightRef.current[source];
        }
      }
    },
    [ownerKey, sessionLoading, blocked, context, accountId, uid, refreshSession],
  );

  const refreshDirectSources = useCallback(async () => {
    const requestId = generationRef.current;
    if (!ownerKey || sessionLoading || blocked) {
      setStore({ ownerKey: null, rows: {} });
      return;
    }
    await Promise.all(directSources.map((source) => readSource(source, requestId)));
  }, [ownerKey, sessionLoading, blocked, directSources, readSource]);

  const refresh = useCallback(async () => {
    await Promise.all([refreshDirectSources(), ...(schoolCourseworkEnabled ? [refreshCoursework()] : [])]);
  }, [refreshDirectSources, schoolCourseworkEnabled, refreshCoursework]);

  useEffect(() => {
    generationRef.current += 1;
    void refreshDirectSources();
    return () => {
      generationRef.current += 1;
    };
  }, [refreshDirectSources]);

  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState === 'visible') void refreshDirectSources();
    };
    window.addEventListener('pageshow', onShow);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      window.removeEventListener('pageshow', onShow);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [refreshDirectSources]);

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, []);

  const sourceRows = useMemo<Partial<Record<ActiveSource, SourceState>>>(() => {
    if (sessionLoading || blocked) return {};
    const rows: Partial<Record<ActiveSource, SourceState>> = store.ownerKey === ownerKey ? { ...store.rows } : {};
    const coursework = schoolCourseworkEnabled ? tronClassTodaySource(schoolCoursework.view, now?.getTime() ?? clockMs) : null;
    if (coursework) rows.tronclass = coursework;
    return rows;
  }, [sessionLoading, blocked, store, ownerKey, schoolCourseworkEnabled, schoolCoursework.view, now, clockMs]);

  const mergedHomeData = useMemo<HomeData | null>(() => {
    const books = Object.values(sourceRows).flatMap((row) => (row?.data ? [row.data] : []));
    return books.length
      ? {
          ...books[0],
          courses: books.flatMap((book) => book.courses),
          tasks: books.flatMap((book) => book.tasks),
          recentFeedback: books.flatMap((book) => book.recentFeedback ?? []),
          unreadCount: books.reduce((sum, book) => sum + book.unreadCount, 0),
          tasksError: books
            .map((book) => book.tasksError)
            .filter(Boolean)
            .join('；'),
        }
      : null;
  }, [sourceRows]);

  const snapshot = useMemo<TodaySnapshot>(() => {
    const inputs: SourceSnapshotInput[] = activeSources.map((source) => {
      const row = sourceRows[source];
      return {
        source,
        loading: row?.loading ?? true,
        error: row?.error ?? null,
        partialError: row?.data?.tasksError ?? null,
        updatedAt: row?.updatedAt ?? null,
        unreadCount: row?.data?.unreadCount ?? 0,
        courses: row?.data?.courses ?? [],
        tasks: row?.data?.tasks ?? [],
        recentFeedback: row?.data?.recentFeedback ?? [],
      };
    });
    return mergeTodaySnapshots(inputs, now?.getTime() ?? clockMs);
  }, [activeSources, sourceRows, now, clockMs]);

  // The assistant notices the same coursework this page already loaded, without reading it again.
  useEffect(() => {
    if (!ownerKey || sessionLoading || blocked) return;
    publishAgentTodayReading({ ownerKey, snapshot });
  }, [ownerKey, sessionLoading, blocked, snapshot]);

  const focusTasks = useMemo(() => selectFocusTasks(snapshot.tasks, 3), [snapshot.tasks]);
  const loading = activeSources.some(source => !sourceRows[source] || sourceRows[source]?.loading);
  // A school LMS that still needs connecting is an empty setup state, not a
  // failed read. Keep its row message for the connect entry, but do not hide
  // nuni joining or treat the snapshot as incomplete work.
  const failed = Object.values(sourceRows).some(
    (row) => Boolean(row?.error) && !row?.requiresConnection,
  );
  const error = failed ? '部分課程資料尚未讀到，請重試。' : '';
  const updatedAt = Object.values(sourceRows).find((row) => row?.updatedAt)?.updatedAt ?? null;
  const busy = sessionLoading || (Boolean(ownerKey) && !mergedHomeData && !error);
  const sourceReady = (source: ActiveSource, row: SourceState | undefined) => {
    if (!row) return false;
    if (source === 'tronclass' && row.requiresConnection) return true;
    return Boolean(row.updatedAt) && !row.error && !row.data?.tasksError;
  };
  const courseDataResolved =
    activeSources.length > 0 && activeSources.every((source) => sourceReady(source, sourceRows[source]));
  const lmsUnconnected =
    session.signedIn &&
    Boolean(mergedHomeData) &&
    !error &&
    !failed &&
    courseDataResolved &&
    mergedHomeData!.courses.length === 0;

  const retrySource = useCallback(
    (source: ActiveSource) => {
      if (source === 'tronclass') void refreshCoursework();
      else void readSource(source, generationRef.current);
    },
    [readSource, refreshCoursework],
  );

  const retryIncompleteSources = useCallback(() => {
    const requestId = generationRef.current;
    for (const source of activeSources) {
      const row = sourceRows[source];
      if (!row?.loading && (row?.error || row?.data?.tasksError)) {
        if (source === 'tronclass') void refreshCoursework();
        else void readSource(source, requestId);
      }
    }
  }, [activeSources, sourceRows, readSource, refreshCoursework]);

  return {
    session,
    snapshot,
    mergedHomeData,
    sourceRows,
    schoolCoursework,
    schoolTimetable,
    focusTasks,
    now,
    loading,
    failed,
    busy,
    courseDataResolved,
    lmsUnconnected,
    updatedAt,
    error,
    refresh,
    retrySource,
    retryIncompleteSources,
  };
}
