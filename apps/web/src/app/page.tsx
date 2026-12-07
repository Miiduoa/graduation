'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AppHeader } from '@/components/AppHeader';
import { AppFrame } from '@/components/AppFrame';
import { StudentCardEntry } from '@/components/StudentCardEntry';
import { TodayAssistantDisclosure, type TodayAssistantHandle } from '@/components/TodayCampusEntry';
import { SiteFooter } from '@/components/SiteFooter';
import { AccountIdentity } from '@/components/AccountIdentity';
import { AccountWorkspaces } from '@/components/AccountWorkspaces';
import type { IdentityPart, TeachingIdentity } from '@/lib/accountIdentity';
import { TodayAgent } from '@/features/nuni/TodayAgent';
import type { HomeCourse } from '@/lib/homeOverview';
import { isTeacherRole } from '@/lib/useSchoolRole';
import { StudentTodayPage } from '@/components/today/StudentToday';
import { useTronClassIntegrationEnabled } from '@/components/SchoolLmsReadonlyProvider';
import { TodaySchoolCoursework } from '@/components/today/TodaySchoolCoursework';
import { TeacherTodayPage } from '@/components/today/TeacherToday';
import { todayTodosFromHomeTasks } from '@/lib/todayScreen';
import { useTodaySnapshot } from '@/lib/useTodaySnapshot';
import styles from './home.module.css';

const teachingRoles = ['owner', 'instructor', 'moderator', 'owner-teacher', 'co-teacher'];
const courseHref = (course: HomeCourse) =>
  course.href ?? `/course/${encodeURIComponent(course.id)}`;

export default function HomePage() {
  const tronClassEnabled = useTronClassIntegrationEnabled();
  const assistantEntry = useRef<TodayAssistantHandle>(null);
  const {
    session,
    mergedHomeData: data,
    sourceRows: rows,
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
    campusRole,
    activeSources: sources,
    refreshSession,
    logoutSession,
  } = session;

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

  const teaching = data?.courses.filter((course) => teachingRoles.includes(course.role)) ?? [];
  const studying = data?.courses.filter((course) => !teachingRoles.includes(course.role)) ?? [];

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
      !data?.tasks.length &&
      (!failed || presentationReady);
    if (!presentationReady || presentation.teacherOnly !== nextTeacherOnly) {
      setPresentation({ owner, teacherOnly: nextTeacherOnly });
    }
  }
  const teacherOnly = presentationReady && presentation.teacherOnly;

  const todos = useMemo(() => todayTodosFromHomeTasks(data?.tasks ?? []), [data]);
  const [leavingTodoIds, setLeavingTodoIds] = useState<string[]>([]);
  const previousTodos = useRef<string[]>([]);
  useEffect(() => {
    const current = todos.map((item) => item.id);
    const gone = previousTodos.current.filter((id) => !current.includes(id));
    previousTodos.current = current;
    if (!gone.length) return;
    setLeavingTodoIds(gone);
    const timer = window.setTimeout(() => setLeavingTodoIds([]), 200);
    return () => window.clearTimeout(timer);
  }, [todos]);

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
      tasks={rows.nuni?.data?.tasks ?? []}
      now={now}
      loading={!rows.nuni || rows.nuni.loading}
      error={rows.nuni?.error ?? undefined}
      partialError={rows.nuni?.data?.tasksError || undefined}
      onRetry={() => retrySource('nuni')}
    />
  ) : null;

  // A nuni teaching role does not describe the same person's role in school courses.
  const schoolCoursework = platformSession && schoolCourseworkCampusId ? (
    <TodaySchoolCoursework
      session={platformSession}
      schoolId={schoolCourseworkCampusId}
      onSessionInvalidated={() => void refreshSession()}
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
              course.role === 'co-teacher'
                ? '協同教師'
                : course.role === 'moderator'
                  ? '教學協作'
                  : '負責老師',
            href: courseHref(course),
          })),
        }
      : { status: 'pending' };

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
      />
    ) : signedIn && !sessionLoading && !teacherOnly && teaching.length ? (
      <AccountWorkspaces
        data={{
          teaching: teachingIdentity,
          stores: { status: 'ok', items: [] },
          applications: { status: 'ok', items: [] },
        }}
        isPlatformOperator={false}
        loading={false}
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
            {pendingLogout ? '登出尚未完成' : '暫時無法確認 Google 帳號'}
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
          schoolCoursework={schoolCoursework}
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
          assistant={assistant}
          agent={agent}
          workspaces={workspaces}
          schoolCoursework={schoolCoursework}
          now={now}
          updatedAt={updatedAt}
          signedIn={signedIn}
          unsigned={!signedIn}
          skeleton={busy}
          refreshing={loading && Boolean(data)}
          courseDataResolved={courseDataResolved}
          todos={todos}
          todosError={error || data?.tasksError || ''}
          lmsUnconnected={lmsUnconnected}
          leavingTodoIds={leavingTodoIds}
          onRetryTodos={retryIncompleteSources}
        />
      )}
      {blocked && assistant}
      {!sessionLoading && uid && !platformSession ? (
        <p className={styles.notice}>
          {schoolCourseworkCampusId && tronClassEnabled && (
            <><Link href="/tronclass?campus=pu">開啟玩課雲課務</Link> · </>
          )}
          <Link href="/classroom">前往 nuni 課程</Link>
        </p>
      ) : null}
      {isTeacherRole(role) && (
        <p className={styles.notice}>
          <Link href="/teacher">課務申訴審核 →</Link> 看學生送來的課程申訴。
        </p>
      )}
      {signedIn ? (
        <div className={styles.sourceStatuses} aria-label="課程來源狀態">
          {sources.map((source) => {
            const row = rows[source];
            return (
              <section
                key={source}
                className={styles.sourceStatus}
                aria-label={source === 'nuni' ? 'nuni 課程讀取狀態' : '校園課程讀取狀態'}
                aria-busy={row?.loading ?? true}
              >
                <div aria-live="polite">
                  {!row || row.loading ? (
                    <p>{source === 'nuni' ? 'nuni' : '校園'}課程還在讀取，其他內容可以先看。</p>
                  ) : row.error ? (
                    <>
                      <p>{row.error}</p>
                      <button type="button" onClick={() => retrySource(source)}>
                        重試{source === 'nuni' ? ' nuni ' : '校園'}課程
                      </button>
                    </>
                  ) : (
                    <p className={styles.loadedStatus}>
                      {source === 'nuni' ? 'nuni 課程已更新。' : '校園課程已更新。'}
                    </p>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : null}
      {data?.recentFeedback?.length ? (
        <section className={styles.section} aria-labelledby="feedback-title">
          <h2 id="feedback-title">最近公布的成績與回饋</h2>
          {data.recentFeedback.map((item) => (
            <Link key={item.href} href={item.href} className={styles.course}>
              <span>
                {item.courseName} · {item.title}
              </span>
              {item.score !== null ? <span>成績：{item.score}</span> : null}
              {item.feedback ? <span>老師評語：{item.feedback}</span> : null}
            </Link>
          ))}
        </section>
      ) : null}
      {signedIn ? (
        // 訪客沒有個人卡片可開；登入後才在首頁提供學生證捷徑。
        <div className={styles.personalTools}>
          <StudentCardEntry />
        </div>
      ) : null}
      <details className={styles.siteInformation}>
        <summary>關於 nuni</summary>
        <SiteFooter />
      </details>
    </AppFrame>
  );
}
