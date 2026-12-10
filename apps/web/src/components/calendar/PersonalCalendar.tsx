'use client';

import { PERSONAL_IMPORT_MAX_ID_LENGTH } from '@campus/shared/src/imports/types';
import { MonthCalendar } from './MonthCalendar';
import {
  focusWhenRevealed,
  focusWhenVisible,
  isHorizontallyVisible,
  isVisible,
  measureStickyInsets,
  onFocusRetryOpportunity,
  onVisibleViewportChange,
  revealForFocus,
  scrollVerticallyIntoView,
} from './calendarScroll';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  buildPersonalEventsCalendar,
  personalEventsOnDate,
  shiftCalendarMonth,
  isCalendarMonth,
  isPersonalImportDate,
  draftFromPersonalEvent,
  emptyPersonalEventDraft,
  filterPersonalEvents,
  personalEventDraftIssues,
  personalEventExportNotice,
  personalEventPersistenceCopy,
  personalEventRowFromDraft,
  personalEventSaveError,
  personalEventSourceLabel,
  personalImportSavedNotice,
  type PersonalEventDraft,
  type PersonalImportRecord,
  type PersonalImportRow,
} from '@campus/shared';
import { useAuth } from '@/components/AuthGuard';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { browserRequest, useOptionalNuniSession } from '@/features/nuni/Session';
import { usePersonalImportScope, usePersonalImports } from '@/lib/usePersonalImports';
import {
  changePersonalImport,
  personalImportsStorageKey,
  savePersonalImportBatch,
  type PersonalImportScope,
} from '@/lib/personalImports';
import { loadHomeData } from '@/lib/homeOverview';
import { useTronClassCoursework } from '@/lib/useTronClassCoursework';
import { buildCampusNavigationSearch, campusServiceHref } from '@/lib/campusNavigationLinks';
import {
  CALENDAR_DEADLINE_SOURCE_LMS,
  CALENDAR_DEADLINE_SOURCE_NUNI,
  calendarDeadlineStatus,
  calendarCourseDeadlinesInMonth,
  calendarCourseDeadlinesOnDate,
  calendarDeadlinesFromLmsTasks,
  calendarDeadlinesFromTronClassSnapshot,
  loadNuniCalendarDeadlines,
  mergeCalendarCourseDeadlines,
  type CalendarDeadlineRead,
} from '@/lib/calendarCourseDeadlines';
import {
  CALENDAR_DUE_EMPTY,
  CALENDAR_DUE_EMPTY_DAY,
  CALENDAR_DUE_LOAD_ERROR,
  CALENDAR_DUE_TITLE,
  CALENDAR_DUE_UNSIGNED,
  calendarDeadlineDate,
} from '@/lib/todayCourseWork';
import styles from '@/components/imports/PersonalImport.module.css';
import workspaceStyles from './PersonalCalendar.module.css';

function CalendarDateField({
  label,
  type,
  value,
  onChange,
  required,
  className = '',
}: {
  label: string;
  type: 'month' | 'date' | 'time';
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  className?: string;
}) {
  const inputId = useId();
  const valueId = `${inputId}-value`;
  const parts = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(value);
  const readableValue =
    parts && type !== 'time'
      ? `${parts[1]} 年 ${Number(parts[2])} 月${parts[3] ? ` ${Number(parts[3])} 日` : ''}`
      : value;

  return (
    <div className={`${styles.field} ${className}`}>
      <label htmlFor={inputId}>{label}</label>
      <input
        id={inputId}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        aria-describedby={value ? valueId : undefined}
      />
      {value && (
        <time id={valueId} dateTime={value} className={workspaceStyles.nativeValue}>
          {readableValue}
        </time>
      )}
    </div>
  );
}

function EventFormFields({
  draft,
  disabled,
  onChange,
  titleRef,
}: {
  draft: PersonalEventDraft;
  disabled: boolean;
  onChange: (draft: PersonalEventDraft) => void;
  titleRef: RefObject<HTMLInputElement | null>;
}) {
  const set = (patch: Partial<PersonalEventDraft>) => onChange({ ...draft, ...patch });
  return (
    <fieldset disabled={disabled} className={styles.fieldset}>
      <div className={styles.fields}>
        <label className={styles.field}>
          標題
          <input
            ref={titleRef}
            type="text"
            maxLength={200}
            value={draft.title}
            onChange={(event) => set({ title: event.target.value })}
            required
          />
        </label>
        <CalendarDateField
          label="日期"
          type="date"
          value={draft.date}
          onChange={(date) => set({ date })}
          required
        />
        <CalendarDateField
          label={draft.allDay ? '結束日期（不含當天，可留空）' : '結束日期（跨日才填）'}
          type="date"
          value={draft.endDate}
          onChange={(endDate) => set({ endDate })}
        />
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={draft.allDay}
            onChange={(event) =>
              set({
                allDay: event.target.checked,
                ...(event.target.checked
                  ? { startTime: '', endTime: '' }
                  : { startTime: '09:00', endTime: '10:00' }),
              })
            }
          />
          全天
        </label>
        {!draft.allDay && (
          <>
            <CalendarDateField
              label="開始時間"
              type="time"
              value={draft.startTime}
              onChange={(startTime) => set({ startTime })}
              required
            />
            <CalendarDateField
              label="結束時間"
              type="time"
              value={draft.endTime}
              onChange={(endTime) => set({ endTime })}
              required
            />
          </>
        )}
        <label className={styles.field}>
          地點（選填）
          <input
            type="text"
            maxLength={300}
            value={draft.location}
            onChange={(event) => set({ location: event.target.value })}
          />
        </label>
      </div>
    </fieldset>
  );
}

function downloadIcs(content: string, filename: string) {
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}


export function PersonalCalendar() {
  const context = usePersonalImportScope();
  const auth = useAuth();
  const nuni = useOptionalNuniSession();
  const school = useOptionalSelectedSchool();
  const params = useSearchParams();
  const workspaceBoundary = useRef<HTMLDivElement>(null);
  const explicitSchool =
    params?.get('campus')?.trim() ||
    params?.get('schoolId')?.trim() ||
    params?.get('school')?.trim();
  const authErrorBlocks = !!auth.error && !nuni?.session;
  const identityPending =
    !!nuni?.loading ||
    !!nuni?.error ||
    !!nuni?.pendingLogout ||
    (!nuni?.session && (auth.loading || !!auth.error));
  const knownOwner = identityPending ? null : context.scope.owner;
  const fallbackOwner =
    auth.loading || auth.error ? null : auth.user ? `school:${auth.user.uid}` : 'guest';
  const paused = context.loading || authErrorBlocks || !!nuni?.error || !!nuni?.pendingLogout;
  const [confirmed, setConfirmed] = useState<typeof context | null>(null);
  const fallbackChanged =
    !!confirmed &&
    !confirmed.scope.owner.startsWith('platform:') &&
    fallbackOwner !== null &&
    fallbackOwner !== confirmed.scope.owner;
  const schoolChanged =
    !!confirmed &&
    !!explicitSchool &&
    !!school &&
    !school.loading &&
    school.catalogStatus === 'ready' &&
    context.scope.schoolId !== confirmed.scope.schoolId;
  if (
    confirmed &&
    (nuni?.pendingLogout ||
      fallbackChanged ||
      schoolChanged ||
      (paused && knownOwner !== null && knownOwner !== confirmed.scope.owner))
  )
    setConfirmed(null);
  else if (
    !paused &&
    (confirmed?.scopeKey !== context.scopeKey || confirmed?.schoolName !== context.schoolName)
  )
    setConfirmed(context);
  const retained =
    confirmed &&
    !fallbackChanged &&
    !schoolChanged &&
    (knownOwner === null || confirmed.scope.owner === knownOwner)
      ? confirmed
      : null;
  const visible = nuni?.pendingLogout ? null : paused ? retained : context;
  return (
    <>
      {nuni?.pendingLogout ? (
        <div role="status">
          <p>登出尚未完成，個人行程已隱藏。</p>
          <button
            type="button"
            className="btn"
            disabled={nuni.loading}
            onClick={() => void nuni.logout()}
          >
            重試登出
          </button>
        </div>
      ) : nuni?.error ? (
        <div role="alert">
          <p>
            暫時無法確認帳號。
            {retained ? '未儲存的內容仍保留，確認後可繼續。' : '請確認連線後再試。'}
          </p>
          <button type="button" className="btn" onClick={() => void nuni.refresh()}>
            重新確認帳號
          </button>
        </div>
      ) : authErrorBlocks ? (
        <div role="alert">
          <p>目前無法確認帳號，個人行程已暫時隱藏。重新整理會清除未儲存的草稿。</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              if (window.confirm('重新整理會清除未儲存的行程草稿。確定繼續？'))
                window.location.reload();
            }}
          >
            重新整理頁面
          </button>
        </div>
      ) : context.loading ? (
        <p role="status">正在確認個人行程的儲存位置…</p>
      ) : null}
      {visible && (
        <div ref={workspaceBoundary} hidden={paused}>
          <PersonalCalendarWorkspace
            key={visible.scopeKey}
            context={visible}
            paused={paused}
            workspaceBoundary={workspaceBoundary}
            requestedEventId={params?.get('eventId') ?? null}
            requestedDate={explicitSchool === visible.scope.schoolId ? params?.get('date') ?? null : null}
          />
        </div>
      )}
    </>
  );
}

type LinkedFocusOrigin = {
  element: Element | null;
  state: 'focused' | 'detaching' | 'unavailable';
};

function ownsLinkedFocus(origin: LinkedFocusOrigin) {
  return (
    document.activeElement === origin.element ||
    (origin.state === 'unavailable' && document.activeElement === document.body)
  );
}

const schoolReadTime = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function TronClassCalendarSource({ coursework, undated }: {
  coursework: ReturnType<typeof useTronClassCoursework>;
  undated: number;
}) {
  const { view, load } = coursework;
  const busy = view.phase === 'checking' || view.phase === 'reading';
  const snapshot = view.snapshot;
  const teachingCourses = snapshot?.courses.filter(course => course.courseRole === 'teacher') ?? [];
  const unconfirmedCourses = snapshot?.courses.filter(course =>
    course.courseRole !== 'student' && course.courseRole !== 'teacher') ?? [];
  const readTime = snapshot ? Date.parse(snapshot.fetchedAt) : NaN;
  if (view.phase === 'disabled') return null;
  return (
    <div className={styles.source} role="region" aria-label="靜宜玩課雲期限" aria-busy={busy}>
      <h3>靜宜玩課雲</h3>
      {view.connection && <p className={styles.note}>已連接：{view.connection.userName || view.connection.account}
        {view.connection.userName && view.connection.account ? `（${view.connection.account}）` : ''}</p>}
      {view.message && <p className={styles.note} role={view.phase === 'error' ? 'alert' : undefined}>{view.message}</p>}
      {busy && <p role="status">{view.phase === 'checking' ? '正在確認玩課雲連接…' : '正在讀取玩課雲期限…'}</p>}
      {view.phase === 'ready' && !snapshot && (
        <p className={styles.note}>尚未讀取玩課雲期限，請按下「讀取玩課雲期限」。首頁或課程頁已讀取的資料，也會在確認同一帳號後顯示。</p>
      )}
      {snapshot && <>
        <p className={styles.note}>來源：靜宜大學玩課雲 · 擷取於{' '}
          <time dateTime={snapshot.fetchedAt}>{Number.isFinite(readTime) ? schoolReadTime.format(readTime) : '時間待確認'}</time>（台灣時間）
          · 涵蓋這次回傳的 {snapshot.courses.length} 門課程</p>
        {(snapshot.partial || snapshot.errors.length > 0) && (
          <p role="status">玩課雲只讀到部分課程資料，目前無法確認所有校方期限。請重新讀取或前往原始課程核對。</p>
        )}
        {undated > 0 && <p className={styles.note}>另有 {undated} 份作業的截止日期尚未確認，未列入日期清單；請到玩課雲課程核對。</p>}
        {teachingCourses.length > 0 && <details>
          <summary>授課課程（{teachingCourses.length}）</summary>
          {/* ui-gate: allow-helper-copy 授課作業不列入個人期限 */}
          <p className={styles.note}>授課課程的作業不列入個人期限，請進入課程查看。</p>
          <ul>{teachingCourses.map(course => <li key={course.id}>
            <a href={`https://tronclass.pu.edu.tw/course/${course.id}/content`} target="_blank" rel="noopener noreferrer"
              aria-label={`查看授課課程：${course.name}`}>{course.name} ↗</a>
          </li>)}</ul>
        </details>}
        {unconfirmedCourses.length > 0 && <div role="status">
          {/* ui-gate: allow-helper-copy 角色未確認時作業未列入個人期限 */}
          <p className={styles.note}>有 {unconfirmedCourses.length} 門課程的角色尚未確認，相關作業未列入個人期限；請進入課程核對。</p>
          <details><summary>查看角色待確認的課程</summary>
            <ul>{unconfirmedCourses.map(course => <li key={course.id}>
              <a href={`https://tronclass.pu.edu.tw/course/${course.id}/content`} target="_blank" rel="noopener noreferrer"
                aria-label={`查看角色待確認課程：${course.name}`}>{course.name} ↗</a>
            </li>)}</ul>
          </details>
        </div>}
        {/* ui-gate: allow-helper-copy 個人期限含已繳交作業的截止日期 */}
        <p className={styles.note}>個人期限保留已確認修課作業的繳交狀態；已繳交的作業也會顯示原截止日期。</p>
      </>}
      <div className={styles.actions}>
        {(view.phase === 'ready' || view.phase === 'reading') && view.connection && (
          <button type="button" className="btn" disabled={busy} onClick={() => void load(true)}>
            {view.phase === 'reading' ? '正在讀取玩課雲期限…' : snapshot ? '更新玩課雲期限' : '讀取玩課雲期限'}
          </button>
        )}
        {view.phase === 'error' && (
          <button type="button" className="btn" onClick={() => void load(false)}>重新確認玩課雲連接</button>
        )}
        <Link className="btn" href="/tronclass?campus=pu">
          {view.phase === 'disconnected' ? view.reconnect ? '重新連接玩課雲' : '連接靜宜玩課雲' : '前往玩課雲課程'}
        </Link>
      </div>
    </div>
  );
}

function PersonalCalendarWorkspace({
  context,
  paused,
  workspaceBoundary,
  requestedEventId,
  requestedDate,
}: {
  context: ReturnType<typeof usePersonalImportScope>;
  paused: boolean;
  workspaceBoundary: RefObject<HTMLDivElement | null>;
  requestedEventId: string | null;
  requestedDate: string | null;
}) {
  const { user, loading: authLoading } = useAuth();
  const nuni = useOptionalNuniSession();
  const nuniLoading = nuni?.loading ?? false;
  const nuniContext = nuni?.session?.context;
  const nuniAccountId = nuni?.session?.platformAccountId;
  const signedIn = Boolean(user?.uid || nuniAccountId);
  const scope = context.scope;
  const scopeKey = context.scopeKey;
  const tronClassSession = useMemo(() =>
    nuniAccountId && nuniContext && scope.owner === `platform:${nuniAccountId}`
      ? { accountId: nuniAccountId, context: nuniContext } : null,
  [nuniAccountId, nuniContext, scope.owner]);
  const refreshSession = nuni?.refresh;
  const refreshInvalidatedSession = useCallback(() => { void refreshSession?.(); }, [refreshSession]);
  const tronClass = useTronClassCoursework({
    session: tronClassSession,
    schoolId: scope.schoolId,
    paused: paused || nuniLoading || !!nuni?.error || !!nuni?.pendingLogout,
    onSessionInvalidated: refreshInvalidatedSession,
  });
  const tronClassEnabled = !!tronClassSession && scope.schoolId === 'pu' && !paused && !nuniLoading &&
    !nuni?.error && !nuni?.pendingLogout && tronClass.view.phase !== 'disabled';
  const tronClassSnapshot = tronClassEnabled ? tronClass.view.snapshot : null;
  const tronClassDeadlines = useMemo(() =>
    calendarDeadlinesFromTronClassSnapshot(tronClassSnapshot), [tronClassSnapshot]);
  const tronClassCoverage = useMemo(() => {
    const courses = tronClassSnapshot?.courses ?? [];
    const studentCourses = new Set(courses.filter(course => course.courseRole === 'student').map(course => course.id));
    return {
      undated: tronClassSnapshot?.homework.filter(item =>
        studentCourses.has(item.courseId) && !calendarDeadlineDate(item.deadline)).length ?? 0,
      hasTeaching: courses.some(course => course.courseRole === 'teacher'),
      hasUnconfirmedRoles: courses.some(course => course.courseRole !== 'student' && course.courseRole !== 'teacher'),
    };
  }, [tronClassSnapshot]);
  const tronClassUndated = tronClassCoverage.undated;
  const tronClassComplete = !tronClassEnabled || !!tronClassSnapshot &&
    !tronClassSnapshot.partial && tronClassSnapshot.errors.length === 0 && tronClassUndated === 0 &&
    !tronClassCoverage.hasUnconfirmedRoles;
  const schoolSearch = buildCampusNavigationSearch(
    null,
    scope.schoolId === 'personal' ? null : { id: scope.schoolId },
    true,
  );
  const importHref = campusServiceHref('/import?kind=events', schoolSearch);
  const todayHref = campusServiceHref('/', schoolSearch);
  const ledger = usePersonalImports(scope, !paused);
  const [navigation, setNavigation] = useState(() => ({
    month: emptyPersonalEventDraft().date.slice(0, 7),
    calendarView: 'month' as 'month' | 'list',
    selectedDate: '',
    revision: 0,
  }));
  const { month, calendarView, selectedDate } = navigation;
  const [dateSelectionRevision, setDateSelectionRevision] = useState(0);
  const uid = user?.uid;
  const [dueRetry, setDueRetry] = useState(0);
  const [dues, setDues] = useState<
    | (CalendarDeadlineRead & {
        uid?: string;
        accountId?: string;
        sessionContext?: string;
        attempt: number;
        unavailable: string[];
      })
    | null
  >(null);
  const currentDues =
    !paused &&
    !authLoading &&
    !nuniLoading &&
    dues &&
    dues.uid === uid &&
    dues.accountId === nuniAccountId &&
    dues.sessionContext === nuniContext
      ? dues
      : null;
  const dueStatus = currentDues?.attempt === dueRetry ? currentDues.status : 'loading';
  useEffect(() => {
    if (paused || authLoading || nuniLoading || (!uid && !nuniAccountId)) return;
    let active = true;
    async function loadDeadlines() {
      const [lmsResult, nuniResult] = await Promise.allSettled([
        uid ? loadHomeData(uid, { forCalendar: true }) : null,
        nuniAccountId && nuniContext
          ? loadNuniCalendarDeadlines(
              (path, input) => browserRequest(path, nuniContext, input),
              nuniAccountId,
              { cancelled: () => !active },
            )
          : null,
      ]);
      if (!active || (nuniResult.status === 'fulfilled' && nuniResult.value === 'cancelled'))
        return;
      const lms = lmsResult.status === 'fulfilled' ? lmsResult.value : null;
      const classroom =
        nuniResult.status === 'fulfilled' && nuniResult.value !== 'cancelled'
          ? nuniResult.value
          : null;
      const statuses: CalendarDeadlineRead['status'][] = [];
      const unavailable: string[] = [];
      if (uid) {
        const status = !lms ? 'error' : lms.tasksUnconfirmed || lms.tasksError ? 'partial' : 'ready';
        statuses.push(status);
        if (status !== 'ready') unavailable.push(CALENDAR_DEADLINE_SOURCE_LMS);
      }
      if (nuniAccountId) {
        statuses.push(classroom?.status ?? 'error');
        if (classroom?.status !== 'ready') unavailable.push(CALENDAR_DEADLINE_SOURCE_NUNI);
      }
      setDues({
        uid,
        accountId: nuniAccountId,
        sessionContext: nuniContext,
        attempt: dueRetry,
        items: mergeCalendarCourseDeadlines(
          classroom?.items ?? [],
          calendarDeadlinesFromLmsTasks(lms?.tasks ?? []),
        ),
        status: calendarDeadlineStatus(statuses),
        unavailable,
      });
    }
    void loadDeadlines();
    return () => {
      active = false;
    };
  }, [paused, authLoading, nuniLoading, uid, nuniAccountId, nuniContext, dueRetry]);
  const [mode, setMode] = useState<'idle' | 'create' | 'edit'>('idle');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PersonalEventDraft>(() => emptyPersonalEventDraft());
  const [initialDraft, setInitialDraft] = useState<PersonalEventDraft | null>(null);
  const editorRef = useRef<HTMLElement | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const createButtonRef = useRef<HTMLButtonElement | null>(null);
  const dayHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const daySummaryRef = useRef<HTMLDivElement | null>(null);
  const monthAgendaRef = useRef<HTMLDivElement | null>(null);
  const monthListRef = useRef<HTMLUListElement | null>(null);
  const pendingDayReveal = useRef<string | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const pendingFocus = useRef<'editor' | 'return' | 'saved' | 'monthList' | null>(null);
  const pendingWriteFocus = useRef<{
    target: 'return' | 'saved';
    canHandoff: () => boolean;
    stop: () => void;
  } | null>(null);
  const [editorRevision, setEditorRevision] = useState(0);
  const [baseline, setBaseline] = useState<PersonalImportRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [formError, setFormError] = useState('');
  const formErrorId = useId();
  const [exportNotice, setExportNotice] = useState('');
  const active = useRef(true);
  const suspended = useRef(paused);
  const writing = useRef(false);
  const requestId = useRef(0);
  const viewRevision = useRef(0);
  const locatedRequest = useRef<string | null>(null);
  const linkedFocusOrigin = useRef<LinkedFocusOrigin | null>(null);
  const attachMonthList = useCallback((list: HTMLUListElement | null) => {
    const origin = linkedFocusOrigin.current;
    if (!list && origin?.state === 'focused' && monthListRef.current?.contains(origin.element)) {
      // Removal can emit focusout before the commit finishes.
      origin.state = 'detaching';
    }
    monthListRef.current = list;
  }, []);
  const stopLinkedFocusRetry = useRef<(() => void) | null>(null);
  const settledFocusRequest = useRef<string | null>(null);
  const linkedEventElement = useRef<HTMLLIElement | null>(null);
  // The URL selects an existing row in this owner's ledger. It never supplies event contents.
  const linkedEvent =
    !paused &&
    ledger.ready &&
    requestedEventId &&
    requestedEventId.length <= PERSONAL_IMPORT_MAX_ID_LENGTH
      ? ledger.records.find(
          (row) =>
            row.id === requestedEventId && row.kind === 'events' && row.schoolId === scope.schoolId,
        )
      : undefined;
  const linkedEventDate = linkedEvent?.date;
  const dayToShow = requestedEventId ? linkedEventDate
    : requestedDate && isPersonalImportDate(requestedDate) ? requestedDate : null;
  const calendarRequest = requestedEventId ? `event:${requestedEventId}`
    : dayToShow ? `date:${dayToShow}` : null;

  const cancelLinkedFocus = useCallback(() => {
    settledFocusRequest.current = requestedEventId;
    linkedFocusOrigin.current = null;
    stopLinkedFocusRetry.current?.();
    stopLinkedFocusRetry.current = null;
  }, [requestedEventId]);

  const navigate = useCallback((next: Omit<typeof navigation, 'revision'>) => {
    const revision = ++viewRevision.current;
    setNavigation({ ...next, revision });
  }, []);

  const changeMonth = (value: string) => {
    cancelLinkedFocus();
    navigate({ month: value, selectedDate: '', calendarView });
  };

  const selectDate = (date: string) => {
    cancelLinkedFocus();
    // Reselecting the current day also supersedes navigation after a pending save.
    navigate({ month: date.slice(0, 7), selectedDate: date, calendarView });
    setDateSelectionRevision((revision) => revision + 1);
  };

  const goToday = () => {
    const today = emptyPersonalEventDraft().date;
    selectDate(today);
  };

  useEffect(() => {
    locatedRequest.current = null;
  }, [calendarRequest]);

  useEffect(() => {
    settledFocusRequest.current = null;
    linkedFocusOrigin.current = null;
    if (!requestedEventId) return;

    // The focus origin belongs to the URL request and survives workspace suspension.
    const checkFocus = () => {
      const origin = linkedFocusOrigin.current;
      if (!origin) return;
      if (document.activeElement === origin.element) origin.state = 'focused';
      else if (!ownsLinkedFocus(origin)) cancelLinkedFocus();
    };
    const recordBlur = (event: FocusEvent) => {
      const origin = linkedFocusOrigin.current;
      if (origin?.state !== 'focused' || event.target !== origin.element) return;
      const boundary = workspaceBoundary.current;
      if (boundary?.hidden && boundary.contains(origin.element)) {
        origin.state = 'unavailable';
      } else {
        // End the request before a later unmount can make body a fallback.
        cancelLinkedFocus();
      }
    };
    const cancelOnOutsidePointerDown = (event: PointerEvent) => {
      if (!linkedFocusOrigin.current) return;
      const boundary = workspaceBoundary.current;
      if (boundary && !event.composedPath().includes(boundary)) {
        // An outside press can leave focus on body without emitting a focus event.
        cancelLinkedFocus();
      }
    };
    document.addEventListener('focusin', checkFocus, true);
    document.addEventListener('focusout', recordBlur, true);
    document.addEventListener('pointerdown', cancelOnOutsidePointerDown, true);
    return () => {
      document.removeEventListener('focusin', checkFocus, true);
      document.removeEventListener('focusout', recordBlur, true);
      document.removeEventListener('pointerdown', cancelOnOutsidePointerDown, true);
    };
  }, [requestedEventId, cancelLinkedFocus, workspaceBoundary]);

  useEffect(() => {
    if (paused || !ledger.ready || !calendarRequest || !dayToShow) return;
    if (locatedRequest.current === calendarRequest) return;
    locatedRequest.current = calendarRequest;
    navigate({
      month: dayToShow.slice(0, 7),
      selectedDate: dayToShow,
      calendarView: 'list',
    });
  }, [paused, ledger.ready, calendarRequest, dayToShow, navigate]);

  useEffect(() => {
    if (
      paused ||
      !requestedEventId ||
      settledFocusRequest.current === requestedEventId ||
      calendarView !== 'list' ||
      selectedDate !== linkedEventDate
    )
      return;
    const row = linkedEventElement.current;
    if (!row) return;

    if (mode !== 'idle') {
      cancelLinkedFocus();
      return;
    }
    const previousOrigin = linkedFocusOrigin.current;
    const origin = (linkedFocusOrigin.current ??= {
      element: document.activeElement,
      state: 'focused',
    });
    const revealLinkedEvent = (mode: 'reveal' | 'visible') => {
      if (suspended.current) return;
      if (!ownsLinkedFocus(origin)) {
        cancelLinkedFocus();
        return;
      }
      const focused = mode === 'visible' ? focusWhenVisible(row) : focusWhenRevealed(row);
      if (focused) cancelLinkedFocus();
    };

    // A resumed request must preserve the user's pan, including on later resizes.
    const resizeMode = previousOrigin ? 'visible' : 'reveal';
    revealLinkedEvent(resizeMode);
    if (settledFocusRequest.current === requestedEventId) return;
    stopLinkedFocusRetry.current = onFocusRetryOpportunity(revealLinkedEvent, resizeMode);
    return () => {
      stopLinkedFocusRetry.current?.();
      stopLinkedFocusRetry.current = null;
    };
  }, [
    paused,
    ledger.loading,
    requestedEventId,
    linkedEventDate,
    calendarView,
    selectedDate,
    mode,
    cancelLinkedFocus,
  ]);

  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      pendingWriteFocus.current?.stop();
      pendingWriteFocus.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    suspended.current = paused;
    if (paused) {
      pendingFocus.current = null;
      pendingWriteFocus.current?.stop();
      pendingWriteFocus.current = null;
    }
    const origin = linkedFocusOrigin.current;
    if (!origin) return;
    // Revalidation can hide the workspace or remove the focused list control.
    if (document.activeElement === origin.element) {
      origin.state = 'focused';
    } else if (
      paused &&
      (origin.state === 'detaching' || workspaceBoundary.current?.contains(origin.element)) &&
      document.activeElement === document.body
    ) {
      origin.state = 'unavailable';
    } else if (origin.state === 'detaching') {
      cancelLinkedFocus();
    }
  });

  useLayoutEffect(() => {
    const element = linkedFocusOrigin.current?.element;
    if (
      !paused ||
      !(element instanceof HTMLElement) ||
      document.activeElement !== element ||
      !workspaceBoundary.current?.contains(element)
    ) {
      return;
    }
    // A browser-driven blur after hiding can emit the same events as blur().
    // Observe the explicit call at its source, only on the suspended focus origin.
    const originalBlur = element.blur;
    const ownBlur = Object.getOwnPropertyDescriptor(element, 'blur');
    const observedBlur = function (this: HTMLElement) {
      if (this === element && document.activeElement === element) cancelLinkedFocus();
      originalBlur.call(this);
    };
    Object.defineProperty(element, 'blur', {
      configurable: true,
      writable: true,
      value: observedBlur,
    });
    return () => {
      if (element.blur !== observedBlur) return;
      if (ownBlur) Object.defineProperty(element, 'blur', ownBlur);
      else Reflect.deleteProperty(element, 'blur');
    };
  }, [paused, cancelLinkedFocus, workspaceBoundary]);

  const focusEditorTitle = () => {
    const title = titleRef.current;
    if (!title) return;
    title.focus({ preventScroll: true });
    revealForFocus(title, undefined, { revealInlineStart: true });
  };

  useEffect(() => {
    if (paused || mode === 'idle') return;
    const revealFocusedEditorTitle = () => {
      const title = titleRef.current;
      if (!suspended.current && title && document.activeElement === title) {
        revealForFocus(title, undefined, { revealInlineStart: true });
      }
    };
    const editor = editorRef.current;
    const onEditorAnimationEnd = (event: AnimationEvent) => {
      if (event.target === editor) revealFocusedEditorTitle();
    };
    editor?.addEventListener('animationend', onEditorAnimationEnd);
    const unsubscribeViewport = onVisibleViewportChange(revealFocusedEditorTitle);
    return () => {
      editor?.removeEventListener('animationend', onEditorAnimationEnd);
      unsubscribeViewport();
    };
  }, [paused, mode, editorRevision]);

  useLayoutEffect(() => {
    if (paused) return;
    let target = pendingFocus.current;
    pendingFocus.current = null;
    const writeFocus = pendingWriteFocus.current;
    if (writeFocus && (mode === 'idle' || target)) {
      pendingWriteFocus.current = null;
      // The editor may have been detached by this commit. Keep tracking through
      // the commit so a late focus move also invalidates the body fallback.
      if (!target && writeFocus.canHandoff()) target = writeFocus.target;
      writeFocus.stop();
    }
    if (!target) return;
    if (target === 'editor' && mode !== 'idle') {
      focusEditorTitle();
      return;
    }
    if (target === 'monthList') {
      (monthListRef.current ?? monthAgendaRef.current)?.focus();
      return;
    }
    if (mode !== 'idle') return;
    if (target === 'saved') {
      if (dayHeadingRef.current) focusWhenRevealed(dayHeadingRef.current);
      return;
    }
    const trigger = returnFocusRef.current;
    // A month/list change can remove the original event control while editing.
    // Never restore focus into a hidden or disabled control.
    if (
      trigger?.isConnected &&
      !trigger.closest('[hidden]') &&
      !trigger.matches(':disabled') &&
      window.getComputedStyle(trigger).visibility === 'visible' &&
      isHorizontallyVisible(trigger) &&
      focusWhenRevealed(trigger)
    ) {
      return;
    }
    const fallback = createButtonRef.current;
    if (fallback) focusWhenRevealed(fallback);
  }, [paused, mode, editorRevision, month, selectedDate]);

  const revealDayAgenda = useCallback(() => {
    const summary = daySummaryRef.current;
    if (!summary) return;

    const insets = measureStickyInsets();
    scrollVerticallyIntoView(summary, { align: 'start', insets });
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused !== document.body && isVisible(focused)) {
      return;
    }
    const heading = dayHeadingRef.current;
    if (heading) focusWhenRevealed(heading);
  }, []);

  useLayoutEffect(() => {
    const requestedDate = pendingDayReveal.current;
    pendingDayReveal.current = null;
    if (requestedDate && requestedDate === selectedDate && !paused) {
      revealDayAgenda();
    }
  }, [paused, revealDayAgenda, selectedDate, dateSelectionRevision]);

  const selectMonthDay = (date: string) => {
    pendingDayReveal.current = date;
    selectDate(date);
  };

  const showMonthList = () => {
    cancelLinkedFocus();
    navigate({ month, selectedDate: '', calendarView: 'list' });
  };

  const monthEvents = useMemo(
    () => filterPersonalEvents(ledger.records, month),
    [ledger.records, month],
  );
  const events = selectedDate ? personalEventsOnDate(monthEvents, selectedDate) : monthEvents;
  const allDues = useMemo(() =>
    mergeCalendarCourseDeadlines(currentDues?.items ?? [], [], tronClassDeadlines),
  [currentDues, tronClassDeadlines]);
  const monthDues = useMemo(
    () => calendarCourseDeadlinesInMonth(allDues, month),
    [allDues, month],
  );
  const visibleDues = selectedDate
    ? calendarCourseDeadlinesOnDate(allDues, selectedDate)
    : monthDues;
  const draftRow = personalEventRowFromDraft(
    draft,
    scope.schoolId,
    mode === 'edit' ? baseline : null,
  );
  const draftIssues = personalEventDraftIssues(draftRow);
  const canMutate = !paused && ledger.ready && !saving;

  const isActiveScope = (target: PersonalImportScope) =>
    active.current && scopeKey === personalImportsStorageKey(target);

  const mayDiscardDraft = () =>
    mode === 'idle' ||
    !initialDraft ||
    JSON.stringify(draft) === JSON.stringify(initialDraft) ||
    window.confirm('尚有未儲存的修改，要捨棄這些內容嗎？');

  const openCreate = (trigger?: HTMLElement) => {
    if (suspended.current || writing.current) return;
    if (!mayDiscardDraft()) return;
    const next = emptyPersonalEventDraft();
    next.date = selectedDate || (next.date.startsWith(month) ? next.date : `${month}-01`);
    if (linkedFocusOrigin.current) cancelLinkedFocus();
    setInitialDraft(next);
    returnFocusRef.current = trigger ?? createButtonRef.current;
    pendingFocus.current = 'editor';
    setEditorRevision((value) => value + 1);
    setMode('create');
    setSelectedId(null);
    setBaseline(null);
    setDraft(next);
    setFormError('');
    setNotice('');
  };

  const openEdit = (row: PersonalImportRecord, trigger?: HTMLElement) => {
    if (suspended.current || writing.current) return;
    if (
      mode === 'edit' &&
      baseline?.id === row.id &&
      JSON.stringify(baseline) === JSON.stringify(row)
    ) {
      focusEditorTitle();
      return;
    }
    if (!mayDiscardDraft()) return;
    const next = draftFromPersonalEvent(row);
    if (linkedFocusOrigin.current) cancelLinkedFocus();
    setInitialDraft(next);
    returnFocusRef.current =
      trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    pendingFocus.current = 'editor';
    setEditorRevision((value) => value + 1);
    setMode('edit');
    setSelectedId(row.id);
    setBaseline(row);
    setDraft(next);
    setFormError('');
    setNotice('');
  };

  const cancelForm = () => {
    if (suspended.current || writing.current) return;
    if (!mayDiscardDraft()) return;
    pendingFocus.current = 'return';
    setInitialDraft(null);
    setMode('idle');
    setSelectedId(null);
    setBaseline(null);
    setFormError('');
  };

  const trackWriteFocus = () => {
    const startedFromView = viewRevision.current;
    const editor = editorRef.current;
    let pressedOutsideEditor = false;
    let canUseBodyFallback =
      document.activeElement === document.body || Boolean(editor?.contains(document.activeElement));
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof Node && !editor?.contains(event.target)) {
        canUseBodyFallback = false;
      }
    };
    const onFocusOut = (event: FocusEvent) => {
      const control = event.target;
      if (
        control instanceof HTMLElement &&
        // React clears the editor ref before removal can emit a native focusout.
        editorRef.current === editor &&
        editor?.contains(control) &&
        control.isConnected &&
        !control.closest('[hidden]') &&
        !control.matches(':disabled') &&
        (event.relatedTarget === null || event.relatedTarget === document.body)
      ) {
        canUseBodyFallback = false;
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (editor && !event.composedPath().includes(editor)) pressedOutsideEditor = true;
    };
    // Relinquishing a usable control can leave focus on the body without a focusin.
    // Hiding or disabling a control during the write can also trigger a browser blur.
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return {
      canHandoff: () =>
        !suspended.current &&
        !pressedOutsideEditor &&
        startedFromView === viewRevision.current &&
        (editor?.contains(document.activeElement) ||
          (canUseBodyFallback && document.activeElement === document.body)),
      stop: () => {
        document.removeEventListener('focusin', onFocusIn, true);
        document.removeEventListener('focusout', onFocusOut, true);
        document.removeEventListener('pointerdown', onPointerDown, true);
      },
    };
  };

  const runSave = async (action: (row: PersonalImportRow) => Promise<void>, success: string) => {
    if (!active.current || suspended.current || writing.current) return;
    if (!canMutate || draftIssues.length) {
      setFormError(draftIssues[0]?.message || '請先確認行程內容。');
      return;
    }
    const ticket = ++requestId.current;
    const scoped = { ...scope };
    const savedFromView = viewRevision.current;
    const savedDate = draft.date;
    const savedMonth = savedDate.slice(0, 7);
    const monthList = calendarView === 'list' && !selectedDate;
    const writeFocus = trackWriteFocus();
    let focusQueued = false;
    writing.current = true;
    setSaving(true);
    setFormError('');
    setNotice('');
    try {
      const row = personalEventRowFromDraft(draft, scoped.schoolId, baseline);
      const followSavedDate =
        !baseline ||
        (monthList
          ? monthEvents.some((event) => event.id === baseline.id) &&
            filterPersonalEvents([row], month).length === 0
          : savedDate !== baseline.date);
      await action(row);
      if (!active.current || ticket !== requestId.current || !isActiveScope(scoped)) return;
      if (savedFromView === viewRevision.current) {
        if (followSavedDate) {
          // A newer navigation can run before this update or replace it in the same batch.
          setNavigation((current) =>
            current.revision === savedFromView
              ? { ...current, month: savedMonth, selectedDate: savedDate }
              : current,
          );
        }
        pendingWriteFocus.current?.stop();
        pendingWriteFocus.current = {
          ...writeFocus,
          target: followSavedDate || selectedDate ? 'saved' : 'return',
        };
        focusQueued = true;
      }
      setInitialDraft(null);
      setNotice(success);
      setMode('idle');
      setBaseline(null);
      setSelectedId(null);
      setDraft(emptyPersonalEventDraft());
    } catch (error) {
      if (!active.current || ticket !== requestId.current || !isActiveScope(scoped)) return;
      setFormError(personalEventSaveError(error));
    } finally {
      if (!focusQueued) writeFocus.stop();
      if (active.current && ticket === requestId.current) {
        writing.current = false;
        setSaving(false);
      }
    }
  };

  const saveCreate = () => {
    const scoped = { ...scope };
    void runSave(
      async (row) => {
        await savePersonalImportBatch(
          scoped,
          [row],
          () => isActiveScope(scoped) && !suspended.current,
        );
      },
      personalImportSavedNotice(1, ledger.syncEnabled),
    );
  };

  const saveEdit = () => {
    if (!baseline) return;
    const scoped = { ...scope };
    const original = baseline;
    void runSave(async (row) => {
      await changePersonalImport(
        scoped,
        original,
        row,
        () => isActiveScope(scoped) && !suspended.current,
      );
    }, '個人行程已更新。');
  };

  const removeSelected = () => {
    if (!baseline || !canMutate || suspended.current || writing.current) return;
    if (!window.confirm(`確定刪除「${baseline.title}」？刪除後無法復原。`)) return;
    const ticket = ++requestId.current;
    const scoped = { ...scope };
    const original = baseline;
    const writeFocus = trackWriteFocus();
    let focusQueued = false;
    writing.current = true;
    setSaving(true);
    setFormError('');
    setNotice('');
    void changePersonalImport(
      scoped,
      original,
      null,
      () => isActiveScope(scoped) && !suspended.current,
    )
      .then(() => {
        if (!active.current || ticket !== requestId.current || !isActiveScope(scoped)) return;
        pendingWriteFocus.current?.stop();
        pendingWriteFocus.current = { ...writeFocus, target: 'return' };
        focusQueued = true;
        setInitialDraft(null);
        setNotice('已刪除這筆個人行程。');
        setMode('idle');
        setBaseline(null);
        setSelectedId(null);
        setDraft(emptyPersonalEventDraft());
      })
      .catch((error) => {
        if (!active.current || ticket !== requestId.current || !isActiveScope(scoped)) return;
        setFormError(personalEventSaveError(error));
      })
      .finally(() => {
        if (!focusQueued) writeFocus.stop();
        if (active.current && ticket === requestId.current) {
          writing.current = false;
          setSaving(false);
        }
      });
  };

  const exportRecords = (target: PersonalImportRecord[], filename: string) => {
    if (!ledger.ready || suspended.current || !active.current) return;
    setExportNotice('');
    try {
      const result = buildPersonalEventsCalendar(target, {
        calendarName: `${context.schoolName} 個人行程`,
      });
      if (!result.eventCount) {
        setExportNotice('目前沒有可匯出的行程。');
        return;
      }
      downloadIcs(result.content, filename);
      setExportNotice(personalEventExportNotice(result.eventCount));
    } catch (error) {
      setExportNotice(personalEventSaveError(error));
    }
  };

  /** Always exports the visible month/list filter — never a stale edit selection. */
  const exportCurrentList = () =>
    exportRecords(filterPersonalEvents(ledger.records, month), 'campus-one-personal-events.ics');

  const exportSelectedOnly = () => {
    if (!baseline) return;
    exportRecords(
      ledger.records.filter((row) => row.id === baseline.id && row.kind === 'events'),
      'campus-one-personal-event.ics',
    );
  };

  return (
    <div className={`${styles.root} ${workspaceStyles.root}`}>
      <section className={`${styles.panel} ${workspaceStyles.panel}`} aria-label="個人行程工作區">
        <div className={`${styles.heading} ${workspaceStyles.heading}`}>
          <div>
            <p className={workspaceStyles.eyebrow}>{context.schoolName}</p>
            <h2>行程與安排</h2>
          </div>
          <div className={styles.actions}>
            <button
              ref={createButtonRef}
              type="button"
              className="btn primary"
              disabled={!canMutate}
              onClick={(event) => openCreate(event.currentTarget)}
            >
              新增行程
            </button>
            <button
              type="button"
              className="btn"
              disabled={!ledger.ready}
              onClick={exportCurrentList}
            >
              匯出所選月份
            </button>
          </div>
        </div>
        <details className={`${styles.source} ${workspaceStyles.storage}`}>
          <summary>儲存與匯入說明</summary>
          <p className={styles.note}>
            這裡是 {context.schoolName}{' '}
            的個人行程，並與手機版一樣顯示已加入課程的作業截止。個人行程不是學校正式紀錄。
            {ledger.ready &&
              (ledger.syncEnabled
                ? personalEventPersistenceCopy(true)
                : '裝置同步尚未開啟。在此頁新增、編輯或刪除的行程會先保留於這台裝置；先前已存入帳號的資料仍以帳號紀錄為準。')}
          </p>
          <p className={styles.note}>
            從檔案匯入或匯出行事曆檔，只是整理自己的安排，不會完成報名，也不會自動設定系統提醒。{' '}
            <Link href={importHref}>從截圖或檔案匯入</Link>
          </p>
        </details>
        {exportNotice && <p role="status">{exportNotice}</p>}
        {!paused && ledger.ready && requestedEventId && (
          <p role="status">
            {linkedEvent
              ? `已定位到「${linkedEvent.title}」。`
              : '在目前帳號與校園的個人行事曆找不到這筆行程；它可能尚未同步或已移除。'}
          </p>
        )}
        <div className={workspaceStyles.toolbar}>
          <CalendarDateField
            className={workspaceStyles.monthField}
            label="查看月份"
            type="month"
            value={month}
            onChange={(value) => {
              if (isCalendarMonth(value)) changeMonth(value);
            }}
          />
          <div className={workspaceStyles.monthNavigation} role="group" aria-label="切換月份">
            <button
              type="button"
              className="btn"
              onClick={() => changeMonth(shiftCalendarMonth(month, -1))}
            >
              上一月
            </button>
            <button type="button" className="btn" onClick={goToday}>
              回今天
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => changeMonth(shiftCalendarMonth(month, 1))}
            >
              下一月
            </button>
          </div>
          <div className={workspaceStyles.views} role="group" aria-label="檢視方式">
            <button
              type="button"
              className="btn"
              aria-pressed={calendarView === 'month'}
              onClick={() => {
                cancelLinkedFocus();
                navigate({ month, selectedDate, calendarView: 'month' });
              }}
            >
              月格
            </button>
            <button
              type="button"
              className="btn"
              aria-pressed={calendarView === 'list'}
              onClick={showMonthList}
            >
              列表
            </button>
          </div>
        </div>
        {!paused && ledger.ready && !ledger.error && calendarView === 'month' && (
          <MonthCalendar
            records={monthEvents}
            month={month}
            selectedDate={selectedDate}
            dateSelectionRevision={dateSelectionRevision}
            workspaceBoundary={workspaceBoundary}
            onDate={selectMonthDay}
            onMonthChange={changeMonth}
            onEdit={openEdit}
            disabled={!canMutate}
          />
        )}
        {ledger.error && (
          <p role="alert">
            {ledger.error} 讀取失敗時不會清空或覆寫現有資料；請稍後重試，暫時無法新增或刪除。
          </p>
        )}
        {notice && <p role="status">{notice}</p>}

        {(mode === 'create' || mode === 'edit') && (
          <section
            ref={editorRef}
            className={workspaceStyles.editor}
            aria-label={mode === 'create' ? '新增行程' : '編輯行程'}
            aria-busy={saving || undefined}
          >
            <h3>{mode === 'create' ? '新增行程' : `編輯 ${baseline?.title || '行程'}`}</h3>
            <EventFormFields
              draft={draft}
              titleRef={titleRef}
              disabled={saving || paused}
              onChange={(next) => {
                if (!suspended.current && !writing.current) setDraft(next);
              }}
            />
            {draftIssues.length > 0 &&
              (mode === 'edit' || JSON.stringify(draft) !== JSON.stringify(initialDraft)) && (
                <ul className={styles.issues}>
                  {draftIssues.map((issue) => (
                    <li key={`${issue.code}-${issue.field}`}>{issue.message}</li>
                  ))}
                </ul>
              )}
            {formError && (
              <p id={formErrorId} role="alert">
                {formError}
              </p>
            )}
            <div className={styles.actions}>
              {mode === 'create' ? (
                <button
                  type="button"
                  className="btn primary"
                  disabled={paused || !ledger.ready || draftIssues.length > 0}
                  aria-disabled={saving || undefined}
                  aria-describedby={formError ? formErrorId : undefined}
                  onClick={saveCreate}
                >
                  {saving ? '儲存中…' : '儲存行程'}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={paused || !ledger.ready || draftIssues.length > 0}
                    aria-disabled={saving || undefined}
                    aria-describedby={formError ? formErrorId : undefined}
                    onClick={saveEdit}
                  >
                    {saving ? '儲存中…' : '儲存修改'}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={paused || !ledger.ready}
                    aria-disabled={saving || undefined}
                    aria-describedby={formError ? formErrorId : undefined}
                    onClick={removeSelected}
                  >
                    刪除這筆
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={!ledger.ready}
                    onClick={exportSelectedOnly}
                  >
                    匯出這筆
                  </button>
                </>
              )}
              <button type="button" className="btn" disabled={saving} onClick={cancelForm}>
                取消
              </button>
            </div>
          </section>
        )}

        <div ref={monthAgendaRef} role="region" aria-label="行程明細" tabIndex={-1}>
          {selectedDate && (
            <div className={workspaceStyles.daySummary} ref={daySummaryRef}>
              <div>
                <h3 ref={dayHeadingRef} tabIndex={-1}>
                  {selectedDate} 的行程
                </h3>
                {ledger.ready && (
                  <p>{events.length ? `${events.length} 筆個人行程` : '尚無個人行程'}</p>
                )}
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  pendingFocus.current = 'monthList';
                  showMonthList();
                }}
              >
                查看整月列表
              </button>
            </div>
          )}
          {paused || ledger.loading ? (
            <p role="status">正在讀取行程…</p>
          ) : ledger.error ? null : !events.length ? (
            <p className={styles.empty}>
              {selectedDate ? '按「新增行程」即可安排這一天。' : (
                <>
                  這個月還沒有行程。按「新增行程」直接建立，或<Link href={importHref}>從截圖或檔案匯入</Link>。
                </>
              )}
            </p>
          ) : calendarView === 'list' || selectedDate ? (
            <ul
              ref={attachMonthList}
              tabIndex={-1}
              className={`${styles.saved} ${workspaceStyles.agenda}`}
              aria-label="個人行程列表"
            >
              {events.map((event) => (
                <li
                  key={event.id}
                  ref={event.id === requestedEventId ? linkedEventElement : undefined}
                  tabIndex={event.id === requestedEventId ? -1 : undefined}
                  aria-current={event.id === requestedEventId ? 'true' : undefined}
                >
                  <div>
                    <time dateTime={event.date}>
                      {event.date}
                      {event.endDate && event.endDate !== event.date
                        ? ` 至 ${event.endDate}${event.allDay ? '（不含結束日）' : ''}`
                        : ''}
                    </time>
                    <h3>{event.title}</h3>
                    <p>
                      {event.allDay ? '全天' : `${event.startTime}–${event.endTime}`} ·{' '}
                      {event.location || '地點未填'}
                    </p>
                    <small>{personalEventSourceLabel(event)}</small>
                  </div>
                  <button
                    type="button"
                    className="btn"
                    disabled={!ledger.ready || saving}
                    aria-pressed={selectedId === event.id && mode === 'edit'}
                    onClick={(click) => openEdit(event, click.currentTarget)}
                  >
                    編輯
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </section>

      <section
        className={`${styles.panel} ${workspaceStyles.panel}`}
        aria-labelledby="calendar-due-title"
        data-testid="calendar-due"
      >
        <div className={styles.heading}>
          <h2 id="calendar-due-title">{CALENDAR_DUE_TITLE}</h2>
          <Link className="btn" href={todayHref}>
            回今天看期限
          </Link>
        </div>
        {tronClassEnabled && <TronClassCalendarSource coursework={tronClass}
          undated={tronClassUndated} />}
        {scope.schoolId === 'pu' && !nuniAccountId && user?.uid && (
          <p className={styles.note}>此頁目前顯示校園 LMS／匯入的期限；玩課雲期限需以 nuni 帳號連接後讀取。{' '}
            <Link href="/tronclass?campus=pu">前往玩課雲課程</Link>
          </p>
        )}
        {!signedIn && !authLoading && !nuniLoading ? (
          <p className={styles.empty}>
            {CALENDAR_DUE_UNSIGNED} <Link href={todayHref}>前往今天</Link>
          </p>
        ) : dueStatus === 'loading' ? (
          <p role="status">正在讀取課程期限…</p>
        ) : dueStatus === 'partial' || dueStatus === 'error' ? (
          <>
            <p className={styles.empty} role="alert">
              {dueStatus === 'error'
                ? CALENDAR_DUE_LOAD_ERROR
                : `${currentDues?.unavailable.join('、')}的期限尚未全部載入。`}
            </p>
            <button type="button" className="btn" onClick={() => setDueRetry((n) => n + 1)}>
              重新讀取期限
            </button>
          </>
        ) : visibleDues.length === 0 && tronClassComplete ? (
          <p className={styles.empty}>
            {tronClassCoverage.hasTeaching
              ? selectedDate ? '這天沒有已確認的個人作業或測驗截止。' : '這段期間沒有已確認的個人作業或測驗截止。'
              : selectedDate ? CALENDAR_DUE_EMPTY_DAY : CALENDAR_DUE_EMPTY}{' '}
            <Link href={todayHref}>回今天</Link>
          </p>
        ) : null}
        {signedIn && visibleDues.length > 0 && (
          <ul className={styles.saved} data-testid="calendar-due-list">
            {visibleDues.map((item) => (
              <li key={`${item.source}:${item.id}`}>
                <div>
                  <time
                    dateTime={item.dueTime ? `${item.dueDate}T${item.dueTime}+08:00` : item.dueDate}
                  >
                    {item.dueDate}
                    {item.dueTime && ` ${item.dueTime}（台灣時間）`}
                  </time>
                  <h3>{item.title}</h3>
                  <p>
                    {item.courseName} · {item.kind === 'quiz' ? '測驗' : '作業'} · {item.sourceLabel}
                  </p>
                  {item.submissionStatus && <p>{item.submissionStatus === 'submitted'
                    ? '已繳交' : item.submissionStatus === 'pending' ? '尚未繳交' : '繳交狀態待確認'}</p>}
                </div>
                <Link className="btn primary" href={item.href}
                  aria-label={item.source === 'tronclass' ? `查看作業：${item.title}` : undefined}>
                  {item.kind === 'quiz' ? '查看測驗' : '查看作業'}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
