'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AppHeader } from '@/components/AppHeader';
import { AppFrame } from '@/components/AppFrame';
import { StudentCardEntry } from '@/components/StudentCardEntry';
import { TodayAssistantDisclosure, type TodayAssistantHandle } from '@/components/TodayCampusEntry';
import { AccountIdentity } from '@/components/AccountIdentity';
import { AccountWorkspaces } from '@/components/AccountWorkspaces';
import type { IdentityPart, TeachingIdentity } from '@/lib/accountIdentity';
import { TodayAgent } from '@/features/nuni/TodayAgent';
import type { HomeCourse } from '@/lib/homeOverview';
import { ACCOUNT_TERMS, TEACHING_ROLE_LABEL, schoolWorkLinks } from '@campus/shared/src/accountWork';
import { StudentTodayPage } from '@/components/today/StudentToday';
import { TronClassCourseList, TronClassTimetable } from '@/components/timetable/TronClassTimetable';
import { TeacherTodayPage } from '@/components/today/TeacherToday';
import { TodaySchoolCoursework } from '@/components/today/TodaySchoolCoursework';
import type { TodayWorkItem } from '@/components/today/todayTimeline';
import { formatUpdatedAt } from '@campus/shared/src/pickNextAction';
import { todayTodosFromHomeTasks } from '@/lib/todayScreen';
import { useTodaySnapshot } from '@/lib/useTodaySnapshot';
import { todayAgentTaskKey, tronClassTodayAgentTasks } from '@/lib/todayAgentTasks';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import styles from './home.module.css';

const teachingRoles = ['owner', 'instructor', 'moderator', 'owner-teacher', 'co-teacher'];
const courseHref = (course: HomeCourse) =>
  course.href ?? `/course/${encodeURIComponent(course.id)}`;
/** 授課課程開教師工作台（批改、成績），與純教師首頁一致；nuni 課程保留原目的地。 */
const teachingCourseHref = (course: HomeCourse) =>
  courseHref(course).replace(/^\/course\//, '/teacher/course/');

export default function HomePage() {
  const assistantEntry = useRef<TodayAssistantHandle>(null);
  const {
    session,
    mergedHomeData: data,
    sourceRows: rows,
    schoolCoursework,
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
  } = useTodaySnapshot();

  const {
    ownerKey: owner,
    uid,
    platformSession,
    schoolId: assistantCampusId,
    schoolCourseworkCampusId,
    signedIn,
    loading: sessionLoading,
    blocked,
    pendingLogout,
    error: sessionError,
    isPlatformOperator,
    schoolRoles,
    rawSchoolRole: role,
    appealsAssigned,
    campusRole,
    activeSources: sources,
    refreshSession,
    logoutSession,
  } = session;
  const tronClassConnectEnabled = useTronClassConnectEnabled();

  const assistantIdentity = JSON.stringify([owner, blocked]);
  const [assistantBoundary, setAssistantBoundary] = useState({
    identity: assistantIdentity,
    campusId: assistantCampusId,
    version: 0,
  });
  if (
    assistantBoundary.identity !== assistantIdentity ||
    (assistantBoundary.campusId !== undefined && assistantBoundary.campusId !== assistantCampusId)
  ) {
    setAssistantBoundary({
      identity: assistantIdentity,
      campusId: assistantCampusId,
      version: assistantBoundary.version + 1,
    });
  } else if (assistantBoundary.campusId !== assistantCampusId) {
    setAssistantBoundary({ ...assistantBoundary, campusId: assistantCampusId });
  }

  const assistantScope = JSON.stringify([assistantIdentity, assistantBoundary.version]);
  const [openAssistantScope, setOpenAssistantScope] = useState<string | null>(null);
  const handleAssistantToggle = useCallback(
    (open: boolean) => {
      setOpenAssistantScope(open ? assistantScope : null);
    },
    [assistantScope],
  );
  if (openAssistantScope !== null && openAssistantScope !== assistantScope) {
    setOpenAssistantScope(null);
  }

  const refreshSchoolSession = useCallback(() => { void refreshSession(); }, [refreshSession]);
  const schoolCourseworkView = schoolCoursework.view;
  const schoolTasks = useMemo(
    () => platformSession && schoolCourseworkCampusId === 'pu' && !blocked && !sessionLoading
      ? tronClassTodayAgentTasks(schoolCoursework.view, now?.getTime() ?? NaN) : [],
    [schoolCoursework.view, platformSession, schoolCourseworkCampusId, blocked, sessionLoading, now],
  );


  const teaching = data?.courses.filter((course) => teachingRoles.includes(course.role)) ?? [];
  const studying = data?.courses.filter((course) => course.role === 'student' || course.role === 'member') ?? [];

  const [presentation, setPresentation] = useState<{ owner: string; teacherOnly: boolean } | null>(
    null,
  );
  const presentationReady = presentation?.owner === owner;
  if (!owner || sessionLoading || blocked || !sources.length) {
    if (presentation) setPresentation(null);
  } else if (
    openAssistantScope !== assistantScope &&
    sources.every((source) => rows[source] && !rows[source]?.loading)
  ) {
    const nextTeacherOnly =
      Boolean(teaching.length) &&
      !studying.length &&
      !data?.courses.some(course => course.role === 'unknown') &&
      !data?.tasks.length &&
      !schoolTasks.length &&
      (!failed || presentationReady);
    if (!presentationReady || presentation.teacherOnly !== nextTeacherOnly) {
      setPresentation({ owner, teacherOnly: nextTeacherOnly });
    }
  }
  const teacherOnly = presentationReady && presentation.teacherOnly;


  // Each to-do keeps the source it was read from, so Today can label it when
  // sources are mixed. Removed to-dos leave through the list's own exit animation.
  const nuniTasks = rows.nuni?.data?.tasks;
  const todos = useMemo<TodayWorkItem[]>(() => {
    const existing = sources.flatMap(source =>
      todayTodosFromHomeTasks(rows[source]?.data?.tasks ?? []).map(todo => ({
        ...todo,
        source,
        id: source === 'tronclass' ? JSON.stringify([source, rows[source]?.revision, todo.id]) : todo.id,
      })),
    );
    // Student-role school work already arrives through the tronclass source row
    // (native classroom destination); only add school tasks it does not carry.
    const carried = new Set((rows.tronclass?.data?.tasks ?? []).map(task => `${task.courseId}:${task.id}`));
    return [...existing, ...schoolTasks
      .filter(task => !carried.has(`${task.courseId}:${task.id}`))
      .flatMap(task => todayTodosFromHomeTasks([task]).map(todo => ({
        ...todo, id: todayAgentTaskKey(task), href: task.href, source: 'school' as const,
      })))];
  }, [sources, rows, schoolTasks]);
  const agentTasks = useMemo(() => [
    ...(!rows.nuni?.loading && !rows.nuni?.error ? nuniTasks ?? [] : []),
    ...schoolTasks,
  ], [nuniTasks, rows.nuni?.loading, rows.nuni?.error, schoolTasks]);
  const refreshing = loading && Boolean(data);

  const assistant = (
    <TodayAssistantDisclosure
      key={`assistant:${assistantScope}`}
      preferredWorkContext={
        !sessionLoading && !blocked && isPlatformOperator
          ? 'operator'
          : teacherOnly
            ? 'teacher'
            : uid && ['staff', 'department_head', 'principal', 'admin'].includes(campusRole ?? '')
              ? 'staff'
              : undefined
      }
      ref={assistantEntry}
      onOpenChange={handleAssistantToggle}
    />
  );

  const agent = platformSession ? (
    <TodayAgent
      key={JSON.stringify(['agent', owner, assistantCampusId, blocked])}
      compact
      context={platformSession.context}
      accountId={platformSession.accountId}
      tasks={agentTasks}
      schoolCoursework={schoolCourseworkCampusId ? { source: 'tronclass', tasks: rows.tronclass?.data?.tasks ?? [],
        loading: !rows.tronclass || rows.tronclass.loading,
        error: rows.tronclass?.error || rows.tronclass?.data?.tasksError || undefined } : undefined}
      now={now}
      loading={!agentTasks.length && (!rows.nuni || rows.nuni.loading ||
        schoolCoursework.view.phase === 'checking' || schoolCoursework.view.phase === 'reading')}
      error={!schoolTasks.length ? rows.nuni?.error ?? undefined : undefined}
      partialError={[rows.nuni?.data?.tasksError, schoolTasks.length && rows.nuni?.error,
        rows.tronclass?.error, rows.tronclass?.data?.tasksError,
        schoolCoursework.view.phase === 'error' && schoolCoursework.view.message,
        schoolCoursework.view.snapshot?.partial && '部分校方作業仍待核對。'].filter(Boolean).join(' ') || undefined}
      onRetry={() => { retryIncompleteSources(); void schoolCoursework.load(schoolCoursework.view.phase === 'ready'); }}
    />
  ) : null;

  const teachingIdentity: IdentityPart<TeachingIdentity[]> =
    teaching.length || (!busy && !failed)
      ? {
          status: 'ok',
          items: teaching.map((course) => ({
            id: course.id,
            name: course.name,
            role:
              TEACHING_ROLE_LABEL[
                course.role === 'co-teacher' || course.role === 'moderator'
                  ? course.role
                  : 'owner-teacher'
              ],
            href: teachingCourseHref(course),
          })),
        }
      : { status: 'pending' };

  // 校方工作只看目前選定學校、已確認的本校成員角色；沒有學校連線時不推測。
  const schoolRole = uid ? role : null;
  const hasSchoolWork = schoolWorkLinks(schoolRole, { appealsAssigned }).length > 0;
  const workspaces =
    signedIn && platformSession ? (
      <AccountIdentity
        context={platformSession.context}
        accountId={platformSession.accountId}
        variant="home"
        isPlatformOperator={isPlatformOperator}
        schools={schoolRoles}
        includeTeaching={!teacherOnly}
        teaching={teachingIdentity}
        schoolRole={schoolRole}
        appealsAssigned={appealsAssigned}
      />
    ) : signedIn && !sessionLoading && ((!teacherOnly && teaching.length) || hasSchoolWork) ? (
      <AccountWorkspaces
        data={{
          teaching: teacherOnly ? { status: 'ok', items: [] } : teachingIdentity,
          stores: { status: 'ok', items: [] },
          applications: { status: 'ok', items: [] },
        }}
        isPlatformOperator={false}
        loading={false}
        schoolRole={schoolRole}
        appealsAssigned={appealsAssigned}
        onRetry={() => void refresh()}
      />
    ) : null;

  return (
    <AppFrame
      contentId="today-content"
      pageClassName={styles.todayPage}
      header={
        <AppHeader
          onOpenAssistant={() => assistantEntry.current?.openAssistant()}
          assistantExpanded={openAssistantScope === assistantScope}
        />
      }
    >
      {blocked ? (
        <section className={styles.focus} aria-labelledby="session-title">
          <h2 id="session-title">
            {pendingLogout ? '登出尚未完成' : `暫時無法確認 ${ACCOUNT_TERMS.platformAccount}`}
          </h2>
          <p role="alert">{sessionError || '請重試登出，再切換帳號。'}</p>
          <div className={styles.focusActions}>
            <button
              type="button"
              className={styles.primary}
              onClick={() => void (pendingLogout ? logoutSession() : refreshSession())}
              disabled={sessionLoading}
            >
              {pendingLogout ? '重試登出' : '重新確認登入'}
            </button>
          </div>
        </section>
      ) : teacherOnly ? (
        <TeacherTodayPage
          assistant={assistant}
          workspaces={workspaces}
          now={now}
          unsigned={!signedIn}
          teachingCourses={teaching}
          upcomingTodos={todos}
          coursesLoading={loading}
          coursesError={error}
          onRetryCourses={() => void refresh()}
        />
      ) : (
        <StudentTodayPage
          platformSession={platformSession ?? undefined}
          courseworkScopeKey={JSON.stringify([owner, schoolCourseworkCampusId, rows.tronclass?.revision])}
          assistant={assistant}
          agent={agent}
          workspaces={workspaces}
          schoolTimetable={platformSession?.courseworkRevision && schoolCourseworkCampusId
            ? <TronClassTimetable connectWhenDisconnected={false} /> : null}
          schoolCoursework={
            platformSession && schoolCourseworkCampusId ? (
              <TodaySchoolCoursework
                session={platformSession}
                schoolId={schoolCourseworkCampusId}
                loginRevision={platformSession.courseworkRevision}
                coursework={schoolCoursework}
                integrated
                onSessionInvalidated={refreshSchoolSession}
              />
            ) : null
          }
          now={now}
          updatedAt={updatedAt}
          signedIn={signedIn}
          unsigned={!signedIn}
          skeleton={busy}
          refreshing={refreshing}
          courseDataResolved={courseDataResolved || schoolCoursework.view.phase === 'ready'}
          todos={todos}
          todosError={error || data?.tasksError || ''}
          lmsUnconnected={lmsUnconnected && !schoolCoursework.view.connection?.connected}
          onRetryTodos={retryIncompleteSources}
        />
      )}
      {!blocked && teacherOnly && platformSession && schoolCourseworkCampusId && <TronClassTimetable />}
      {!blocked && !teacherOnly && platformSession && tronClassConnectEnabled && schoolCourseworkView?.connection?.revision ? (
        <TronClassCourseList
          key={JSON.stringify([platformSession.accountId, platformSession.context, schoolCourseworkView.connection.revision])}
          accountId={platformSession.accountId}
          context={platformSession.context}
          revision={schoolCourseworkView.connection.revision}
        />
      ) : null}
      {blocked && assistant}
      {!teacherOnly && signedIn && platformSession && tronClassConnectEnabled ? (
        <p className={styles.todayNotice}>
          <Link className="btn" href="/tronclass">
            {schoolCourseworkView?.connection?.connected &&
              (schoolCourseworkView.phase === 'ready' || schoolCourseworkView.phase === 'reading')
              ? '管理學校連接'
              : schoolCourseworkView?.phase === 'disconnected'
                ? '連接 TronClass'
                : '開啟玩課雲'}
          </Link>
        </p>
      ) : !sessionLoading && uid && !platformSession ? (
        <p className={styles.todayNotice}>
          E 校園資料擷取暫停。可獨立連接靜宜 TronClass，查看課程、作業、公告與教材。{' '}
          <Link href="/tronclass">連接 TronClass</Link> ·{' '}
          <Link href="/classroom">前往 nuni 課程</Link>
        </p>
      ) : null}
      {data?.recentFeedback?.length ? (
        <section className={styles.todayFeedback} aria-labelledby="feedback-title">
          <h2 id="feedback-title">最近公布的成績與回饋</h2>
          <ul>
            {data.recentFeedback.map((item) => (
              <li key={item.href}>
                <Link href={item.href} transitionTypes={['nav-forward']}>
                  <span>
                    {item.courseName} · {item.title}
                  </span>
                  {item.score !== null ? <span>成績：{item.score}</span> : null}
                  {item.feedback ? <span>老師評語：{item.feedback}</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {signedIn ? (
        <div className={styles.personalTools}>
          <StudentCardEntry />
        </div>
      ) : null}
      {signedIn ? (
        // One quiet row for every source: when data was updated, what is still
        // reading, and a retry beside any source that failed.
        <div className={styles.sourceStatuses} role="group" aria-label="課程來源狀態">
          {refreshing ? (
            <p className={styles.sourceUpdated} role="status">
              正在更新課程待辦…
            </p>
          ) : updatedAt ? (
            <p className={styles.sourceUpdated}>{formatUpdatedAt(updatedAt)}</p>
          ) : null}
          {sources.map((source) => {
            const row = rows[source];
            const label = source === 'nuni' ? 'nuni 課程' : source === 'tronclass' ? '學校課程' : '校園課程';
            const sourceError = row?.error || (source === 'tronclass' ? row?.data?.tasksError : null);
            return (
              <section
                key={source}
                className={styles.sourceStatus}
                aria-label={`${label}讀取狀態`}
                aria-busy={row?.loading ?? true}
              >
                <div aria-live="polite">
                  {!row || row.loading ? (
                    <p className={refreshing ? styles.loadedStatus : undefined}>{label}讀取中…</p>
                  ) : sourceError ? (
                    <>
                      <p>{sourceError}</p>
                      {row.requiresConnection ? <Link href="/tronclass?campus=pu">連接學校帳號</Link> :
                        <button type="button" onClick={() => retrySource(source)}>
                          {source === 'tronclass' ? '讀取學校課程' : source === 'nuni' ? '重試 nuni 課程' : '重試校園課程'}
                        </button>}
                    </>
                  ) : (
                    <p className={styles.loadedStatus}>{label}已更新。</p>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : null}
    </AppFrame>
  );
}
