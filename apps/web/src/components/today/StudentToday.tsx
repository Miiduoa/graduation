'use client';

import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { PERSONAL_IMPORT_MAX_ID_LENGTH } from '@campus/shared/src/imports/types';
import { buildPersonalToday } from '@campus/shared';
import { nextTimetableDay, type NextTimetableDay } from '@campus/shared/src/nextTimetableDay';
import {
  currentTermClassCalendarMeetings,
  findClassCalendarOverlaps,
} from '@campus/shared/src/classCalendarOverlap';
import {
  formatTodayHeaderDate,
  formatTodoDueLine,
  formatUpcomingDueLine,
  formatUpdatedAt,
  isDueWithinHours,
  isTodoOverdue,
  isSameTaipeiDay,
  pickNextAction,
  sortTodayClasses,
  sortTodayTodos,
  TODAY_COPY,
  type TodayClass,
  type TodayTodo,
} from '@campus/shared/src/pickNextAction';
import { TodayDeadlineReminder, type ReminderSession } from './TodayDeadlineReminder';
import { currentTimetableTermKey, isCurrentPriorityTerm } from '@campus/shared/src/todayPriority';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
import { usePersonalTodayRecords } from '@/lib/usePersonalTodayRecords';
import { TODAY_FLOW_CLASS_TITLE, TODAY_FLOW_WORK_TITLE } from '@/lib/todayCourseWork';
import { buildCampusNavigationSearch, campusServiceHref } from '@/lib/campusNavigationLinks';
import { useCampusNavigationSearch } from '@/lib/campusNavigation';
import { loginHref } from '@/lib/navigation';
import { assignmentHref, assignmentSubmitHref, todayClassesFromSchedule } from '@/lib/todayScreen';
import styles from './StudentToday.module.css';
import { TodayUnreadNotifications } from './TodayUnreadNotifications';
import { TodayBrief } from './TodayBrief';
import { NextDayClasses, TodayClassRows } from './TodayClassRows';
import { TodayServiceShortcuts, TodayWelcome } from './TodayWelcome';
import {
  TodayClassCalendarConflict,
  type TodayClassCalendarConflictItem,
} from './TodayClassCalendarConflict';
import { CampusPersonalizationSection } from './CampusPersonalizationSection';

export type TimetableStatus = 'loading' | 'ready' | 'error' | 'empty' | 'unsigned-scope';

type Props = {
  platformSession?: ReminderSession;
  assistant?: ReactNode;
  workspaces?: ReactNode;
  agent?: ReactNode;
  schoolCoursework?: ReactNode;
  personalization?: ReactNode;
  /** Only passed once the signed-in account's current campus data is fully confirmed. */
  conflict?: TodayClassCalendarConflictItem | null;
  scopeKey?: string;
  /** The actual personal timetable scope, which can differ from the signed-in school. */
  timetableSchoolId?: string | null;
  timetableTermKey?: string;
  /** Browsing context stays distinct from a timetable whose school is still resolving. */
  campusSearch?: string;
  now: Date | null;
  updatedAt: Date | null;
  unsigned: boolean;
  skeleton: boolean;
  refreshing?: boolean;
  /** All current-account coursework sources have previously returned a complete response. */
  courseDataResolved?: boolean;
  classes: TodayClass[];
  nextDay?: NextTimetableDay | null;
  unplacedCount?: number;
  todos: TodayTodo[];
  timetableStatus: TimetableStatus;
  todosError: string;
  lmsUnconnected: boolean;
  leavingTodoIds?: readonly string[];
  onRetryTimetable: () => void;
  onRetryTodos: () => void;
  importHref: string;
  weekHref: string;
  timetableHref: string;
};

type BoundProps = {
  platformSession?: ReminderSession;
  assistant?: ReactNode;
  workspaces?: ReactNode;
  agent?: ReactNode;
  schoolCoursework?: ReactNode;
  now: Date | null;
  updatedAt: Date | null;
  signedIn: boolean;
  unsigned: boolean;
  skeleton: boolean;
  refreshing?: boolean;
  courseDataResolved?: boolean;
  todos: TodayTodo[];
  todosError: string;
  lmsUnconnected: boolean;
  leavingTodoIds?: readonly string[];
  onRetryTodos: () => void;
  timetableRefreshKey?: number;
};

// A course can contain an assignment and a quiz with the same upstream ID.
// Use their original destination for view identity; keep the legacy ID for
// submission/reminder contracts that still validate it.
function todoViewKey(todo: TodayTodo): string {
  return JSON.stringify([todo.schoolId ?? null, todo.id, todo.href ?? null]);
}

export function StudentToday(props: Props) {
  const now = props.now ?? new Date();
  const action = pickNextAction(props.classes, props.todos, now);
  const classes = sortTodayClasses(props.classes, now);
  const todos = sortTodayTodos(props.todos);
  const primaryTodo = !props.unsigned && 'todo' in action ? action.todo : null;
  const primaryTodoKey = primaryTodo ? todoViewKey(primaryTodo) : undefined;
  const orderedTodos = primaryTodo
    ? [primaryTodo, ...todos.filter((item) => todoViewKey(item) !== primaryTodoKey)]
    : todos;
  // Course loading publishes an empty task list before assignments arrive. Only
  // offer setup after both sources have settled, without displacing known work.
  const showSignedInSetup =
    !props.schoolCoursework &&
    !props.unsigned &&
    (!props.refreshing || props.courseDataResolved === true) &&
    !props.todosError &&
    props.classes.length === 0 &&
    props.todos.length === 0 &&
    (props.timetableStatus === 'empty' || props.timetableStatus === 'unsigned-scope');
  const showWelcome =
    !props.skeleton &&
    (showSignedInSetup ||
      (props.unsigned &&
        (props.timetableStatus === 'empty' ||
          props.timetableStatus === 'unsigned-scope' ||
          (props.timetableStatus === 'ready' && action.type !== 'class' && !props.nextDay))));
  const showPlanner =
    !props.unsigned || !['empty', 'unsigned-scope'].includes(props.timetableStatus);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const setupAction = useRef<HTMLAnchorElement>(null);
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
  const primaryLabel =
    action.type === 'overdue'
      ? TODAY_COPY.overdue
      : action.type === 'assignment'
        ? action.todo.dueAt !== null && isSameTaipeiDay(action.todo.dueAt, now.getTime())
          ? TODAY_COPY.dueToday
          : '明天截止'
        : TODAY_COPY.nextAssignment;

  const schedule = (
    <Fragment key={'classes:' + (props.scopeKey ?? '')}>
      {props.timetableStatus === 'ready' && props.nextDay && (
        <NextDayClasses day={props.nextDay} timetableHref={props.timetableHref} timetableSchoolId={props.timetableSchoolId} />
      )}
      <TodayClassList
        showTimetableLink={!props.nextDay}
        unplacedCount={props.unplacedCount ?? 0}
        classes={classes}
        timetableSchoolId={props.timetableStatus === 'ready' ? props.timetableSchoolId : null}
        primaryId={action.type === 'class' ? action.class.id : undefined}
        status={props.timetableStatus}
        now={now}
        onRetry={props.onRetryTimetable}
        importHref={props.importHref}
        timetableHref={props.timetableHref}
      />
    </Fragment>
  );
  const hideEmptyNativeWork = !!props.schoolCoursework && props.todos.length === 0 && !props.todosError;
  const work = hideEmptyNativeWork ? null : (
    <TodoList
      key={'todos:' + (props.scopeKey ?? '')}
      todos={orderedTodos}
      primaryKey={primaryTodoKey}
      primaryLabel={primaryLabel}
      unsigned={props.unsigned}
      error={props.todosError}
      refreshing={props.refreshing}
      lmsUnconnected={props.lmsUnconnected}
      leavingTodoIds={props.leavingTodoIds}
      now={now}
      onRetry={props.onRetryTodos}
      campusSearch={returnSearch}
      separateSchoolCoursework={!!props.schoolCoursework}
    />
  );

  return (
    <div className={styles.screen} data-testid="student-today">
      <header className={styles.header}>
        <h1
          className={styles.title}
          ref={titleRef}
          tabIndex={-1}
          onBlur={() => { chosenCampus.current = null; }}
        >
          今天
        </h1>
        <p className={styles.date}>{props.now ? formatTodayHeaderDate(props.now) : ''}</p>
      </header>
      {props.conflict && !props.unsigned && !props.skeleton && props.timetableStatus === 'ready' ? (
        <TodayClassCalendarConflict key={props.scopeKey} conflict={props.conflict} />
      ) : null}
      <div className={styles.taskEntry} data-testid="today-workspace-entry">
        {props.assistant}
        {!props.unsigned && !props.skeleton && props.now ? (
          <TodayBrief classes={props.classes} todos={props.todos} now={props.now} />
        ) : null}
      </div>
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
      {!props.skeleton &&
        !props.schoolCoursework &&
        !showWelcome &&
        (!props.refreshing || props.courseDataResolved === true) &&
        !props.unsigned &&
        !props.unplacedCount &&
        (action.type === 'empty' || action.type === 'allDone') && (
          <div className={styles.dayStatus} data-testid={primaryTodo ? undefined : 'next-action'}>
            <TodayStatus
              finished={action.type === 'allDone'}
              todosError={props.todosError}
              timetableStatus={props.timetableStatus}
              lmsUnconnected={props.lmsUnconnected}
              separateSchoolCoursework={!!props.schoolCoursework}
              weekHref={props.weekHref}
              classroomHref={campusServiceHref('/classroom', returnSearch)}
            />
          </div>
        )}
      {props.now && isCurrentPriorityTerm(props.timetableTermKey, props.now) &&
        !props.skeleton && !props.refreshing && !props.unsigned &&
        props.timetableStatus === 'ready' && !props.todosError && !props.lmsUnconnected && (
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
        )}
      {props.skeleton ? (
        <TodaySkeleton />
      ) : showPlanner ? (
        <div className={styles.flow + ' ' + styles.planner} data-testid="today-unified-flow">
          {showSignedInSetup
            ? props.lmsUnconnected ? null : work
            : props.unsigned ? schedule : primaryTodo ? [work, schedule] : [schedule, work]}
        </div>
      ) : null}
      {props.schoolCoursework}
      {!props.skeleton && !props.unsigned && hideEmptyNativeWork ? (
        <div className={styles.courseLinks}>
          <Link className={styles.sectionLink} href={campusServiceHref('/calendar', returnSearch)}>
            查看行事曆
          </Link>
          {props.lmsUnconnected ? (
            <Link className={styles.sectionLink} href={campusServiceHref('/classroom', returnSearch)}>
              加入 nuni 課程
            </Link>
          ) : null}
        </div>
      ) : null}
      {!props.skeleton && showPlanner && !props.unsigned && <TodayUnreadNotifications unsigned={false} />}
      {(props.agent || props.workspaces) && (
        <section className={styles.continuation} aria-label="安排與工作區">
          <div className={styles.assistance} data-testid="today-assistance">
            {props.agent}
          </div>
          {props.workspaces}
        </section>
      )}
      {!props.skeleton && props.unsigned && !showWelcome ? (
        <p className={styles.guestAccess}>
          <Link href={loginHref(campusServiceHref('/', returnSearch))}>登入查看作業與通知</Link>
        </p>
      ) : null}
      {!props.skeleton && !showWelcome ? (
        <TodayServiceShortcuts campusSearch={returnSearch} standalone />
      ) : null}
      {props.personalization}
      {props.updatedAt || props.refreshing ? (
        <p
          className={styles.updated}
          role={props.refreshing ? 'status' : undefined}
          aria-live="polite"
        >
          {props.refreshing ? '正在更新課程待辦…' : formatUpdatedAt(props.updatedAt!)}
        </p>
      ) : null}
    </div>
  );
}

function TodaySkeleton() {
  return (
    <div className={styles.skeleton} aria-busy="true" data-testid="today-skeleton">
      <span className={styles.bone} />
      <span className={styles.bone + ' ' + styles.boneRow} />
      <span className={styles.bone + ' ' + styles.boneRow} />
      <span className={styles.bone + ' ' + styles.boneRow} />
    </div>
  );
}

function TodayStatus({
  finished,
  todosError,
  timetableStatus,
  lmsUnconnected,
  separateSchoolCoursework,
  weekHref,
  classroomHref,
}: {
  finished: boolean;
  todosError: string;
  timetableStatus: TimetableStatus;
  lmsUnconnected: boolean;
  separateSchoolCoursework: boolean;
  weekHref: string;
  classroomHref: string;
}) {
  if (finished) return <p>{TODAY_COPY.allClassesDone}</p>;
  if (todosError || timetableStatus === 'error') {
    return <p>今天的安排還沒確認完整，請重試下方未讀取完成的資料。</p>;
  }
  if (timetableStatus === 'loading') {
    return <p role="status">正在確認今天的課表…</p>;
  }
  if (timetableStatus === 'unsigned-scope') {
    return <p>先選擇要安排的校園。</p>;
  }
  if (timetableStatus === 'empty') {
    return <p>先加入你的課表，就能查看每天的安排。</p>;
  }
  if (lmsUnconnected) {
    if (separateSchoolCoursework) return <p>校方作業請見下方玩課雲待辦。</p>;
    return <Link href={classroomHref}>查看我的課程</Link>;
  }
  return (
    <>
      <p>{separateSchoolCoursework ? '目前 nuni 課程沒有今日待辦；校方作業請見下方玩課雲區塊。' : '目前已讀取的課表與課程中，沒有今天的排課或待交作業。'}</p>
      <Link href={weekHref}>{TODAY_COPY.viewWeek}</Link>
    </>
  );
}

function TodayClassList({
  showTimetableLink,
  unplacedCount,
  classes,
  primaryId,
  status,
  now,
  onRetry,
  importHref,
  timetableHref,
  timetableSchoolId,
}: {
  showTimetableLink: boolean;
  unplacedCount: number;
  classes: TodayClass[];
  primaryId?: string;
  status: TimetableStatus;
  now: Date;
  onRetry: () => void;
  importHref: string;
  timetableHref: string;
  timetableSchoolId?: string | null;
}) {
  return (
    <section
      className={styles.section}
      aria-labelledby="today-class-title"
      data-testid="today-classes"
    >
      <div className={styles.sectionHeading}>
        <h2 id="today-class-title" className={styles.sectionTitle}>
          {TODAY_FLOW_CLASS_TITLE}
        </h2>
        {status === 'ready' && showTimetableLink && (
          <Link className={styles.sectionLink} href={timetableHref}>
            {TODAY_COPY.viewFullTimetable}
          </Link>
        )}
      </div>
      {status === 'loading' ? (
        <div className={styles.skeleton} aria-busy="true">
          <span className={styles.bone} />
          <span className={styles.bone} />
        </div>
      ) : status === 'error' ? (
        <>
          <p className={styles.empty} role="alert">
            {TODAY_COPY.timetableUnavailable}
          </p>
          <button type="button" className={styles.retry} onClick={onRetry}>
            {TODAY_COPY.retry}
          </button>
        </>
      ) : status === 'unsigned-scope' ? (
        <>
          <p className={styles.empty}>先選擇校園，就能查看或建立這所學校的課表。</p>
          <Link className={styles.import} href={timetableHref}>
            選校園、整理課表
          </Link>
        </>
      ) : status === 'empty' ? (
        <>
          <p className={styles.empty}>{TODAY_COPY.noTimetable}</p>
          <Link className={styles.import} href={importHref}>
            {TODAY_COPY.importTimetable}
          </Link>
        </>
      ) : classes.length === 0 ? (
        unplacedCount === 0 && <p className={styles.empty}>今天沒有排課。</p>
      ) : (
        <TodayClassRows
          classes={classes}
          primaryId={primaryId}
          now={now}
          timetableHref={timetableHref}
          timetableSchoolId={timetableSchoolId}
        />
      )}
      {status === 'ready' && unplacedCount > 0 && (
        <p className={styles.empty}>有 {unplacedCount} 門課的上課時間待確認，可在完整課表核對。</p>
      )}
    </section>
  );
}

function TodoList({
  todos,
  primaryKey,
  primaryLabel,
  unsigned,
  error,
  refreshing,
  lmsUnconnected,
  leavingTodoIds,
  now,
  onRetry,
  campusSearch,
  separateSchoolCoursework,
}: {
  todos: TodayTodo[];
  primaryKey?: string;
  primaryLabel: string;
  unsigned: boolean;
  error: string;
  refreshing?: boolean;
  lmsUnconnected: boolean;
  leavingTodoIds?: readonly string[];
  now: Date;
  onRetry: () => void;
  campusSearch: string;
  separateSchoolCoursework: boolean;
}) {
  const leaving = useMemo(() => new Set(leavingTodoIds ?? []), [leavingTodoIds]);
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? todos : todos.slice(0, 3);
  const extra = Math.max(0, todos.length - 3);
  return (
    <section className={styles.section} aria-labelledby="today-todo-title" data-testid="today-work">
      <div className={styles.sectionHeading}>
        <h2 id="today-todo-title" className={styles.sectionTitle}>
          {separateSchoolCoursework ? 'nuni 課程待辦' : TODAY_FLOW_WORK_TITLE}
        </h2>
        {!unsigned && (
          <Link className={styles.sectionLink} href={campusServiceHref('/calendar', campusSearch)}>
            查看行事曆
          </Link>
        )}
      </div>
      {unsigned ? (
        <p className={styles.empty}>
          {TODAY_COPY.unsigned}{' '}
          <Link href={campusServiceHref('/calendar', campusSearch)}>也可先查看行事曆與期限</Link>
        </p>
      ) : error ? (
        <>
          <p className={styles.empty} role="alert">
            {error}
          </p>
          <button type="button" className={styles.retry} onClick={onRetry}>
            {TODAY_COPY.retry}
          </button>
        </>
      ) : null}
      {!unsigned && !error && refreshing && todos.length === 0 ? (
        <p className={styles.empty} role="status">正在確認作業與期限…</p>
      ) : !unsigned && !error && lmsUnconnected && todos.length === 0 ? (
        <p className={styles.empty}>
          還沒有 nuni 課程資料。
          {separateSchoolCoursework ? '校方作業可在下方玩課雲區塊讀取。' : <>
            <Link href={campusServiceHref('/classroom', campusSearch)}>加入課程</Link>
            ，加入後作業期限會出現在這裡與行事曆。
          </>}
        </p>
      ) : !unsigned && !error && !lmsUnconnected && todos.length === 0 ? (
        <p className={styles.empty}>{separateSchoolCoursework ? '目前 nuni 課程沒有今日或即將到期的作業。' : '目前已讀取的課程中，沒有今日或即將到期的作業。'}</p>
      ) : unsigned || todos.length === 0 ? null : (
        <ul id="today-work-items" className={styles.list} data-testid="today-work-list">
          {visible.map((item) => {
            const overdue = isTodoOverdue(item, now);
            const soon = isDueWithinHours(item, now, 6);
            const rowKey = todoViewKey(item);
            const primary = rowKey === primaryKey;
            const dueLine =
              !overdue && item.dueAt !== null && !isSameTaipeiDay(item.dueAt, now.getTime())
                ? formatUpcomingDueLine(item)
                : formatTodoDueLine(item, now);
            return (
              <li
                key={rowKey}
                data-testid={primary ? 'next-action' : undefined}
                className={styles.workItem + (primary ? ' ' + styles.priority : '') + (leaving.has(item.id) ? ' ' + styles.leaving : '')}
              >
                <Link
                  href={assignmentHref(item)}
                  className={`${styles.row} ${overdue ? styles.overdue : soon ? styles.dueSoon : ''}`}
                >
                  <span className={styles.rowBody}>
                    {primary && <span className={styles.kind}>{primaryLabel}</span>}
                    <span className={styles.rowTitle}>{item.title}</span>
                    <span className={styles.rowMeta}>{item.courseName}</span>
                    <span className={styles.rowDeadline}>{dueLine}</span>
                  </span>
                </Link>
                {primary && (
                  <Link className={styles.submit} href={assignmentSubmitHref(item)}>
                    {TODAY_COPY.goSubmit}
                  </Link>
                )}
              </li>
            );
          })}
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
      )}
    </section>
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
  const timetableRecords = [...records.imported.records, ...(records.manual ?? [])].filter(
    (row) => row.kind === 'timetable' && row.schoolId === schoolId,
  );
  const timetableStatus: TimetableStatus = scope.loading
    ? 'loading'
    : scope.scope.schoolId === 'personal'
      ? 'unsigned-scope'
      : !records.loaded
        ? 'loading'
        : records.error
          ? 'error'
          : timetableRecords.length === 0
            ? 'empty'
            : 'ready';
  const schedule = buildPersonalToday(timetableRecords, {
    schoolId,
    now,
    termKey: currentTimetableTermKey(timetableRecords, schoolId, now),
  });
  const conflictReady =
    props.signedIn &&
    !props.unsigned &&
    !props.skeleton &&
    !!props.now &&
    scope.canPrepareSchoolDraft &&
    scope.scope.owner !== 'guest' &&
    timetableStatus === 'ready' &&
    records.imported.ready &&
    !records.imported.error;
  let conflict: TodayClassCalendarConflictItem | null = null;
  if (conflictReady) {
    const { classes } = currentTermClassCalendarMeetings(timetableRecords, schoolId, now);
    const overlap = findClassCalendarOverlaps(classes, records.imported.records, schoolId, now.getTime())
      .find((item) => item.eventId.length <= PERSONAL_IMPORT_MAX_ID_LENGTH);
    if (overlap) {
      const query = new URLSearchParams({ campus: schoolId, eventId: overlap.eventId });
      conflict = { ...overlap, href: `/calendar?${query}` };
    }
  }
  const nextDay = props.now && !props.skeleton && timetableStatus === 'ready' && records.imported.ready
    ? nextTimetableDay(timetableRecords, { schoolId, now }, schedule)
    : null;
  const unplacedCount = timetableStatus === 'ready' ? schedule.unplacedCount : 0;
  let detailHref = timetableHref;
  if (nextDay || unplacedCount) {
    const importedTerm = records.imported.records.some(row =>
      row.kind === 'timetable' && row.schoolId === schoolId &&
      `${row.academicYear}|${row.semester}` === schedule.termKey,
    );
    detailHref += '&term=' + encodeURIComponent(importedTerm ? schedule.termKey : 'manual');
  }
  const classes = todayClassesFromSchedule(schedule.today, now);
  return (
    <StudentToday
      platformSession={props.platformSession}
      assistant={props.assistant}
      workspaces={props.workspaces}
      agent={props.agent}
      schoolCoursework={props.schoolCoursework}
      personalization={
        !scope.loading && props.now ? (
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
      conflict={conflict}
      scopeKey={records.scopeKey}
      timetableSchoolId={schoolId}
      timetableTermKey={schedule.termKey}
      campusSearch={campusSearch}
      now={props.now}
      updatedAt={props.updatedAt}
      unsigned={props.unsigned}
      skeleton={props.skeleton}
      refreshing={props.refreshing}
      courseDataResolved={props.courseDataResolved}
      classes={classes}
      nextDay={nextDay}
      unplacedCount={unplacedCount}
      todos={props.todos}
      timetableStatus={timetableStatus}
      todosError={props.todosError}
      lmsUnconnected={props.lmsUnconnected}
      leavingTodoIds={props.leavingTodoIds}
      onRetryTimetable={records.retry}
      onRetryTodos={props.onRetryTodos}
      importHref={importHref}
      weekHref={detailHref}
      timetableHref={detailHref}
    />
  );
}
