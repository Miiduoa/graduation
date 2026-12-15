'use client';

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useWebLanguage } from '@/lib/useWebLanguage';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { buildPersonalToday, personalTimetableTerms } from '@campus/shared';
import { nextTimetableDay, type NextTimetableDay } from '@campus/shared/src/nextTimetableDay';
import {
  formatTodoDueLine,
  formatUpcomingDueLine,
  isDueWithinHours,
  isTodoOverdue,
  isSameTaipeiDay,
  sortTodayClasses,
  sortTodayTodos,
  TODAY_COPY,
  type TodayClass,
} from '@campus/shared/src/pickNextAction';
import { taipeiParts } from '@campus/shared/src/taipeiTime';
import { TodayDeadlineReminder, type ReminderSession } from './TodayDeadlineReminder';
import { currentTimetableTermKey, isCurrentPriorityTerm } from '@campus/shared/src/todayPriority';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
import { usePersonalTodayRecords } from '@/lib/usePersonalTodayRecords';
import { mergeSchoolTimetableRecords, type SchoolTimetableRecords } from '@/lib/schoolTimetableRecords';
import type { TronClassScheduleWindow } from '@campus/shared/src/tronClassSchedule';
import { withScopedClassExceptions } from '@campus/shared/src/timetable/scopedClassExceptions';
import { buildCampusNavigationSearch, campusServiceHref } from '@/lib/campusNavigationLinks';
import { useCampusNavigationSearch } from '@/lib/campusNavigation';
import { loginHref } from '@/lib/navigation';
import { assignmentHref, todayClassesFromSchedule } from '@/lib/todayScreen';
import { Skeleton } from '@/components/ui/Skeleton';
import styles from './StudentToday.module.css';
import { TodayUnreadNotifications } from './TodayUnreadNotifications';
import { NextDayClasses, TodayClassRows } from './TodayClassRows';
import { TodayServiceShortcuts, TodayWelcome } from './TodayWelcome';
import { CampusPersonalizationSection } from './CampusPersonalizationSection';
import { TodayHero } from './TodayHero';
import { TodayAssistantContext } from './todayAssistantContext';
import {
  pickTodayFocus,
  todayEvents,
  todoViewKey,
  TODAY_SOURCE_LABELS,
  type TodayEvent,
  type TodayWorkItem,
} from './todayTimeline';
import { usePresence } from './usePresence';
import { useFirstAppearance } from './useFirstAppearance';
import {
  TodayClassCalendarConflict,
  type TodayClassCalendarConflictItem,
} from './TodayClassCalendarConflict';
import { nextClassCalendarOverlap } from '@campus/shared/src/classCalendarOverlap';
import { buttonClassName } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/StatusPill';
import {
  formatEventMeta,
  formatTodayTitleDate,
  todayPersonalEvents,
  type TodayPersonalEvent,
} from '@campus/shared/src/todayFormat';

export type TimetableStatus = 'loading' | 'ready' | 'error' | 'empty' | 'empty-school-schedule' | 'unsigned-scope';

type Props = {
  platformSession?: ReminderSession;
  courseworkScopeKey?: string;
  assistant?: ReactNode;
  workspaces?: ReactNode;
  /** Platform and school administrators come to Today mostly to open their work. */
  workspacesFirst?: boolean;
  agent?: ReactNode;
  schoolTimetable?: ReactNode;
  schoolTimetableWindow?: TronClassScheduleWindow;
  schoolCoursework?: ReactNode;
  personalization?: ReactNode;
  /** 進行中: today's personal calendar entries (and whether device reminders are on). */
  inProgress?: ReactNode;
  /** Only passed once the signed-in account's current campus data is fully confirmed. */
  conflict?: TodayClassCalendarConflictItem | null;
  scopeKey?: string;
  /** The actual personal timetable scope, which can differ from the signed-in school. */
  timetableSchoolId?: string | null;
  timetableTermKey?: string;
  /** Browsing context stays distinct from a timetable whose school is still resolving. */
  campusSearch?: string;
  now: Date | null;
  /** Kept for callers; the page's source-status row shows when data was updated. */
  updatedAt?: Date | null;
  unsigned: boolean;
  skeleton: boolean;
  refreshing?: boolean;
  /** All current-account coursework sources have previously returned a complete response. */
  courseDataResolved?: boolean;
  classes: TodayClass[];
  events?: TodayEvent[];
  nextDay?: NextTimetableDay | null;
  unplacedCount?: number;
  todos: TodayWorkItem[];
  timetableStatus: TimetableStatus;
  todosError: string;
  lmsUnconnected: boolean;
  /** Work that is leaving is no longer offered as a reminder. */
  leavingTodoIds?: readonly string[];
  onRetryTimetable: () => void;
  onRetryTodos: () => void;
  importHref: string;
  weekHref: string;
  timetableHref: string;
};

type BoundProps = {
  platformSession?: ReminderSession;
  courseworkScopeKey?: string;
  assistant?: ReactNode;
  workspaces?: ReactNode;
  /** Platform and school administrators come to Today mostly to open their work. */
  workspacesFirst?: boolean;
  agent?: ReactNode;
  schoolTimetable?: ReactNode;
  schoolCoursework?: ReactNode;
  schoolTimetableData?: SchoolTimetableRecords;
  onRetrySchoolTimetable?: () => void;
  now: Date | null;
  updatedAt?: Date | null;
  signedIn: boolean;
  unsigned: boolean;
  skeleton: boolean;
  refreshing?: boolean;
  courseDataResolved?: boolean;
  todos: TodayWorkItem[];
  todosError: string;
  lmsUnconnected: boolean;
  leavingTodoIds?: readonly string[];
  onRetryTodos: () => void;
  timetableRefreshKey?: number;
};

const forward = ['nav-forward'];

export function StudentToday(props: Props) {
  const t = useWebLanguage();
  const now = props.now ?? new Date();
  const focus = pickTodayFocus(props.classes, props.todos, now, { includeWork: !props.unsigned });
  const classes = sortTodayClasses(props.classes, now);
  const events = props.unsigned || props.skeleton || !props.now ? [] : (props.events ?? []);
  const todos = useMemo(() => sortTodayTodos(props.todos), [props.todos]);
  const showSource = new Set(props.todos.map((item) => item.source).filter(Boolean)).size > 1;
  // Course loading publishes an empty task list before assignments arrive. Only
  // offer setup after both sources have settled, without displacing known work.
  const showSignedInSetup =
    !props.unsigned &&
    !props.schoolTimetable &&
    (!props.refreshing || props.courseDataResolved === true) &&
    !props.todosError &&
    props.classes.length === 0 &&
    events.length === 0 &&
    props.todos.length === 0 &&
    (props.timetableStatus === 'empty' || props.timetableStatus === 'unsigned-scope');
  const showWelcome =
    !props.skeleton &&
    ((showSignedInSetup && !props.schoolTimetable) ||
      (props.unsigned &&
        (props.timetableStatus === 'empty' ||
          props.timetableStatus === 'unsigned-scope' ||
          (props.timetableStatus === 'ready' && focus.kind !== 'class' && !props.nextDay))));
  const showPlanner =
    !props.unsigned || !['empty', 'unsigned-scope'].includes(props.timetableStatus);
  const guestFirstUse = showWelcome && !showPlanner;
  const titleRef = useRef<HTMLHeadingElement>(null);
  const setupAction = useRef<HTMLElement>(null);
  const chosenCampus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (
      !chosenCampus.current ||
      chosenCampus.current !== props.timetableSchoolId ||
      props.timetableStatus === 'loading' ||
      props.skeleton
    ) {
      return;
    }
    chosenCampus.current = null;
    if (showWelcome && document.activeElement === titleRef.current) setupAction.current?.focus();
  }, [props.timetableSchoolId, props.timetableStatus, props.skeleton, showWelcome]);
  const returnSearch =
    props.campusSearch ??
    buildCampusNavigationSearch(new URL(props.timetableHref, 'https://campus.local').searchParams);
  const canPlanWeek =
    !!props.platformSession &&
    !props.unsigned &&
    !props.skeleton &&
    props.todos.some((item) => item.source === 'nuni');
  // The verified workspace includes school and nuni coursework for this account.
  const showAllTasks = Boolean(props.platformSession) && !props.unsigned;

  const heroFocus = focus.kind === 'none' ? null : focus;
  const signedInWithoutFocus =
    !heroFocus && !props.unsigned && !props.unplacedCount && !events.length && !props.schoolTimetable;
  // Until every source has answered once, the card holds its place with a
  // plain "still checking" line instead of a summary that could be wrong.
  const confirming =
    signedInWithoutFocus && props.refreshing === true && props.courseDataResolved !== true;
  const showStatus = signedInWithoutFocus && !confirming;
  const hero =
    !showSignedInSetup && (heroFocus || showStatus || confirming) ? (
      <TodayHero
        key={'hero:' + (props.scopeKey ?? '')}
        focus={heroFocus}
        now={now}
        timetableHref={props.timetableHref}
        timetableSchoolId={props.timetableStatus === 'ready' ? props.timetableSchoolId : null}
        showSource={showSource}
      >
        {confirming ? (
          <p>正在確認下一件事…</p>
        ) : (
          <TodayStatus
            finished={focus.kind === 'none' && focus.finished}
            todosError={props.todosError}
            timetableStatus={props.timetableStatus}
            lmsUnconnected={props.lmsUnconnected}
            weekHref={props.weekHref}
            classroomHref={campusServiceHref('/classroom', returnSearch)}
          />
        )}
      </TodayHero>
    ) : null;

  const nextDay = props.timetableStatus === 'ready' && props.nextDay && (
    <NextDayClasses
      day={props.nextDay}
      timetableHref={props.timetableHref}
      timetableSchoolId={props.timetableSchoolId}
    />
  );
  const schedule = (
    <div className={styles.schedule} key={'classes:' + (props.scopeKey ?? '')}>
      {!events.length && nextDay}
      <TodayClassList
        campusSearch={returnSearch}
        schoolTimetable={props.schoolTimetable}
        schoolTimetableWindow={props.schoolTimetableWindow}
        unplacedCount={props.unplacedCount ?? 0}
        classes={classes}
        events={events}
        hiddenId={hero && heroFocus?.kind === 'class' ? heroFocus.item.id : undefined}
        timetableSchoolId={props.timetableStatus === 'ready' ? props.timetableSchoolId : null}
        status={props.timetableStatus}
        now={now}
        onRetry={props.onRetryTimetable}
        importHref={props.importHref}
        timetableHref={props.timetableHref}
      />
      {events.length > 0 && nextDay}
    </div>
  );
  const work = (
    <TodoList
      key={JSON.stringify(['todos', props.scopeKey, props.courseworkScopeKey])}
      todos={todos}
      hiddenKey={hero && heroFocus?.kind === 'todo' ? heroFocus.key : undefined}
      error={props.todosError}
      refreshing={props.refreshing}
      lmsUnconnected={props.lmsUnconnected}
      now={now}
      onRetry={props.onRetryTodos}
      campusSearch={returnSearch}
      showAllTasks={showAllTasks}
      showSource={showSource}
    />
  );

  const hour = props.now ? (taipeiParts(props.now)?.hour24 ?? null) : null;
  const nowMs = props.now ? props.now.getTime() : null;
  const hasClassAhead = nowMs !== null && props.classes.some((item) => item.endAt > nowMs);
  const hasWork = !props.unsigned && props.todos.length > 0;
  const signals = useMemo(() => ({ hour, hasClassAhead, hasWork }), [hour, hasClassAhead, hasWork]);
  const reminderReady =
    !!props.now &&
    isCurrentPriorityTerm(props.timetableTermKey, props.now) &&
    !props.refreshing &&
    !props.unsigned &&
    props.timetableStatus === 'ready' &&
    !props.todosError &&
    !props.lmsUnconnected;
  const showWorkList = !props.unsigned && !(showSignedInSetup && props.lmsUnconnected);
  // The desktop side column needs actual content beside it. After a guest's
  // last class there is no next action or work list, so the timetable leads.
  const splitBoard =
    (!!hero || showWorkList) && (!showSignedInSetup || !!props.inProgress);

  return (
    <div className={styles.screen} data-testid="student-today">
      <header className={styles.header}>
        <div className={styles.titleRow}>
          <h1
            className={styles.title}
            ref={titleRef}
            tabIndex={-1}
            onBlur={() => {
              chosenCampus.current = null;
            }}
          >
            {t('今天', 'Today')}
          </h1>
          {!props.unsigned ? (
            // The nuni task workspace plans nuni coursework; otherwise 問 nuni plans the week.
            <Link
              className={buttonClassName({ variant: 'secondary', size: 'md' }) + ' ' + styles.planWeek}
              href={
                canPlanWeek
                  ? campusServiceHref('/classroom?workspace=tasks', returnSearch)
                  : campusServiceHref('/ai-assistant?q=' + encodeURIComponent('安排這週'), returnSearch)
              }
            >
              安排這週
            </Link>
          ) : null}
        </div>
        <p className={styles.date}>{props.now ? formatTodayTitleDate(props.now) : ''}</p>
      </header>
      {/* A verified class / personal-event overlap is a risk the student must see before planning. */}
      {props.conflict && !props.unsigned && !props.skeleton && props.timetableStatus === 'ready' ? (
        <TodayClassCalendarConflict key={props.scopeKey} conflict={props.conflict} now={now} />
      ) : null}
      {/* The header's 問 nuni opens this collapsed entry; it adds no visible block of its own. */}
      <div className={styles.taskEntry} data-testid="today-workspace-entry">
        <TodayAssistantContext.Provider value={signals}>
          {props.assistant}
        </TodayAssistantContext.Provider>
      </div>
      {props.workspaces && props.workspacesFirst ? (
        <div className={styles.workspaces}>{props.workspaces}</div>
      ) : null}
      {showWelcome && (
        <div data-testid={showSignedInSetup ? 'next-action' : undefined}>
          <TodayWelcome
            primaryActionRef={setupAction}
            onSchoolChoose={(schoolId) => {
              if (!schoolId) return;
              chosenCampus.current = schoolId;
              // The picker can unmount while reading the selected campus's records.
              titleRef.current?.focus({ preventScroll: true });
            }}
            importHref={props.importHref}
            timetableHref={props.timetableHref}
            hasTimetable={props.timetableStatus === 'ready'}
            needsSchool={props.timetableStatus === 'unsigned-scope'}
            unsigned={props.unsigned}
            needsCourse={props.lmsUnconnected}
            campusSearch={returnSearch}
          />
        </div>
      )}
      {/* Setup keeps public services next to its actions, in reading and Tab order. */}
      {showWelcome && !guestFirstUse ? (
        <TodayServiceShortcuts campusSearch={returnSearch} standalone />
      ) : null}
      {props.agent && (
        <div className={styles.assistance} data-testid="today-assistance">
          {props.agent}
        </div>
      )}
      {props.skeleton ? (
        <TodaySkeleton columns={splitBoard} showWork={showWorkList} />
      ) : showPlanner ? (
        <div
          className={styles.board + (splitBoard ? ' ' + styles.boardColumns : '')}
          data-testid="today-unified-flow"
        >
          {hero || reminderReady ? (
            <div className={styles.slotHero}>
              {hero}
              {/* A deadline that falls during a class qualifies the card above it. */}
              {reminderReady && props.now ? (
                <TodayDeadlineReminder
                  classes={props.classes}
                  todos={props.todos}
                  now={props.now}
                  scopeKey={props.scopeKey}
                  schoolId={props.timetableSchoolId}
                  search={returnSearch}
                  leavingTodoIds={props.leavingTodoIds}
                  platformSession={props.platformSession}
                />
              ) : null}
            </div>
          ) : null}
          {showSignedInSetup ? null : <div className={styles.slotTime}>{schedule}</div>}
          {showWorkList ? <div className={styles.slotWork}>{work}</div> : null}
          {props.inProgress ? <div className={styles.slotProgress}>{props.inProgress}</div> : null}
        </div>
      ) : null}
      {/* School coursework keeps one position while the planner loads, so it never remounts. */}
      {props.schoolCoursework}
      {/* Signed-in unread notifications for this account and campus; the bell opens the full inbox. */}
      {!props.skeleton && showPlanner && !props.unsigned ? (
        <TodayUnreadNotifications unsigned={false} />
      ) : null}
      {!props.skeleton && props.unsigned && !showWelcome ? (
        <p className={styles.guestAccess}>
          <Link href={loginHref(campusServiceHref('/', returnSearch))}>登入查看作業與通知</Link>
        </p>
      ) : null}
      {props.workspaces && !props.workspacesFirst ? (
        <div className={styles.workspaces}>{props.workspaces}</div>
      ) : null}
      {!props.skeleton && !showWelcome ? (
        <TodayServiceShortcuts campusSearch={returnSearch} standalone />
      ) : null}
      {/* Optional home preferences (首頁安排) for a chosen campus come after the day. */}
      {props.personalization}
    </div>
  );
}

function SkeletonRows({ count, time = true }: { count: number; time?: boolean }) {
  return (
    <div className={styles.skeletonList}>
      {Array.from({ length: count }, (_, row) => (
        <div key={row} className={styles.skeletonRow}>
          {time ? <Skeleton width="3.5rem" height="18px" /> : null}
          <span className={styles.skeletonRowBody}>
            <Skeleton width="68%" height="16px" />
            <Skeleton width="38%" height="12px" />
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * Mirrors the loaded layout: the 「下一件事」 card, then the class and work
 * lists, side by side where the page has room for both.
 */
function TodaySkeleton({ columns, showWork }: { columns: boolean; showWork: boolean }) {
  return (
    <div
      className={styles.board + (columns ? ' ' + styles.boardColumns : '')}
      aria-busy="true"
      data-testid="today-skeleton"
    >
      <div className={styles.slotHero}>
        {/* Keep the card in the same column while course data arrives. */}
        <div className={styles.hero + ' ' + styles.skeletonHero}>
          <Skeleton width="5.5rem" height="22px" />
          <Skeleton width="7rem" height="34px" />
          <Skeleton width="min(16rem, 70%)" height="24px" />
          <Skeleton width="9rem" height="18px" />
        </div>
      </div>
      <div className={styles.slotTime}>
        <div className={styles.section}>
          <span className={styles.skeletonHeading}>
            <Skeleton width="5rem" height="20px" />
          </span>
          <SkeletonRows count={2} />
        </div>
      </div>
      {showWork ? (
        <div className={styles.slotWork}>
          <div className={styles.section}>
            <span className={styles.skeletonHeading}>
              <Skeleton width="5rem" height="20px" />
            </span>
            <SkeletonRows count={2} time={false} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TodayStatus({
  finished,
  todosError,
  timetableStatus,
  lmsUnconnected,
  weekHref,
  classroomHref,
}: {
  finished: boolean;
  todosError: string;
  timetableStatus: TimetableStatus;
  lmsUnconnected: boolean;
  weekHref: string;
  classroomHref: string;
}) {
  if (todosError || timetableStatus === 'error') {
    return <p>部分資料還沒讀到，暫時無法確認下一件事。</p>;
  }
  if (finished) return <p>{TODAY_COPY.allClassesDone}</p>;
  if (timetableStatus === 'loading') {
    return <p role="status">正在確認今天的課表…</p>;
  }
  if (timetableStatus === 'unsigned-scope') {
    return <p>先選擇要安排的校園。</p>;
  }
  if (timetableStatus === 'empty') {
    return <p>先加入你的課表，就能查看每天的安排。</p>;
  }
  if (timetableStatus === 'empty-school-schedule') return <p>查詢期間沒有排課。</p>;
  if (lmsUnconnected) {
    return (
      <>
        <p>今天沒有排課。</p>
        <Link href={classroomHref}>查看我的課程</Link>
      </>
    );
  }
  return (
    <>
      <p>目前已讀取的課表與課程中，沒有今天的排課或待交作業。</p>
      <Link href={weekHref}>{TODAY_COPY.viewWeek}</Link>
    </>
  );
}

function TodayClassList({
  campusSearch,
  schoolTimetable,
  schoolTimetableWindow,
  unplacedCount,
  classes,
  events,
  hiddenId,
  status,
  now,
  onRetry,
  importHref,
  timetableHref,
  timetableSchoolId,
}: {
  campusSearch: string;
  schoolTimetable?: ReactNode;
  schoolTimetableWindow?: TronClassScheduleWindow;
  unplacedCount: number;
  classes: TodayClass[];
  events: TodayEvent[];
  /** Shown in the 「下一件事」 card instead, so it appears once. */
  hiddenId?: string;
  status: TimetableStatus;
  now: Date;
  onRetry: () => void;
  importHref: string;
  timetableHref: string;
  timetableSchoolId?: string | null;
}) {
  // The directory remains available when there is no placed lesson for today.
  const schoolOnly = !!schoolTimetable && (status !== 'ready' || classes.length === 0);
  const hasRows =
    events.length > 0 || (status === 'ready' && classes.some((item) => item.id !== hiddenId));
  return (
    <section
      className={styles.section}
      aria-labelledby="today-class-title"
      aria-busy={status === 'loading' || undefined}
      data-testid="today-classes"
    >
      <div className={styles.sectionHeading}>
        <h2 id="today-class-title" className={styles.sectionTitle}>
          {schoolOnly && !events.length ? '課表' : '今天的時間'}
        </h2>
        <Link
          className={styles.sectionLink}
          href={campusServiceHref('/calendar', campusSearch)}
          aria-label="今天的時間，行事曆"
        >
          行事曆
        </Link>
      </div>
      {schoolTimetableWindow && (
        <p aria-label="校方課表查詢期間">
          <time dateTime={schoolTimetableWindow.startDate}>{schoolTimetableWindow.startDate}</time>
          {' ～ '}
          <time dateTime={schoolTimetableWindow.endDate}>{schoolTimetableWindow.endDate}</time>
        </p>
      )}
      {hasRows && (
        <TodayClassRows
          classes={status === 'ready' ? classes : []}
          events={events}
          hiddenId={hiddenId}
          now={now}
          timetableHref={timetableHref}
          timetableSchoolId={timetableSchoolId}
        />
      )}
      {schoolOnly ? schoolTimetable : status === 'loading' ? (
        <SkeletonRows count={2} />
      ) : status === 'error' ? (
        <div className={styles.stateRow}>
          <p className={styles.empty} role="alert">
            {TODAY_COPY.timetableUnavailable}
          </p>
          <button type="button" className={styles.retry} onClick={onRetry}>
            {TODAY_COPY.retry}
          </button>
        </div>
      ) : status === 'unsigned-scope' ? (
        <div className={styles.stateRow}>
          <p className={styles.empty}>先選擇校園，就能查看或建立這所學校的課表。</p>
          <Link className={styles.import} href={timetableHref}>
            選校園、整理課表
          </Link>
        </div>
      ) : status === 'empty' ? (
        <div className={styles.stateRow}>
          <p className={styles.empty}>{TODAY_COPY.noTimetable}</p>
          <Link className={styles.import} href={importHref}>
            {TODAY_COPY.importTimetable}
          </Link>
        </div>
      ) : status === 'empty-school-schedule' ? (
        <p className={styles.empty}>查詢期間沒有排課。</p>
      ) : hasRows ? null : classes.length === 0 ? (
        unplacedCount === 0 && <p className={styles.empty}>今天沒有排課。</p>
      ) : (
        <p className={styles.empty}>今天沒有其他課。</p>
      )}
      {schoolOnly && status === 'error' && (
        <div className={styles.stateRow}>
          <p role="alert">個人課表暫時無法讀取。</p>
          <button type="button" className={styles.retry} onClick={onRetry}>重新讀取個人課表</button>
        </div>
      )}
      {status === 'ready' && unplacedCount > 0 && (
        <div className={styles.stateRow}>
          <p className={styles.empty}>有 {unplacedCount} 門課的上課時間待確認，可在完整課表核對。</p>
          <Link className={styles.import} href={timetableHref}>
            {TODAY_COPY.viewFullTimetable}
          </Link>
        </div>
      )}
      {schoolTimetable && !schoolOnly && (
        <details>
          <summary>本學期課程</summary>
          {schoolTimetable}
        </details>
      )}
    </section>
  );
}

function TodoList({
  todos,
  hiddenKey,
  error,
  refreshing,
  lmsUnconnected,
  now,
  onRetry,
  campusSearch,
  showAllTasks,
  showSource,
}: {
  todos: TodayWorkItem[];
  /** Shown in the 「下一件事」 card instead, so it appears once. */
  hiddenKey?: string;
  error: string;
  refreshing?: boolean;
  lmsUnconnected: boolean;
  now: Date;
  onRetry: () => void;
  campusSearch: string;
  showAllTasks: boolean;
  showSource: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  // The list holds everything except the 「下一件事」 item. A row that moves up
  // into that card leaves the list at once; only work that is gone from Today
  // (finished or withdrawn) plays the exit animation.
  const listItems = useMemo(
    () => (hiddenKey ? todos.filter((item) => todoViewKey(item) !== hiddenKey) : todos),
    [todos, hiddenKey],
  );
  const current = useMemo(() => new Set(todos.map(todoViewKey)), [todos]);
  const { entries, onExited } = usePresence(listItems, todoViewKey, (key) => !current.has(key));
  // Leaving rows keep their place for the exit animation but never count as work.
  const limit = 3;
  const visible: typeof entries = [];
  let shown = 0;
  for (const entry of entries) {
    if (!expanded && shown >= limit) break;
    if (!entry.exiting) shown += 1;
    visible.push(entry);
  }
  // A row that left from below the fold was never on screen; drop it instead
  // of letting it play its exit later when the list is expanded.
  const offscreenGhosts = entries
    .filter((entry) => entry.exiting && !visible.includes(entry))
    .map((entry) => entry.key);
  const offscreenGhostKey = JSON.stringify(offscreenGhosts);
  useEffect(() => {
    for (const key of JSON.parse(offscreenGhostKey) as string[]) onExited(key);
  }, [offscreenGhostKey, onExited]);
  const remaining = listItems.length;
  const extra = Math.max(0, remaining - limit);
  return (
    <section className={styles.section} aria-labelledby="today-todo-title" data-testid="today-work">
      <div className={styles.sectionHeading}>
        <h2 id="today-todo-title" className={styles.sectionTitle}>
          待處理
        </h2>
        {/* School and nuni work share the task workspace; keep the selected campus. */}
        <Link
          className={styles.sectionLink}
          href={campusServiceHref(
            showAllTasks ? '/classroom?workspace=tasks&task=all' : '/classroom',
            campusSearch,
          )}
          aria-label="待處理，全部"
        >
          全部
        </Link>
      </div>
      {error ? (
        <div className={styles.stateRow}>
          <p className={styles.empty} role="alert">
            {error}
          </p>
          <button type="button" className={styles.retry} onClick={onRetry}>
            {TODAY_COPY.retry}
          </button>
        </div>
      ) : null}
      {!error && refreshing && todos.length === 0 ? (
        <p className={styles.empty} role="status">
          正在確認作業與期限…
        </p>
      ) : !error && lmsUnconnected && todos.length === 0 ? (
        <p className={styles.empty}>
          尚未取得課程資料。
        </p>
      ) : !error && !lmsUnconnected && todos.length === 0 ? (
        <p className={styles.empty}>
          目前已讀取的課程中，沒有今日或即將到期的作業。
        </p>
      ) : null}
      {/* Only a complete read can say nothing else is due. */}
      {!error && todos.length > 0 && remaining === 0 ? (
        <p className={styles.empty}>沒有其他待辦。</p>
      ) : null}
      {visible.length > 0 && (
        <>
          <div className={styles.workColumns} aria-hidden="true">
            <span>{listItems.some((item) => item.kind === 'quiz') ? '待辦' : '作業'}</span>
            <span>課程</span>
            <span>截止</span>
            <span>狀態</span>
          </div>
          <ul id="today-work-items" className={styles.list} data-testid="today-work-list">
            {visible.map((entry, index) => (
              <WorkRow
                key={entry.key}
                item={entry.value}
                now={now}
                index={index}
                exiting={entry.exiting}
                showSource={showSource}
                onExited={() => onExited(entry.key)}
              />
            ))}
            {extra > 0 ? (
              <li>
                <button
                  type="button"
                  className={styles.more}
                  aria-expanded={expanded}
                  aria-controls="today-work-items"
                  onClick={() => setExpanded((value) => !value)}
                >
                  {expanded ? '收起待辦' : TODAY_COPY.moreTodos(extra)}
                </button>
              </li>
            ) : null}
          </ul>
        </>
      )}
    </section>
  );
}

function WorkRow({
  item,
  now,
  index,
  exiting,
  showSource,
  onExited,
}: {
  item: TodayWorkItem;
  now: Date;
  index: number;
  exiting: boolean;
  showSource: boolean;
  onExited: () => void;
}) {
  const firstAppearance = useFirstAppearance('todo:' + todoViewKey(item));
  const overdue = isTodoOverdue(item, now);
  const soon = isDueWithinHours(item, now, 6);
  const dueLine =
    !overdue && item.dueAt !== null && !isSameTaipeiDay(item.dueAt, now.getTime())
      ? formatUpcomingDueLine(item)
      : formatTodoDueLine(item, now);
  const row = (
    <Link
      href={assignmentHref(item)}
      className={`${styles.row} ${overdue ? styles.overdue : soon ? styles.dueSoon : ''}`}
      transitionTypes={forward}
    >
      <span className={styles.rowBody}>
        <span className={styles.rowTitle}>{item.title}</span>
        <span className={styles.rowMeta}>
          {item.courseName}
          {showSource && item.source ? (
            <span className={styles.sourceLabel}>{TODAY_SOURCE_LABELS[item.source]}</span>
          ) : null}
        </span>
        <span className={styles.rowDeadline}>{dueLine}</span>
        <span className={styles.workStatus}>
          {overdue
            ? item.acceptsLate
              ? '可補交'
              : '已逾期'
            : item.kind === 'quiz'
              ? '待作答'
              : '待繳交'}
        </span>
      </span>
      <span className={styles.rowChevron} aria-hidden="true" />
    </Link>
  );
  if (exiting) {
    // Removal is driven by this row's own animationend; reduced motion and
    // browsers without animations never create a leaving row.
    return (
      <li
        className={styles.workItem + ' ' + styles.exiting}
        aria-hidden="true"
        inert
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) onExited();
        }}
      >
        <div className={styles.exitingInner}>{row}</div>
      </li>
    );
  }
  return (
    <li
      className={styles.workItem + (firstAppearance ? ' ' + styles.enter : '')}
      style={firstAppearance ? ({ '--i': index } as CSSProperties) : undefined}
    >
      {row}
    </li>
  );
}

export function StudentTodayPage(props: BoundProps) {
  const scope = usePersonalImportScope();
  const records = usePersonalTodayRecords();
  const campusSearch = useCampusNavigationSearch(useSearchParams());
  const now = props.now ?? new Date();
  const schoolId = records.schoolId || scope.scope.schoolId || 'personal';
  const campusId = schoolId === 'personal' ? 'all' : schoolId;
  const importHref = `/import?kind=timetable&campus=${encodeURIComponent(campusId)}`;
  const timetableHref = `/timetable?campus=${encodeURIComponent(campusId)}`;
  const schoolTimetable: SchoolTimetableRecords = !props.unsigned && !props.skeleton && props.platformSession &&
      scope.scope.owner === `platform:${props.platformSession.accountId}`
      ? props.schoolTimetableData ?? { records: [], loading: false, error: '', connected: false, emptySchedule: false }
      : { records: [], loading: false, error: '', connected: false, emptySchedule: false };
  const liveRecords = withScopedClassExceptions(
    schoolTimetable.records,
    records.classExceptions ?? [],
    schoolId,
  );
  const sourceRecords = mergeSchoolTimetableRecords(
    [...records.imported.records, ...(records.manual ?? [])], liveRecords,
  ).filter(
    (row) => row.kind === 'timetable' && row.schoolId === schoolId,
  );
  const displayedTerm = currentTimetableTermKey(sourceRecords, schoolId, now) ??
    personalTimetableTerms(sourceRecords, schoolId)[0]?.key;
  const [displayYear, displaySemester] = displayedTerm?.split('|') ?? [];
  // The manual source already has its stored exceptions attached. Only its
  // display term is projected alongside the live school timetable; persistence
  // and original exception keys keep the user's untagged values.
  const timetableRecords = liveRecords.length && displayYear && displaySemester
    ? sourceRecords.map(row => row.id.startsWith('manual:') &&
      row.academicYear === '未填' && row.semester === '未填'
      ? { ...row, academicYear: displayYear, semester: displaySemester } : row)
    : sourceRecords;
  // 已確認的校方課次不必等個人課表儲存讀完；否則「下一件事」會先出現、找教室卻還沒有。
  const timetableStatus: TimetableStatus = scope.loading
    ? 'loading'
    : scope.scope.schoolId === 'personal'
      ? 'unsigned-scope'
      : schoolTimetable.loading || (!records.loaded && liveRecords.length === 0)
        ? 'loading'
        : records.error || schoolTimetable.error
          ? 'error'
          : timetableRecords.length === 0
            ? schoolTimetable.emptySchedule ? 'empty-school-schedule' : 'empty'
            : 'ready';
  const schedule = buildPersonalToday(timetableRecords, {
    schoolId,
    now,
    termKey: displayedTerm,
  });
  // Calendar entries are read only once the signed-in account and campus are confirmed.
  const calendarReady =
    props.signedIn &&
    !props.unsigned &&
    !props.skeleton &&
    !!props.now &&
    scope.canPrepareSchoolDraft &&
    scope.scope.owner !== 'guest' &&
    scope.scope.schoolId !== 'personal' &&
    schoolId === scope.scope.schoolId &&
    records.imported.ready &&
    !records.imported.error;
  // 今天的時間 mixes today's calendar entries with classes; 進行中 lists personal entries.
  const events = calendarReady ? todayEvents(records.imported.records, schoolId, now) : [];
  const personalEvents = calendarReady
    ? todayPersonalEvents(records.imported.records, schoolId, now)
    : [];
  // The next verified overlap between a class and a saved personal event (today or the next class day).
  let conflict: TodayClassCalendarConflictItem | null = null;
  if (calendarReady && timetableStatus === 'ready') {
    const overlap = nextClassCalendarOverlap(
      timetableRecords,
      records.imported.records,
      schoolId,
      now,
    );
    if (overlap) {
      const query = new URLSearchParams({ campus: schoolId, eventId: overlap.eventId });
      conflict = { ...overlap, href: `/calendar?${query}` };
    }
  }
  const nextDay =
    props.now && !props.skeleton && timetableStatus === 'ready' && records.imported.ready
      ? nextTimetableDay(timetableRecords, { schoolId, now }, schedule)
      : null;
  const unplacedCount = timetableStatus === 'ready' ? schedule.unplacedCount : 0;
  let detailHref = timetableHref;
  if (nextDay || unplacedCount) {
    const importedTerm = [...records.imported.records, ...liveRecords].some(
      (row) =>
        row.kind === 'timetable' &&
        row.schoolId === schoolId &&
        `${row.academicYear}|${row.semester}` === schedule.termKey,
    );
    detailHref += '&term=' + encodeURIComponent(importedTerm ? schedule.termKey : 'manual');
  }
  const classes = todayClassesFromSchedule(schedule.today, now);
  const timetableScopeKey = schoolTimetable.revision && props.platformSession
    ? JSON.stringify([scope.scope.owner, schoolId, null, schoolTimetable.revision])
    : records.scopeKey;
  return (
    <StudentToday
      platformSession={props.platformSession}
      courseworkScopeKey={props.courseworkScopeKey}
      assistant={props.assistant}
      workspaces={props.workspaces}
      workspacesFirst={props.workspacesFirst}
      agent={props.agent}
      schoolTimetable={props.schoolTimetable}
      schoolTimetableWindow={schoolTimetable.window}
      schoolCoursework={props.schoolCoursework}
      personalization={
        // Home preferences belong to a chosen campus; before that they are noise.
        !scope.loading && props.now && scope.scope.schoolId !== 'personal' ? (
          <CampusPersonalizationSection
            key={scope.scopeKey}
            scope={scope.scope}
            now={props.now}
            events={records.imported.records}
            eventsReady={records.imported.ready}
            eventsError={records.imported.error}
            schoolName={scope.schoolName}
          />
        ) : null
      }
      inProgress={
        personalEvents.length ? (
          <TodayInProgress
            key={records.scopeKey}
            events={personalEvents}
            campusSearch={campusSearch}
            schoolId={schoolId}
          />
        ) : null
      }
      conflict={conflict}
      scopeKey={timetableScopeKey}
      timetableSchoolId={schoolId}
      timetableTermKey={schedule.termKey}
      campusSearch={campusSearch}
      now={props.now}
      unsigned={props.unsigned}
      skeleton={props.skeleton}
      refreshing={props.refreshing}
      courseDataResolved={props.courseDataResolved}
      classes={classes}
      events={events}
      nextDay={nextDay}
      unplacedCount={unplacedCount}
      todos={props.todos}
      timetableStatus={timetableStatus}
      todosError={props.todosError}
      lmsUnconnected={props.lmsUnconnected}
      leavingTodoIds={props.leavingTodoIds}
      onRetryTimetable={() => { records.retry(); props.onRetrySchoolTimetable?.(); }}
      onRetryTodos={props.onRetryTodos}
      importHref={importHref}
      weekHref={detailHref}
      timetableHref={detailHref}
    />
  );
}

type ReminderPermission = 'granted' | 'off' | 'unknown';

const subscribeToNothing = () => () => {};

function readReminderPermission(): ReminderPermission {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return 'off';
  return Notification.permission === 'granted' ? 'granted' : 'off';
}

/** 進行中: personal calendar entries still ahead today, and whether reminders can reach the user. */
function TodayInProgress({
  events,
  campusSearch,
  schoolId,
}: {
  events: TodayPersonalEvent[];
  campusSearch: string;
  schoolId: string;
}) {
  const permission = useSyncExternalStore<ReminderPermission>(
    subscribeToNothing,
    readReminderPermission,
    () => 'unknown',
  );
  const reminderOff = permission === 'off';
  return (
    <section
      className={styles.card}
      aria-labelledby="today-progress-title"
      data-testid="today-in-progress"
    >
      <div className={styles.sectionHeading}>
        <h2 id="today-progress-title" className={styles.sectionTitle}>
          進行中
        </h2>
      </div>
      <ul className={styles.progressList}>
        {events.map((event) => {
          const query = new URLSearchParams({ campus: schoolId, eventId: event.id });
          return (
            <li key={event.id}>
              <Link
                className={styles.progressRow}
                href={campusServiceHref(`/calendar?${query}`, campusSearch)}
              >
                <span className={styles.progressTitle}>{event.title}已加入</span>
                <span className={styles.rowMeta}>{formatEventMeta(event)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      {reminderOff ? (
        <>
          <p className={styles.warningLine}>
            <StatusPill label="裝置提醒尚未開啟" tone="warning" />
          </p>
          <Link
            className={buttonClassName({ variant: 'secondary', size: 'action', fullWidth: true })}
            href={campusServiceHref('/settings?section=notifications', campusSearch)}
          >
            完成提醒設定
          </Link>
        </>
      ) : null}
    </section>
  );
}
