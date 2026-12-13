'use client';
import { assignmentLifecycle } from './assignmentLifecycle';
import {
  startAssignmentLive,
  assignmentSyncLabel,
  type AssignmentSync,
} from '@campus/shared/src/assignmentLive';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  NuniError,
  nuniErrorMessage,
  type NuniAssignment,
  type NuniUnit,
  type NuniWorkspace,
} from '@campus/shared/src/nuni';
import {
  formatTaipeiDateTime,
  taipeiWallTimeToIso,
} from '@campus/shared/src/taipeiTime';
import { landOnCourseWork, parseCourseWorkHash } from '@/lib/courseWorkLanding';
import { AppHeader } from '@/components/AppHeader';
import { AccountMemberships } from '@/components/AccountMemberships';
import { StudentSignIn } from '@/components/NuniSignIn';
import { readLoginIssue } from '@/lib/loginIssue';
import { SiteShell } from '@/components/SiteShell';
import { PageLoadingCard } from '@/components/PageLoadingCard';
import { useClientHydrated } from '@/lib/useClientHydrated';
import { LinkedSchoolTimetable } from '@/components/timetable/TronClassTimetable';
import { createTronClassClient, TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import { courseWeek } from './courseWeek';
import { CampusIcon } from '@/components/CampusIcon';
import studyStyles from './StudyWorkspace.module.css';
import { useMinuteClock } from '@/lib/useMinuteClock';
import { useLocationHash } from '@/lib/useLocationHash';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { useNuniSession } from './Session';
import { CourseAccessBoundary, MutationForm, useClasses } from './CourseUI';
import {
  CourseHeader,
  CourseSignInPrompt,
  CourseSkeleton,
} from './CourseChrome';
import { LoginLink } from '@/components/LoginLink';
import { StatusView } from '@/components/ui/StatusView';
import { Skeleton } from '@/components/ui/Skeleton';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { PlatformCourseNotes } from './PlatformCourseNotes';
import { UnconnectedCourseDiscussion } from './UnconnectedCourseDiscussion';
import { CourseAssignments } from './CourseAssignments';
import { UnifiedWorkspaceList } from './UnifiedWorkspaceList';
import { courseRoleLabels } from './courseTasks';
import { CourseMaterials } from './CourseMaterials';
import { MaterialBookmarks } from './MaterialBookmarks';
import { CourseQuizzes } from './CourseQuizzes';
import { CourseLearningPath } from './CourseLearningPath';
import { CourseMembers } from './CourseMembers';
import { ClassroomSessions } from '@/features/platform/ClassroomSessions';
import { CourseUnitSelect } from './CourseUnitSelect';
import { selectCourseUnit } from './courseOutline';
import styles from './NuniApp.module.css';
import workspaceStyles from './CourseWorkspace.module.css';
import { useCoursePanel, type CoursePanel } from './useCoursePanel';
import {
  assignmentReferenceTiming,
  prioritizeCourseAssignments,
} from './courseAssignmentDiscovery';

export function NuniHeader() {
  return <AppHeader />;
}

/** Signed out on the course list: one heading, one sentence, one way in. */
function ClassroomSignIn() {
  const params = useSearchParams();
  const hash = useLocationHash();
  const query = params.toString();
  const currentPath = `/classroom${query ? `?${query}` : ''}${hash}`;
  return (
    <CourseSignInPrompt
      headingLevel={1}
      title="登入後查看你的課程"
      action={
        <LoginLink
          className="btn primary"
          returnPath={currentPath}
          liveReturnPath={() =>
            `/classroom${window.location.search}${window.location.hash}`
          }
        >
          登入
        </LoginLink>
      }
    />
  );
}

function Login() {
  const params = useSearchParams();
  const pathname = usePathname();
  const hash = useLocationHash();
  const query = params.toString();
  const currentPath = `${pathname || '/classroom'}${query ? `?${query}` : ''}${hash}`;
  const returnUrl = params.get('returnUrl') || (pathname === '/classroom/login' ? undefined : currentPath);
  return <StudentSignIn returnUrl={returnUrl} issue={readLoginIssue(params)} />;
}

function Workspace({ id }: { id: string }) {
  const hash = useLocationHash();
  const params = useSearchParams();
  const classes = useClasses(beginCourseRequest);
  const { refresh, session, pendingLogout, loading: sessionLoading, error: sessionError } = useNuniSession();
  const notesCampus = useCampusBrowseContext({ schoolId: params.get('schoolId') ?? undefined, campus: params.get('campus') ?? undefined });
  const [data, setData] = useState<{
    workspace: NuniWorkspace;
    assignments: NuniAssignment[];
  } | null>(null);
  const [error, setError] = useState('');
  const { panel: requestedTab, navigate: setTab, courseListHref } = useCoursePanel();
  const assignmentRevision = useRef(0);
  const liveClasses = useRef(classes);
  useEffect(() => {
    liveClasses.current = classes;
  });
  const readNotesWorkspace = useCallback(() => liveClasses.current.get(id), [id]);
  const [assignmentSync, setAssignmentSync] = useState<AssignmentSync>({
    state: 'updating',
    updatedAt: null,
  });
  useEffect(() => {
    if (!session || pendingLogout) {
      setData(null);
      return;
    }
    if (requestedTab !== 'assignments') return;
    return startAssignmentLive({
      read: () => liveClasses.current.assignments(id),
      revision: () => assignmentRevision.current,
      receive: (assignments) =>
        setData((current) => (current ? { ...current, assignments } : current)),
      clear: () => {
        setData(null);
        setError('目前無法存取這門課程，請重新確認登入與課程權限。');
      },
      status: setAssignmentSync,
      ...assignmentLifecycle(),
    });
    // 清單服務每次繪製會重建，透過 ref 讀取當前授權實例。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, session?.context, pendingLogout, requestedTab]);
  const [epoch, setEpoch] = useState(0);
  const [code, setCode] = useState(params.get('invite') || '');
  const now = useMinuteClock();
  const [units, setUnits] = useState<NuniUnit[] | null>(null);
  const [unitsError, setUnitsError] = useState('');
  const [unitsEpoch, setUnitsEpoch] = useState(0);
  const [outlineVersion, setOutlineVersion] = useState(0);
  const refreshOutline = () => setOutlineVersion((value) => value + 1);
  const weekHash = hash.replace(/^#/, '').split('#')[0] === 'week';
  useEffect(() => {
    if (!weekHash || !data) return;
    const frame = window.requestAnimationFrame(() => {
      landOnCourseWork('week');
    });
    return () => window.cancelAnimationFrame(frame);
  }, [weekHash, data]);
  const [refreshing, setRefreshing] = useState(false);
  const generation = useRef(0);
  const unitGeneration = useRef(0);
  const reload = () => {
    refreshOutline();
    setEpoch(++generation.current);
  };
  const reloadUnits = () => setUnitsEpoch((value) => value + 1);
  function beginCourseRequest() {
    const started = generation.current;
    return () => {
      if (generation.current !== started) return;
      ++generation.current;
      if (parseCourseWorkHash(window.location.hash)?.kind === 'material') {
        window.history.replaceState(
          window.history.state,
          '',
          window.location.pathname + window.location.search,
        );
      }
      setData(null);
      setCode('');
      setRefreshing(false);
      setError('目前無法存取這門課程，請重新確認課程權限。');
    };
  }
  useEffect(() => {
    let active = true;
    setRefreshing(true);
    setError('');
    void Promise.all([classes.get(id), classes.assignments(id)])
      .then(([workspace, assignments]) => {
        if (active && generation.current === epoch) setData({ workspace, assignments });
      })
      .catch((failure) => {
        if (!active || generation.current !== epoch) return;
        setError(nuniErrorMessage(failure));
        if (failure instanceof NuniError && [401, 403, 404].includes(failure.status)) {
          setData(null);
          setCode('');
        }
        if (
          failure instanceof NuniError &&
          (failure.status === 401 || failure.code === 'SESSION_CHANGED')
        )
          void refresh();
      })
      .finally(() => {
        if (active && generation.current === epoch) setRefreshing(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, epoch]);
  useEffect(() => {
    let active = true;
    const requestId = ++unitGeneration.current;
    setUnits(null);
    setUnitsError('');
    void classes
      .units(id)
      .then((result) => {
        if (active && unitGeneration.current === requestId && generation.current === epoch) {
          setUnits(result);
        }
      })
      .catch((failure) => {
        if (active && unitGeneration.current === requestId && generation.current === epoch) {
          setUnitsError(nuniErrorMessage(failure));
        }
      });
    return () => {
      active = false;
    };
    // The parent owns the account-scoped course client and remounts on session changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, epoch, unitsEpoch]);
  const acceptUnit = (unit: NuniUnit) => {
    if (unit.workspaceId !== id) return;
    ++unitGeneration.current;
    setUnits((current) =>
      current ? [...current.filter((entry) => entry.id !== unit.id), unit] : current,
    );
  };
  if (error && !data)
    return (
      <StatusView
        kind="error"
        title="無法開啟這門課程"
        description={error}
        retryLabel="重試"
        onRetry={reload}
        secondaryAction={{ label: '回到我的課程', href: courseListHref }}
      />
    );
  // The way back is usable while the course loads, and keeps the loaded layout.
  if (!data)
    return (
      <>
        <Link href={courseListHref} className={workspaceStyles.backLink} transitionTypes={['nav-back']}>
          <span aria-hidden>←</span> 我的課程
        </Link>
        <CourseSkeleton label="正在讀取課程內容…" />
      </>
    );
  const teacher = data.workspace.memberRole !== 'student';
  const tab = requestedTab === 'members' && !teacher ? 'assignments' : requestedTab;
  const tabs: Array<[CoursePanel, string]> = [
    ['outline', '總覽'],
    ['materials', '教材'],
    ['assignments', '作業'],
    ['quizzes', '測驗'],
    ['announcements', '公告'],
    ['discussion', '課程討論'],
    ['notes', '課程筆記'],
    ['attendance', '出席'],
    ...(teacher ? [['members', '名冊'] as [CoursePanel, string]] : []),
  ];
  const pending =
    data.workspace.state === 'active'
      ? data.assignments.filter((item) => item.state === 'open' && !item.mySubmission)
      : [];
  const nextAssignment = prioritizeCourseAssignments(pending, data.workspace)[0];
  const submitted = data.assignments.filter((item) => !!item.mySubmission).length;
  const thisWeek = courseWeek(now);
  const weekCount = (teacher ? data.assignments : pending).filter((item) => thisWeek(item.dueAt)).length;
  const overdueCount = pending.filter(
    (item) => assignmentReferenceTiming(item, data.workspace, now) === 'overdue',
  ).length;
  const nextAssignmentTiming = nextAssignment
    ? assignmentReferenceTiming(nextAssignment, data.workspace, now)
    : 'none';
  const acceptAssignment = (assignment: NuniAssignment) => {
    assignmentRevision.current += 1;
    refreshOutline();
    setData((current) =>
      current && current.workspace.id === assignment.workspaceId
        ? {
            ...current,
            assignments: current.assignments.map((item) =>
              item.id === assignment.id ? assignment : item,
            ),
          }
        : current,
    );
  };
  const navigation = (
    <div
      className={`${styles.courseTabs} ${workspaceStyles.tabs}`}
      data-student={!teacher}
      role="tablist"
      aria-label="課程內容"
    >
      {tabs.map(([value, label]) => (
        <button
          key={value}
          type="button"
          role="tab"
          id={`tab-${value}`}
          aria-selected={tab === value}
          aria-controls={`panel-${value}`}
          tabIndex={tab === value ? 0 : -1}
          onClick={() => setTab(value)}
          onKeyDown={(event) => {
            const keys = tabs.map(([key]) => key);
            const index = keys.indexOf(value);
            const next =
              event.key === 'ArrowRight'
                ? (index + 1) % keys.length
                : event.key === 'ArrowLeft'
                  ? (index + keys.length - 1) % keys.length
                  : event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? keys.length - 1
                      : null;
            if (next !== null) {
              event.preventDefault();
              setTab(keys[next]);
              document.getElementById(`tab-${keys[next]}`)?.focus();
            }
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
  return (
    <>
      <Link href={courseListHref} className={workspaceStyles.backLink} transitionTypes={['nav-back']}>
        <span aria-hidden>←</span> 我的課程
      </Link>
      <CourseHeader
        title={data.workspace.title}
        source="nuni 課程"
        role={courseRoleLabels[data.workspace.memberRole]}
        badges={
          data.workspace.state === 'archived' ? (
            <span className={workspaceStyles.archived}>已封存</span>
          ) : null
        }
        actions={
          <button
            type="button"
            className={`${styles.button} ${styles.secondary}`}
            onClick={reload}
            disabled={refreshing}
          >
            更新內容
          </button>
        }
        status={refreshing ? '正在更新…' : null}
      />
      {error && (
        <p role="alert" className={styles.notice}>
          {error} 已保留目前內容。{' '}
          <button
            type="button"
            className={`${styles.button} ${styles.secondary}`}
            onClick={reload}
            disabled={refreshing}
          >
            重試
          </button>
        </p>
      )}
      {!teacher && navigation}
      <section
        hidden={!teacher && tab !== 'outline' && !weekHash}
        className={workspaceStyles.overview}
        id="week"
        tabIndex={-1}
        aria-labelledby="nuni-week-title"
      >
        <div className={workspaceStyles.overviewTop}>
          <h2 id="nuni-week-title">{teacher ? '作業概況' : '待處理'}</h2>
          <button
            type="button"
            className={workspaceStyles.textButton}
            onClick={() => setTab('assignments')}
          >
            查看全部作業 <span aria-hidden>→</span>
          </button>
        </div>
        <dl className={workspaceStyles.metrics} data-role={teacher ? 'teacher' : 'student'}>
          <div>
            <dt>{teacher ? '已發布作業' : '待繳作業'}</dt>
            <dd>{teacher ? data.assignments.length : pending.length}</dd>
          </div>
          <div>
            <dt>{teacher ? '已收到繳交' : '已繳作業'}</dt>
            <dd>
              {teacher
                ? data.assignments.reduce((total, item) => total + item.submissionCount, 0)
                : submitted}
            </dd>
          </div>
          {!teacher && (
            <div data-urgent={overdueCount > 0}>
              <dt>已過參考時間</dt>
              <dd>{overdueCount}</dd>
            </div>
          )}
          <div>
            <dt>{teacher ? '本週參考期限' : '本週待繳'}</dt>
            <dd>{weekCount}</dd>
          </div>
        </dl>
        {data.workspace.state === 'archived' ? (
          <p className={workspaceStyles.overviewNote}>課程已封存，內容與紀錄仍可查看。</p>
        ) : !teacher && nextAssignment ? (
          <a
            className={workspaceStyles.nextTask}
            data-urgency={nextAssignmentTiming}
            href={`#assignment-${encodeURIComponent(nextAssignment.id)}`}
            onClick={() => setTab('assignments')}
          >
            <span className={workspaceStyles.nextLabel}>
              {nextAssignmentTiming === 'overdue' ? '參考時間已過 · 優先補交' : '接著處理'}
            </span>
            <strong>{nextAssignment.title}</strong>
            <span className={workspaceStyles.nextTime}>
              {nextAssignment.dueAt
                ? `${nextAssignmentTiming === 'overdue' ? '仍在收件 · 原參考時間' : '參考時間'} ${formatTaipeiDateTime(nextAssignment.dueAt, { seconds: false })}`
                : '未設定參考期限'}
            </span>
            <span className={workspaceStyles.nextArrow} aria-hidden>
              →
            </span>
          </a>
        ) : !teacher ? (
          <p className={workspaceStyles.overviewNote}>
            目前沒有待繳作業。
          </p>
        ) : null}
      </section>
      {teacher && navigation}
      <CourseAccessBoundary beginRequest={beginCourseRequest}>
        {tab === 'attendance' && session && (
          <section role="tabpanel" id="panel-attendance" aria-labelledby="tab-attendance">
            <TronClassAttendanceEntry context={session.context} />
            <ClassroomSessions
              workspaceId={id}
              context={session.context}
              isTeacher={teacher}
              readOnly={data.workspace.state !== 'active'}
              units={(units ?? []).map(({ id: unitId, title }) => ({ id: unitId, title }))}
              beginRequest={beginCourseRequest}
              refreshVersion={epoch}
            />
          </section>
        )}
        {tab === 'announcements' && (
          // nuni courses have no announcement model yet: an honest empty state, no sample rows.
          <section role="tabpanel" id="panel-announcements" aria-labelledby="tab-announcements">
            <StatusView kind="empty" size="compact" title="尚無課程公告" />
          </section>
        )}
        {tab === 'members' && teacher && session && (
          <section role="tabpanel" id="panel-members" aria-labelledby="tab-members">
            <CourseMembers
              workspace={data.workspace}
              context={session.context}
              beginRequest={beginCourseRequest}
              refreshVersion={epoch}
            />
          </section>
        )}
        {tab === 'notes' && (
          <section role="tabpanel" id="panel-notes" aria-labelledby="tab-notes">
            {sessionLoading || notesCampus.status === 'loading' ? <p role="status">正在確認課程…</p>
              : !session || pendingLogout || sessionError || !notesCampus.schoolId || notesCampus.status !== 'ready' ?
                <p role="status">請確認登入帳號及所選校園後開啟筆記。</p>
              : <PlatformCourseNotes key={JSON.stringify([session.context, session.platformAccountId, notesCampus.schoolId, id])}
                  scope={{ source: 'nuni', ownerId: session.platformAccountId, schoolId: notesCampus.schoolId, courseId: id }}
                  read={readNotesWorkspace} onBack={() => setTab('outline')} />}
          </section>
        )}
        {tab === 'discussion' && session && (
          <section role="tabpanel" id="panel-discussion" aria-labelledby="tab-discussion">
            <UnconnectedCourseDiscussion key={JSON.stringify([session.platformAccountId, id])}
              account={session.platformAccountId} workspace={id} onSource={() => setTab('outline')} />
          </section>
        )}
        <section
          role="tabpanel"
          id="panel-outline"
          aria-labelledby="tab-outline"
          hidden={tab !== 'outline'}
        >
          <CourseLearningPath
            workspace={data.workspace}
            assignments={data.assignments}
            assignmentsError={error}
            assignmentsLoading={refreshing}
            units={units}
            unitsError={unitsError}
            refreshVersion={outlineVersion}
            reloadUnits={reloadUnits}
            onUnitCreated={acceptUnit}
            onNavigate={setTab}
          />
        </section>
        <section
          role="tabpanel"
          id="panel-materials"
          aria-labelledby="tab-materials"
          hidden={tab !== 'materials'}
        >
          <CourseMaterials workspace={data.workspace} units={units} onChanged={refreshOutline} />
        </section>
        <section
          role="tabpanel"
          id="panel-quizzes"
          aria-labelledby="tab-quizzes"
          hidden={tab !== 'quizzes'}
        >
          <CourseQuizzes workspace={data.workspace} units={units} onChanged={refreshOutline} />
        </section>
        <section
          role="tabpanel"
          id="panel-assignments"
          aria-labelledby="tab-assignments"
          hidden={tab !== 'assignments'}
        >
          <div className={teacher ? styles.grid : workspaceStyles.studentWork}>
            <p role="status">
              {assignmentSyncLabel(assignmentSync)}
              {assignmentSync.updatedAt
                ? ` · 最後更新 ${formatTaipeiDateTime(assignmentSync.updatedAt, { seconds: true })}`
                : ' · 尚未確認最新狀態'}
            </p>
            <CourseAssignments
              liveActive={tab === 'assignments'}
              key={`${data.workspace.memberRole}:${data.workspace.state}`}
              assignments={data.assignments}
              syncVersion={assignmentSync.updatedAt}
              workspace={data.workspace}
              reload={reload}
              onConfirmed={acceptAssignment}
            />
            <p className={styles.muted}>作業約每分鐘自動更新；回到畫面、切回分頁、網路恢復、自己送出或重新整理時立即更新。校方 LMS 等未串接來源請到原系統確認。</p>
            <aside className={!teacher ? workspaceStyles.studentAside : undefined}>
              {teacher && data.workspace.state === 'active' && (
                <>
                  <details className={`${styles.panel} ${styles.compose}`}>
                    <summary>發布作業</summary>
                    <MutationForm
                      label="發布作業"
                      success="作業已發布，學生可以從這門課查看並繳交。"
                      failureTitle="發布文字作業未完成"
                      review={{
                        title: '確認發布文字作業',
                        rows: (form) => [
                          { label: '課程', value: data.workspace.title },
                          { label: '作業標題', value: String(form.get('title') || '').trim() },
                          { label: '作業說明', value: String(form.get('instructions') || '').trim() },
                          {
                            label: '截止時間',
                            value: String(form.get('dueAt') || '').replace('T', ' ') || '未設定',
                          },
                        ],
                      }}
                      submit={async (form, key) => {
                        const due = String(form.get('dueAt') || '');
                        await classes.createAssignment(id, {
                          title: String(form.get('title')),
                          instructions: String(form.get('instructions')),
                          dueAt: taipeiWallTimeToIso(due),
                          unitId: selectCourseUnit(form, units),
                          idempotencyKey: key,
                        });
                        reload();
                      }}
                    >
                      <label>
                        作業名稱
                        <input name="title" required maxLength={160} />
                      </label>
                      <label>
                        作業說明
                        <textarea name="instructions" required maxLength={8000} />
                      </label>
                      <CourseUnitSelect units={units} />
                      <label>
                        參考期限（選填）
                        <input name="dueAt" type="datetime-local" />
                      </label>
                      <p className={styles.muted}>
                        參考期限不會自動停止收件。需要結束繳交時，請在作業內選擇「停止收件」。
                      </p>
                    </MutationForm>
                  </details>
                  {data.workspace.memberRole === 'owner-teacher' && (
                    <section className={styles.panel}>
                      <h2>邀請學生</h2>
                      <p className={styles.muted}>產生可供 30 人使用的邀請碼。</p>
                      <MutationForm
                        label="產生邀請碼"
                        submit={async (_, key) => {
                          const started = generation.current;
                          const invite = await classes.invite(id, key);
                          if (started !== generation.current)
                            throw new NuniError(409, 'SESSION_CHANGED');
                          setCode(invite.code);
                        }}
                      >
                        {null}
                      </MutationForm>
                      {code && (
                        <p className={styles.code} role="status">
                          {code}
                        </p>
                      )}
                    </section>
                  )}
                </>
              )}
            </aside>
          </div>
        </section>
      </CourseAccessBoundary>
    </>
  );
}

function AccountMembershipEntry({
  context,
  paused,
  refreshAccount,
}: {
  context: string;
  paused: boolean;
  refreshAccount: () => Promise<void>;
}) {
  const [confirmed, setConfirmed] = useState(!paused);
  useEffect(() => {
    if (!paused) setConfirmed(true);
  }, [paused]);
  return confirmed ? (
    <AccountMemberships context={context} paused={paused} refreshAccount={refreshAccount} />
  ) : null;
}

function useTronClassEntryVisible(context: string) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void createTronClassClient({ kind: 'platform', context }).status(controller.signal).then(
      () => { if (!controller.signal.aborted) setVisible(true); },
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        setVisible(!(reason instanceof TronClassRequestError && reason.status === 503 && reason.code === 'TRONCLASS_DISABLED'));
      },
    );
    return () => controller.abort();
  }, [context]);
  return visible;
}

function TronClassAttendanceLink() {
  return <Link className={styles.row} href="/tronclass?tab=attendance">
    <span>TronClass 點名</span>
    <CampusIcon name="arrow" size={20} />
  </Link>;
}

function TronClassAttendanceEntry({ context }: { context: string }) {
  const visible = useTronClassEntryVisible(context);
  return visible ? <TronClassAttendanceLink /> : null;
}

function TronClassEntry({ context }: { context: string }) {
  const [mode, setMode] = useState<'hidden' | 'connect' | 'open'>('hidden');
  useEffect(() => {
    const controller = new AbortController();
    void createTronClassClient({ kind: 'platform', context }).status(controller.signal).then(
      (connection) => {
        if (controller.signal.aborted) return;
        setMode(connection.connected && connection.revision ? 'open' : 'connect');
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        setMode(reason instanceof TronClassRequestError && reason.status === 503 && reason.code === 'TRONCLASS_DISABLED'
          ? 'hidden' : 'connect');
      },
    );
    return () => controller.abort();
  }, [context]);

  // Rendered last in the course list's side column, so its late arrival
  // never moves the courses or the panels above it.
  if (mode === 'hidden') return null;
  return (
    <section className={studyStyles.sidePanel}>
      <div className={studyStyles.sideTitle}>
        <CampusIcon name="course" size={20} />
        <h2>連接靜宜大學的玩課雲課程</h2>
      </div>
      <Link className={`${styles.button} ${styles.secondary}`} href="/tronclass">
        {mode === 'open' ? '玩課雲課程' : '連接靜宜玩課雲'} <span aria-hidden="true">→</span>
      </Link>
      <TronClassAttendanceLink />
    </section>
  );
}

function NuniContent({ googleLinkEnabled }: { googleLinkEnabled: boolean }) {
  const pathname = usePathname() || '/';
  const campusSearch = useCampusNavigationSearch(useSearchParams());
  const hydrated = useClientHydrated();
  const { session, loading, error, refresh, pendingLogout, logout } = useNuniSession();
  let content: ReactNode;
  const coursePath = /^\/classroom\/course\//.test(pathname);
  if (!hydrated || (loading && !session))
    content = coursePath ? (
      <>
        {/* Holds the place of the course's back link, so nothing moves once it loads. */}
        <span className={workspaceStyles.backLink} aria-hidden="true">
          <Skeleton width="5rem" height="1rem" />
        </span>
        <CourseSkeleton label="正在確認登入狀態…" />
      </>
    ) : (
      <PageLoadingCard message="正在確認登入狀態…" />
    );
  else if (!session && pathname === '/classroom') content = <ClassroomSignIn />;
  else if (!session || pathname === '/classroom/login') content = <Login />;
  else if (pathname === '/classroom/account')
    content = (
      <section className={styles.panel}>
        <h1>我的帳號</h1>
        <p className={styles.muted}>
          查看各校資格，或用學校配發的信箱提出申請。課程身分仍由各課程管理。
        </p>
        <Link className={styles.button} href={campusServiceHref('/classroom', campusSearch)}>
          前往我的課程
        </Link>
        {googleLinkEnabled && !loading && !error && !pendingLogout && (
          <Link className={styles.button} href="/auth/platform/link/google">
            管理登入方式
          </Link>
        )}
        {!error && !pendingLogout && (
          <AccountMembershipEntry
            key={`${session.platformAccountId}:${session.context}`}
            context={session.context}
            paused={loading}
            refreshAccount={refresh}
          />
        )}
      </section>
    );
  else if (pathname === '/classroom')
    content = (
      <UnifiedWorkspaceList
        key={`${session.platformAccountId}:${session.context}`}
        session={session}
        paused={loading || !!error || !!pendingLogout}
        refreshSession={refresh}
        sidebarFooter={<>
          <LinkedSchoolTimetable connectWhenDisconnected={false} />
          <TronClassEntry key={session.context} context={session.context} />
        </>}
      />
    );
  else if (pathname === '/classroom/material-bookmarks') content = <MaterialBookmarks />;
  else if (/^\/classroom\/course\/cw_[0-9a-f-]{36}$/.test(pathname))
    content = <Workspace key={`${session.context}:${pathname}`} id={pathname.split('/')[3]} />;
  else
    content = (
      <section className={styles.panel}>
        <h1>找不到這個課程空間</h1>
        <p className={styles.muted}>請回到課程空間確認網址，或從「所有服務」前往其他校園功能。</p>
        <Link className={styles.button} href={campusServiceHref('/classroom', campusSearch)}>
          回到我的課程
        </Link>
      </section>
    );
  return (
    <SiteShell header={<NuniHeader />}>
      {error && (
        <div role="alert" className={styles.notice}>
          {error}
          <button
            className={`${styles.button} ${styles.secondary}`}
            onClick={() => void (pendingLogout ? logout() : refresh())}
          >
            重試
          </button>
        </div>
      )}
      {loading && session && <PageLoadingCard message="正在確認登入狀態…" compact />}
      <div hidden={loading && !!session} inert={loading && !!session}>
        {content}
      </div>
    </SiteShell>
  );
}

export function NuniApp({ googleLinkEnabled = false }: { googleLinkEnabled?: boolean } = {}) {
  return (
    <Suspense fallback={<PageLoadingCard message="載入中…" />}>
      <NuniContent googleLinkEnabled={googleLinkEnabled} />
    </Suspense>
  );
}
