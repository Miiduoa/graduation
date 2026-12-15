'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AppHeader } from '@/components/AppHeader';
import { AppFrame } from '@/components/AppFrame';
import { TodayAssistantDisclosure, type TodayAssistantHandle } from '@/components/TodayCampusEntry';
import { AccountIdentity } from '@/components/AccountIdentity';
import { AccountWorkspaces } from '@/components/AccountWorkspaces';
import type { IdentityPart, TeachingIdentity } from '@/lib/accountIdentity';
import { TodayAgent } from '@/features/nuni/TodayAgent';
import type { HomeCourse } from '@/lib/homeOverview';
import {
  ACCOUNT_TERMS,
  TEACHING_ROLE_LABEL,
  schoolWorkLinks,
} from '@campus/shared/src/accountWork';
import { StudentTodayPage } from '@/components/today/StudentToday';
import { LinkedSchoolTimetable } from '@/components/timetable/TronClassTimetable';
import { TodaySchoolCoursework } from '@/components/today/TodaySchoolCoursework';
import { TeacherTodayPage } from '@/components/today/TeacherToday';
import type { TodayWorkItem } from '@/components/today/todayTimeline';
import { todayTodosFromHomeTasks } from '@/lib/todayScreen';
import { useTodaySnapshot } from '@/lib/useTodaySnapshot';
import { takeSignedInLanding, workbenchLanding } from '@/lib/signedInLanding';
import { usePuOfficialCreditAudit } from '@/lib/usePuOfficialCreditAudit';
import { HomeRecommendations } from '@/components/today/HomeRecommendations';
import {
  rankHomeRecommendations,
  type HomeRecommendation,
} from '@campus/shared/src/homeRecommendations';
import { todayAgentTaskKey, tronClassTodayAgentTasks } from '@/lib/todayAgentTasks';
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
    schoolTimetable,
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

  // A sign-in with no task to return to opens an administrator's workbench once.
  useEffect(() => {
    if (sessionLoading || !takeSignedInLanding()) return;
    if (blocked || pendingLogout || sessionError) return;
    const workbench = workbenchLanding({ isPlatformOperator, schoolRoles });
    if (workbench) window.location.replace(workbench);
  }, [sessionLoading, blocked, pendingLogout, sessionError, isPlatformOperator, schoolRoles]);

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
  const schoolLmsTasks = rows.tronclass?.data?.tasks;
  const todos = useMemo<TodayWorkItem[]>(() => {
    const fromNuni = new Set(nuniTasks ?? []);
    // School LMS rows reach the list once, through the verified agent tasks below.
    const fromSchoolLms = new Set(schoolLmsTasks ?? []);
    const existing = (data?.tasks ?? []).filter((task) => !fromSchoolLms.has(task)).flatMap((task) =>
      todayTodosFromHomeTasks([task]).map((todo) => ({
        ...todo,
        kind: task.kind ?? 'assignment',
        acceptsLate: task.acceptsLate,
        source: fromNuni.has(task) ? ('nuni' as const) : ('school' as const),
      })),
    );
    return [...existing, ...schoolTasks.flatMap(task => todayTodosFromHomeTasks([task]).map(todo => ({
      ...todo, id: todayAgentTaskKey(task), href: task.href, source: 'school' as const,
    })))];
  }, [data, nuniTasks, schoolLmsTasks, schoolTasks]);
  const agentTasks = useMemo(() => [
    ...(!rows.nuni?.loading && !rows.nuni?.error ? nuniTasks ?? [] : []),
    ...schoolTasks,
  ], [nuniTasks, rows.nuni?.loading, rows.nuni?.error, schoolTasks]);
  const creditAudit = usePuOfficialCreditAudit(schoolCourseworkCampusId ?? null);
  const firstTeachingHref = teaching[0] ? teachingCourseHref(teaching[0]) : null;
  const teachingCount = teaching.length;
  const studyingCount = studying.length;
  const recommendations = useMemo<HomeRecommendation[]>(() => {
    if (!now || blocked || sessionLoading) return [];
    const creditAuditStatus = !schoolCourseworkCampusId
      ? 'unavailable'
      : creditAudit.loading
        ? 'loading'
        : creditAudit.needsLogin
          ? 'needs-login'
          : creditAudit.error
            ? 'error'
            : creditAudit.snapshot
              ? 'ready'
              : 'unavailable';
    return rankHomeRecommendations({
      now,
      signedIn,
      roles: {
        isPlatformOperator,
        schoolRole: uid ? role : null,
        campusRole: campusRole ?? null,
        teachingCourseCount: teachingCount,
        studyingCourseCount: studyingCount,
        appealsAssigned,
        operatorHref: isPlatformOperator ? workbenchLanding({ isPlatformOperator: true }) : null,
        teacherHref: firstTeachingHref,
        schoolWorkHref: uid ? workbenchLanding({ schoolRoles }) : null,
      },
      school: {
        linked: Boolean(uid || (platformSession?.courseworkRevision && schoolCourseworkCampusId)),
        schoolId: schoolCourseworkCampusId ?? null,
      },
      affiliation: null,
      nextClass: null,
      todos: todos.map((todo) => ({
        id: todo.id,
        title: todo.title,
        dueAt:
          typeof todo.dueAt === 'number' && Number.isFinite(todo.dueAt)
            ? new Date(todo.dueAt).toISOString()
            : null,
        href: todo.href ?? null,
      })),
      todosStatus: !signedIn
        ? 'unavailable'
        : busy
          ? 'loading'
          : error || data?.tasksError
            ? 'error'
            : 'ready',
      creditAudit: creditAuditStatus === 'ready' ? creditAudit.snapshot : null,
      creditAuditStatus,
    });
  }, [
    now, blocked, sessionLoading, schoolCourseworkCampusId, creditAudit.loading,
    creditAudit.needsLogin, creditAudit.error, creditAudit.snapshot, signedIn,
    isPlatformOperator, uid, role, campusRole, teachingCount, studyingCount,
    appealsAssigned, firstTeachingHref, schoolRoles, platformSession, todos, busy,
    error, data?.tasksError,
  ]);
  const refreshing = loading && Boolean(data);
  // A missing school connection is setup, not a failed read; TodayWelcome holds the entry.
  const readFailures = sources.filter((source) => {
    const row = rows[source];
    return !row?.requiresConnection &&
      Boolean(row?.error || (source === 'tronclass' && row?.data?.tasksError));
  });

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

  // The planning agent keeps its exact-task 安排 flow, confirmation and receipts on Today.
  const agent = platformSession ? (
    <TodayAgent
      key={JSON.stringify(['agent', owner, assistantCampusId, blocked])}
      compact
      context={platformSession.context}
      accountId={platformSession.accountId}
      tasks={agentTasks}
      now={now}
      loading={!agentTasks.length && (!rows.nuni || rows.nuni.loading ||
        schoolCoursework.view.phase === 'checking' || schoolCoursework.view.phase === 'reading')}
      error={!schoolTasks.length ? rows.nuni?.error ?? undefined : undefined}
      partialError={[rows.nuni?.data?.tasksError, schoolTasks.length && rows.nuni?.error,
        schoolCoursework.view.phase === 'error' && schoolCoursework.view.message,
        schoolCoursework.view.snapshot?.partial && '部分校方作業仍待核對。'].filter(Boolean).join(' ') || undefined}
      onRetry={() => { retrySource('nuni'); void schoolCoursework.load(schoolCoursework.view.phase === 'ready'); }}
    />
  ) : null;

  const teachingIdentity: IdentityPart<TeachingIdentity[]> =
    teaching.length || (!busy && !failed)
      ? {
          status: 'ok',
          items: teaching.map((course) => ({
            id: course.id,
            name: course.name,
            role: TEACHING_ROLE_LABEL[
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
          schoolTimetableData={schoolTimetable}
          onRetrySchoolTimetable={() => void schoolTimetable.reload()}
          courseworkScopeKey={JSON.stringify([owner, schoolCourseworkCampusId, rows.tronclass?.revision])}
          assistant={assistant}
          agent={agent}
          workspaces={workspaces}
          workspacesFirst={isPlatformOperator || !!schoolRoles?.length}
          schoolTimetable={platformSession?.courseworkRevision && schoolCourseworkCampusId
            ? <LinkedSchoolTimetable connectWhenDisconnected={false} /> : null}
          schoolCoursework={
            platformSession && schoolCourseworkCampusId ? (
              <TodaySchoolCoursework
                session={platformSession}
                schoolId={schoolCourseworkCampusId}
                coursework={schoolCoursework}
                integrated
                loginRevision={platformSession.courseworkRevision}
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
      {!blocked && teacherOnly && platformSession && schoolCourseworkCampusId && <LinkedSchoolTimetable />}
      {blocked && assistant}
      {!blocked && signedIn ? (
        <HomeRecommendations
          recommendations={recommendations}
          loading={signedIn && (busy || creditAudit.loading) && !recommendations.length}
        />
      ) : null}
      {data?.recentFeedback?.length ? (
        // Published grades stay reachable from Today: one row per assignment, score and comment only.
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
        // One stable slot: a refresh is announced, and only a failure is shown.
        <div className={styles.sourceSlot}>
          {refreshing ? (
            <p className={styles.srOnly} role="status">
              正在更新課程待辦…
            </p>
          ) : null}
          {readFailures.length ? (
            // Only a failure is shown; a successful read adds no standing status line.
            <section className={styles.sourceAlert} aria-labelledby="source-alert-title">
              <h2 id="source-alert-title">暫時讀不到課程資料</h2>
              <div className={styles.sourceAlertActions}>
                {readFailures.map((source) => {
                  const row = rows[source];
                  const sourceError =
                    row?.error || (source === 'tronclass' ? row?.data?.tasksError : null);
                  if (!row || !sourceError) return null;
                  return (
                    <span key={source} className={styles.sourceAlertItem}>
                      <button
                        type="button"
                        className={styles.sourceRetry}
                        onClick={() => retrySource(source)}
                        aria-describedby={`source-error-${source}`}
                      >
                        重試{source === 'nuni' ? ' nuni ' : source === 'tronclass' ? '學校' : '校園'}課程
                      </button>
                      <span id={`source-error-${source}`} className={styles.srOnly}>
                        {sourceError}
                      </span>
                    </span>
                  );
                })}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}
    </AppFrame>
  );
}
