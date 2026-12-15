'use client';

import { PersonalCalendarExport } from './PersonalCalendarExport';
import { withClassExceptions } from '@campus/shared';
import { ClassExceptions } from './ClassExceptions';
import { manualClassRecords } from '@campus/shared';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTronClassConnectEnabled } from '@/components/TronClassConnectProvider';
import { usePersonalImportScope, usePersonalImports } from '@/lib/usePersonalImports';
import { useSchoolTimetable } from '@/lib/useSchoolTimetable';
import { writeSchoolTimetableToPersonal } from '@/lib/puTimetableAutoWrite';
import type { PuLoginImportSummary } from '@/lib/puTimetable';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import { automaticSchoolCourseId, isAutomaticSchoolTimetableRecord, mergeSchoolTimetableRecords } from '@/lib/schoolTimetableRecords';
import { schoolCourseHref } from '@/lib/schoolCourseRoutes';
import { currentTimetableTermKey } from '@campus/shared/src/todayPriority';
import {
  periodCount,
  periodProfileForSchool,
  personalTimetableTerms,
  samePersonalCourse,
  SchedulePlanner,
  studySlots,
  WEEKDAY_LABELS,
  cleanCourse,
  cleanMeta,
  meetupLabel,
  meetupStartOptions,
  meetupWindowLabel,
  meetupWindows,
  minutesLabel,
  type MeetupWindow,
  findCourseConflicts,
  type PersonalCourse,
  type PlannerFriend,
  shareCopiedCopy,
} from '@campus/shared';
import { useAuth } from '@/components/AuthGuard';
import { SignInPrompt, useTronClassSignIn } from '@/components/TronClassSignedIn';
import styles from '@/components/academic/academic.module.css';
import {
  createMeetup,
  createServerShare,
  listMyMeetups,
  respondMeetup,
  loadFriendTimetable,
  loadPersonalTimetable,
  savePersonalTimetable,
  TIMETABLE_DEVICE_ONLY_STORED_COPY,
  TimetableCloudSaveError,
  type StoredTimetable,
} from '@/lib/timetable/store';
import { isFunctionsUnconfiguredError } from '@/lib/functionsUrl';
import { loginHref } from '@/lib/navigation';
import { useSignInOptions } from '@/lib/signInOptions';
import { listAcceptedFriends } from '@/lib/timetable/friends';
import { Modal } from '@/components/ui/Modal';
import { TIMETABLE_COURSE_WORK_LABEL } from '@/lib/todayScreen';
import { CourseEditor as EditableCourseDialog } from './CourseEditor';
import { TimetableAgenda } from './TimetableAgenda';
import { TimetableGrid, UnscheduledCourses } from './TimetableGrid';
import { validateCourseDraft } from './courseEditorModel';
import { resolveTimetableCourseWorkExit } from './timetableCourseWorkHref';
import { leaveFromClassHref } from './leaveFromClassHref';
import { planningReadiness } from './timetableMovement';
import movement from './timetableMovement.module.css';

export const SHARE_NEEDS_SCHOOL_LOGIN_COPY =
  '登入 TronClass 後就能分享課表連結；目前課表先存在這台瀏覽器。';
export const SHARE_SCHOOL_LOGIN_UNAVAILABLE_COPY =
  '分享課表要用 TronClass 登入，網站的 TronClass 登入還沒開放；課表先存在這台瀏覽器。';

type TimetableView = 'grid' | 'week' | 'day';
// Focus is requested only after a confirmed change and is consumed by the next committed render.
type CommittedFocus = { kind: 'course'; id: string } | { kind: 'add' };
const compactTimetableQuery = '(max-width: 600px)';

function subscribeToCompactLayout(onChange: () => void) {
  const query = window.matchMedia?.(compactTimetableQuery);
  query?.addEventListener?.('change', onChange);
  return () => query?.removeEventListener?.('change', onChange);
}

function compactLayout() {
  return window.matchMedia?.(compactTimetableQuery).matches ?? false;
}

const serverLayout = () => false;
// Stable fallback, so the auto-write effect does not rerun for an absent E campus source.
const NO_SCHOOL_RECORDS: PersonalImportRecord[] = [];

function ShareNeedsSchoolAccountNotice({ schoolId }: { schoolId: string }) {
  const options = useSignInOptions(schoolId, true, 'school');
  // 靜宜的 TronClass 登入也是學校帳號。
  if (options.loading || options.error || !(options.studentId || options.campusAccountLogin)) {
    return <p className={styles.notice}>{SHARE_SCHOOL_LOGIN_UNAVAILABLE_COPY}</p>;
  }
  return (
    <p className={styles.notice}>
      {SHARE_NEEDS_SCHOOL_LOGIN_COPY}{' '}
      <Link href={loginHref(`/timetable?campus=${encodeURIComponent(schoolId)}`)}>
        登入 TronClass
      </Link>
    </p>
  );
}

function FriendTimetableAccessNotice({
  schoolId,
  onViewOwnFree,
  busy,
}: {
  schoolId: string;
  onViewOwnFree?: () => void;
  busy: boolean;
}) {
  const options = useSignInOptions(schoolId, true, 'school');
  const schoolLogin = options.studentId || options.campusAccountLogin;
  const tronClassSignedIn = useTronClassSignIn().linked;
  return (
    <>
      <SignInPrompt headingLevel={3}>
        <p
          className={styles.notice}
          role={options.loading ? 'status' : options.error ? 'alert' : undefined}
        >
          {options.loading
            ? '正在確認 TronClass 登入狀態…'
            : options.error
              ? '暫時無法確認 TronClass 登入方式，自己的課表與空堂仍可使用。'
              : schoolLogin
                ? '登入 TronClass，並與好友互相開放課表後，就能比較共同空堂。'
                : '目前尚未開放 TronClass 登入，暫時無法讀取好友課表。'}
        </p>
      </SignInPrompt>
      <div className={`${styles.toolbar} ${movement.toolbar}`}>
        {tronClassSignedIn ? null : options.error ? (
          <button type="button" className="btn" onClick={options.retry}>
            重新確認
          </button>
        ) : !options.loading && schoolLogin ? (
          <Link
            className="btn"
            href={loginHref(`/timetable?campus=${encodeURIComponent(schoolId)}`)}
          >
            登入查看好友
          </Link>
        ) : null}
        {onViewOwnFree ? (
          <button type="button" className="btn" disabled={busy} onClick={onViewOwnFree}>
            查看自己的空堂
          </button>
        ) : (
          <Link
            className="btn"
            href={`/import?kind=timetable&campus=${encodeURIComponent(schoolId)}`}
          >
            匯入自己的課表
          </Link>
        )}
      </div>
    </>
  );
}

function shareFailureCopy(error: unknown): string {
  if (isFunctionsUnconfiguredError(error)) return '課表分享尚未啟用';
  const message = error instanceof Error ? error.message.trim() : '';
  if (message === 'need-login') return '請先登入再建立分享連結。';
  if (message && /[\u4e00-\u9fff]/.test(message)) return message;
  return '現在產生不了分享連結，登入 TronClass 並連上網路後再試。';
}

/** Strict HH:mm (00:00–23:59); returns minutes past midnight, or null. */
function clockMinutes(value: string | undefined): number | null {
  if (!value || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

/** Known actual clock only when both ends are strict HH:mm and end > start. */
function actualClockLabel(
  startTime: string | undefined,
  endTime: string | undefined,
): string | null {
  const start = clockMinutes(startTime);
  const end = clockMinutes(endTime);
  if (start === null || end === null || end <= start || !startTime || !endTime) return null;
  return `${startTime}–${endTime}`;
}

/** Taipei date (YYYY-MM-DD) of the next occurrence of a weekday (1=Mon … 7=Sun), today included. */
function nextClassDate(day: number): string | undefined {
  if (!Number.isInteger(day) || day < 1 || day > 7) return undefined;
  const taipeiNow = new Date(Date.now() + 28_800_000);
  const ahead = ((day % 7) - taipeiNow.getUTCDay() + 7) % 7;
  return new Date(taipeiNow.getTime() + ahead * 86_400_000).toISOString().slice(0, 10);
}

function joinWithAnd(items: string[]): string {
  return items.length > 1
    ? `${items.slice(0, -1).join('、')}和${items[items.length - 1]}`
    : items[0] ?? '';
}

/** Empty when nothing came in; the existing error and reconnect copy covers that case. */
function loginImportStatusCopy(summary: PuLoginImportSummary): string {
  const saved: string[] = [];
  if (summary.timetable === 'saved') saved.push(`${summary.courseCount} 門課`);
  if (summary.creditAudit === 'saved') saved.push('學分試算');
  if (summary.gradeHistory === 'saved') saved.push('歷年成績');
  if (!saved.length) return '';
  const missing: string[] = [];
  if (summary.timetable !== 'saved')
    missing.push('課表這次沒讀到，按「重新讀取校方課表」就能再試一次，不用重新登入。');
  if (summary.gradeHistory !== 'saved')
    missing.push('歷年成績這次沒讀到，到成績頁按「更新資料」就能再讀一次，不用重新登入。');
  if (summary.creditAudit !== 'saved')
    missing.push('學分試算這次沒讀到，到學分試算頁按更新就能再讀一次，不用重新登入。');
  // Only the course count is spaced; Chinese items follow 已帶入 directly.
  const intro = `已帶入${summary.timetable === 'saved' ? ' ' : ''}${joinWithAnd(saved)}`;
  return missing.length ? `${intro}。${missing.join('')}` : intro;
}

export function PersonalTimetable() {
  const context = usePersonalImportScope();
  const { user } = useAuth();
  if (context.loading) return <p role="status">正在確認課表…</p>;
  if (context.scope.schoolId === 'personal')
    return <p role="status">請先選擇一所學校，再查看或編輯這所學校的課表。</p>;
  return (
    <TimetableWorkspace
      key={JSON.stringify([context.scopeKey, user?.uid ?? null])}
      schoolId={context.scope.schoolId}
    />
  );
}

function TimetableWorkspace({ schoolId }: { schoolId: string }) {
  const hasTronClass = useTronClassConnectEnabled();
  const schoolTimetable = useSchoolTimetable(schoolId);
  // Older-shaped mocks may omit the E campus details and the login summary.
  const school: Omit<typeof schoolTimetable, 'ecampus' | 'loginImport'> &
    Partial<Pick<typeof schoolTimetable, 'ecampus' | 'loginImport'>> = schoolTimetable;
  const emptyTitle = hasTronClass ? '新增個人課表' : '還沒有課表';
  const periodProfile = periodProfileForSchool(schoolId);
  const periodTotal = periodProfile ? periodCount(periodProfile) : 0;
  const { user } = useAuth();
  const [timetable, setTimetable] = useState<StoredTimetable | null>(null);
  const compact = useSyncExternalStore(subscribeToCompactLayout, compactLayout, serverLayout);
  const [selectedView, setView] = useState<TimetableView | null>(null);
  const view = selectedView ?? (compact ? 'week' : 'grid');
  const importHref = `/import?kind=timetable&campus=${encodeURIComponent(schoolId)}`;
  const [day, setDay] = useState(() => {
    const today = new Date(Date.now() + 28_800_000).getUTCDay();
    return today || 7;
  });
  const [editing, setEditing] = useState<PersonalCourse | null>(null);
  const [courseAction, setCourseAction] = useState<PersonalCourse | null>(null);
  const [courseActionRevision, setCourseActionRevision] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const savingRef = useRef(false);
  const activeRef = useRef(false);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const addCourseRef = useRef<HTMLButtonElement>(null);
  const focusAfterCommit = useRef<CommittedFocus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [shareBusy, setShareBusy] = useState(false);
  const sharingRef = useRef(false);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);
  const editorOpen = editing !== null;
  // Wait for the editor to release focus and the saved course to become interactive.
  // A save may commit the new course and close the editor in separate renders.
  // Layout timing is required: modal cleanup restores the empty-state opener (or
  // body once it unmounts) before a passive effect would run.
  useLayoutEffect(() => {
    const request = focusAfterCommit.current;
    if (editorOpen || busy || !request) return;
    if (!activeRef.current) {
      focusAfterCommit.current = null;
      return;
    }
    let target: HTMLElement | undefined;
    switch (request.kind) {
      case 'course':
        target = Array.from(
          workspaceRef.current?.querySelectorAll<HTMLElement>('[data-course-focus-id]') ?? [],
        ).find((element) => element.dataset.courseFocusId === request.id);
        break;
      case 'add':
        target = addCourseRef.current ?? undefined;
        break;
      default: {
        const _exhaustive: never = request;
        return _exhaustive;
      }
    }
    if (!target?.isConnected) return;
    focusAfterCommit.current = null;
    target.focus();
  }, [editorOpen, busy, timetable, view, day]);
  const [notice, setNotice] = useState('');
  const [planResult, setPlanResult] = useState<{ title: string; lines: string[] } | null>(null);
  const planningPanel = useRef<HTMLElement>(null);
  const [studyDay, setStudyDay] = useState(() => {
    const today = new Date(Date.now() + 28_800_000).getUTCDay();
    return today || 7;
  });
  const [studyHours, setStudyHours] = useState(2);
  const [friends, setFriends] = useState<Array<PlannerFriend & { username?: string }>>([]);
  const [selectedFriend, setSelectedFriend] = useState<string | null>(null);
  const [meetupBusy, setMeetupBusy] = useState(false);
  const [shareResult, setShareResult] = useState<{ key: string; url: string } | null>(null);

  const uid = user?.uid || null;
  const router = useRouter();
  const importScope = usePersonalImportScope();
  const imported = usePersonalImports(importScope.scope, !importScope.loading);
  const timetableRecords = mergeSchoolTimetableRecords(imported.records, schoolTimetable.records);
  const ecampusRecords = school.ecampus?.records ?? NO_SCHOOL_RECORDS;
  const ecampusRevision = school.ecampus?.revision;
  const ecampusFetchedAt = school.ecampus?.fetchedAt;
  const ecampusRecordsRef = useRef(ecampusRecords);
  useEffect(() => {
    ecampusRecordsRef.current = ecampusRecords;
  }, [ecampusRecords]);
  const importOwner = importScope.scope.owner;
  const importSchoolId = importScope.scope.schoolId;
  const autoWriteReady =
    schoolId === 'pu' &&
    importSchoolId === schoolId &&
    !importScope.loading &&
    importOwner !== 'guest' &&
    imported.ready &&
    !!ecampusRevision &&
    ecampusRecords.length > 0;
  const [autoWrite, setAutoWrite] = useState<{ revision: string; added: number } | null>(null);
  const autoWrittenRevision = useRef<string | null>(null);
  // Each school revision is written once. The writer also remembers it per scope,
  // so a course the user deleted is not added back until the school revision changes.
  // A failed write leaves the revision open, so the next update tries again.
  useEffect(() => {
    if (!autoWriteReady || !ecampusRevision || autoWrittenRevision.current === ecampusRevision) return;
    const controller = new AbortController();
    void writeSchoolTimetableToPersonal(
      { owner: importOwner, schoolId: importSchoolId },
      ecampusRecordsRef.current,
      { revision: ecampusRevision, signal: controller.signal },
    ).then((result) => {
      if (controller.signal.aborted || !activeRef.current || !result) return;
      autoWrittenRevision.current = ecampusRevision;
      setAutoWrite({ revision: ecampusRevision, added: result.added });
    });
    return () => controller.abort();
  }, [autoWriteReady, ecampusRevision, ecampusFetchedAt, importOwner, importSchoolId]);
  const loginImport = schoolId === 'pu' ? school.loginImport ?? null : null;
  const loginImportStatus = loginImport ? loginImportStatusCopy(loginImport.summary) : '';
  const autoWriteStatus =
    autoWrite && autoWrite.revision === ecampusRevision && autoWrite.added > 0
      ? `已把 ${autoWrite.added} 門課加進你的課表，之後可以自己修改。`
      : '';
  const [importTerm, setImportTerm] = useState(() =>
    typeof window === 'undefined'
      ? ''
      : new URLSearchParams(window.location.search).get('term') || '',
  );
  const terms = personalTimetableTerms(timetableRecords, schoolId);
  const activeTerm =
    importTerm === 'manual'
      ? 'manual'
      : terms.some((term) => term.key === importTerm)
        ? importTerm
        : (schoolTimetable.records.length ? currentTimetableTermKey(timetableRecords, schoolId, new Date()) : undefined)
          || terms[0]?.key || '';
  const importedCourses: PersonalCourse[] = timetableRecords
    .filter(
      (row) =>
        row.kind === 'timetable' &&
        row.schoolId === schoolId &&
        `${row.academicYear}|${row.semester}` === activeTerm &&
        row.date === undefined &&
        row.dayOfWeek &&
        row.dayOfWeek <= 7 &&
        row.startPeriod &&
        row.endPeriod,
    )
    .map((row) =>
      cleanCourse({
        id: `import:${row.id}`,
        name: row.title,
        day: row.dayOfWeek,
        start: row.startPeriod,
        end: row.endPeriod,
        teacher: row.teacher,
        room: row.location,
      }),
    );
  const legacyTerm =
    timetable?.meta.year && timetable.meta.semester
      ? `${timetable.meta.year}|${timetable.meta.semester}`
      : '';
  const legacyCourses =
    !terms.length || activeTerm === 'manual' || legacyTerm === activeTerm ||
      (!legacyTerm && schoolTimetable.records.length > 0)
      ? timetable?.courses || []
      : [];
  const visibleCourses = [
    ...legacyCourses,
    ...importedCourses.filter(
      (course) => !legacyCourses.some((manual) => samePersonalCourse(manual, course)),
    ),
  ];
  const missingImportTimes = timetableRecords.filter(
    (row) =>
      row.kind === 'timetable' &&
      row.schoolId === schoolId &&
      `${row.academicYear}|${row.semester}` === activeTerm &&
      !importedCourses.some((course) => course.id === `import:${row.id}`),
  );
  const hasOnlyListedMeetings = visibleCourses.length === 0 && missingImportTimes.length > 0;
  const emptySchoolSchedule = schoolTimetable.emptySchedule && activeTerm !== 'manual' &&
    visibleCourses.length === 0 && missingImportTimes.length === 0;
  const clockForCourse = (course: PersonalCourse) => {
    const record = timetableRecords.find(row => `import:${row.id}` === course.id);
    return record && actualClockLabel(record.startTime, record.endTime)
      ? { start: record.startTime!, end: record.endTime! }
      : undefined;
  };
  const visibleCourseAction = courseAction && isAutomaticSchoolTimetableRecord(courseAction.id.replace(/^import:/, ''))
    ? courseActionRevision === schoolTimetable.revision
      ? importedCourses.find(course => course.id === courseAction.id) ?? null
      : null
    : courseAction;
  const selectedTerm = terms.find((term) => term.key === activeTerm);
  const shareMeta = selectedTerm
    ? cleanMeta({
        ...(legacyTerm === activeTerm ? timetable?.meta : {}),
        school: importScope.schoolName,
        year: selectedTerm.academicYear,
        semester: selectedTerm.semester,
        title: selectedTerm.academicYear && selectedTerm.semester
          ? `${selectedTerm.academicYear} 學年度第 ${selectedTerm.semester} 學期課表`
          : '課表（學期未確認）',
      })
    : (timetable?.meta ?? cleanMeta());
  const shareCourses = [
    ...visibleCourses,
    ...missingImportTimes.map((row) =>
      cleanCourse({
        id: `import:${row.id}`,
        name: row.title,
        day: 0,
        teacher: row.teacher,
        room: row.location,
      }),
    ),
  ];
  const shareViewKey = JSON.stringify([activeTerm, shareCourses, shareMeta, schoolTimetable.revision]);
  const shareViewRef = useRef(shareViewKey);
  useEffect(() => {
    shareViewRef.current = shareViewKey;
  }, [shareViewKey]);
  const shareUrl = shareResult?.key === shareViewKey ? shareResult.url : '';
  const savesToManual = terms.length > 0 && activeTerm !== 'manual' && legacyTerm !== activeTerm;
  // Unscheduled imported rows cannot be treated as free time.
  const planningCourses = [
    ...visibleCourses,
    ...missingImportTimes.map((row) =>
      cleanCourse({ id: `unplaced-import:${row.id}`, name: row.title, day: 0 }),
    ),
  ];
  const planning = schoolTimetable.loading || schoolTimetable.error
    ? { ready: false, message: schoolTimetable.error || '正在讀取校方課表…' }
    : planningReadiness(planningCourses, periodTotal, WEEKDAY_LABELS.length);
  const courseWorkHrefFor = (course: PersonalCourse) => {
    const importId = course.id.startsWith('import:') ? course.id.slice('import:'.length) : '';
    const importedRow = importId
      ? timetableRecords.find((row) => row.id === importId)
      : undefined;
    const schoolCourseId = importedRow ? automaticSchoolCourseId(importedRow.id) : null;
    if (schoolCourseId) return schoolCourseHref(schoolCourseId, { revision: schoolTimetable.revision });
    return resolveTimetableCourseWorkExit({
      linkedCourseId: importedRow?.linkedCourseId,
      courseName: course.name,
      courseCode: importedRow?.courseCode,
    });
  };
  const leaveHrefFor = (course: PersonalCourse) => {
    const importId = course.id.startsWith('import:') ? course.id.slice('import:'.length) : '';
    const importedRow = importId
      ? timetableRecords.find((row) => row.id === importId)
      : undefined;
    return leaveFromClassHref({
      courseId: course.id,
      courseName: course.name,
      courseCode: importedRow?.courseCode,
      date: nextClassDate(course.day),
    });
  };
  const savedEditingCourse = editing
    ? timetable?.courses.find((course) => course.id === editing.id)
    : undefined;
  // Discarding an edit opens the saved course, even if its draft name was changed or cleared.
  // A new course has no saved identity yet and keeps its draft-based search entry.
  const editingCourseWorkSource = savedEditingCourse ?? editing;
  const editingCourseWorkHref = editingCourseWorkSource?.name.trim()
    ? courseWorkHrefFor(editingCourseWorkSource)
    : undefined;
  const openCourse = (course: PersonalCourse) => {
    if (busy || savingRef.current) return;
    // Imported rows: choose between import editor and the course-work shell.
    if (course.id.startsWith('import:')) {
      setNotice('');
      setCourseAction({ ...course });
      setCourseActionRevision(schoolTimetable.revision);
      return;
    }
    setCourseAction(null);
    setNotice('');
    setEditing({ ...course });
  };
  const beginImportEdit = () => {
    setCourseAction(null);
    router.push(importHref);
  };
  const planner = periodProfile
    ? new SchedulePlanner(visibleCourses, friends, selectedFriend, periodProfile)
    : null;

  const refresh = useCallback(async () => {
    try {
      const next = await loadPersonalTimetable(uid, schoolId, importScope.scope.owner);
      if (activeRef.current) {
        setTimetable(next);
        setLoadError('');
      }
    } catch {
      if (activeRef.current) setLoadError('目前無法讀取課表，請保留本機資料並重新讀取。');
    }
  }, [uid, schoolId, importScope.scope.owner]);

  useEffect(() => {
    void refresh();
  }, [refresh, loadAttempt]);

  useEffect(() => {
    let current = true;
    if (!uid) {
      setFriends([]);
      return;
    }
    void listAcceptedFriends(schoolId, uid)
      .then(async (rows) => {
        const loaded: Array<PlannerFriend & { username?: string }> = [];
        for (const row of rows) {
          const theirs = await loadFriendTimetable(row.uid, schoolId).catch(() => null);
          loaded.push({
            id: row.uid,
            name: row.name || '好友',
            courses: theirs?.schoolId === schoolId ? theirs.courses : [],
          });
        }
        if (!current) return;
        setFriends(loaded);
        const wanted = new URLSearchParams(window.location.search).get('friend');
        if (wanted && loaded.some((friend) => friend.id === wanted)) setSelectedFriend(wanted);
      })
      .catch(() => {
        if (current) setFriends([]);
      });
    return () => {
      current = false;
    };
  }, [uid, schoolId]);

  // 別人約我、還沒回覆的邀約，在課表頁也看得到
  const [invites, setInvites] = useState<
    Array<{
      id: string;
      creatorUid: string;
      kind: 'meal' | 'study';
      day: number;
      startMinute?: number;
      startPeriod?: number;
      endPeriod?: number;
    }>
  >([]);
  const loadInvites = useCallback(async () => {
    const rows = uid
      ? ((await listMyMeetups(schoolId, uid).catch(() => [])) as Array<Record<string, unknown>>)
      : [];
    setInvites(
      rows.filter(
        (row) => row.inviteeUid === uid && row.status === 'pending',
      ) as unknown as typeof invites,
    );
  }, [uid, schoolId]);
  useEffect(() => {
    void Promise.resolve().then(loadInvites);
  }, [loadInvites]);
  const answerInvite = async (id: string, status: 'accepted' | 'declined') => {
    try {
      await respondMeetup(id, status);
      setNotice(status === 'accepted' ? '已答應，對方會看到。' : '已婉拒。');
    } catch {
      setNotice('這次沒有回覆成功，請稍後再試。');
    }
    await loadInvites();
  };

  const persist = async (
    next: StoredTimetable,
    message: string,
    options?: { deviceOnly?: boolean },
  ): Promise<boolean> => {
    if (savingRef.current || !activeRef.current) return false;
    savingRef.current = true;
    setBusy(true);
    try {
      const result = await savePersonalTimetable(
        uid,
        { ...next, schoolId },
        importScope.scope.owner,
      );
      if (!activeRef.current) return false;
      setTimetable({ ...next, schoolId });
      setPlanResult(null);
      setShareResult(null);
      setNotice(
        options?.deviceOnly
          ? TIMETABLE_DEVICE_ONLY_STORED_COPY
          : result.stored === 'local' && next.shareWithFriends !== timetable?.shareWithFriends
            ? '已儲存於這台裝置，但好友可見狀態仍以雲端資料為準。'
            : result.stored === 'local'
              ? TIMETABLE_DEVICE_ONLY_STORED_COPY
              : message,
      );
      return true;
    } catch (error) {
      if (activeRef.current && error instanceof TimetableCloudSaveError) {
        setTimetable({ ...next, schoolId });
        setPlanResult(null);
        setShareResult(null);
        setNotice('已儲存於這台裝置，但雲端同步沒有成功；好友目前看到的仍是原先版本。');
        return true;
      }
      if (activeRef.current) setNotice('無法確認儲存結果，原編輯內容保留。請確認課表後再重試。');
      return false;
    } finally {
      savingRef.current = false;
      if (activeRef.current) setBusy(false);
    }
  };

  if (loadError) {
    return (
      <section className={styles.panel} aria-label="課表讀取失敗">
        <p role="alert">{loadError}</p>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setLoadError('');
            setLoadAttempt((count) => count + 1);
          }}
        >
          重新讀取課表
        </button>
      </section>
    );
  }
  if (!timetable) {
    return (
      <p className={styles.notice} role="status">
        正在讀取你的課表…
      </p>
    );
  }

  if (!periodProfile) {
    return (
      <section className={styles.panel} aria-label="個人課表">
        <p role="status" className={styles.notice}>
          尚未取得這所學校的節次時間，暫不提供空堂與邀約。課程保留原始節次；可在個人紀錄填寫實際時間。
        </p>
        {imported.error && <p role="alert">{imported.error}</p>}
        {terms.length > 0 && (
          <label className={styles.field}>
            {schoolTimetable.records.length ? '顯示學期' : '顯示自行匯入的學期'}
            <select value={activeTerm} onChange={(event) => setImportTerm(event.target.value)}>
              <option value="manual">原本的手動課表</option>
              {terms.map((term) => (
                <option key={term.key} value={term.key}>
                  {term.academicYear && term.semester
                    ? `${term.academicYear} 學年度 ${term.semester} 學期`
                    : '學期未確認'}
                </option>
              ))}
            </select>
          </label>
        )}
        <p>自行匯入 {importedCourses.length + missingImportTimes.length} 筆</p>
        <ul className={styles.list}>
          {visibleCourses.map((course) => {
            const importId = course.id.startsWith('import:')
              ? course.id.slice('import:'.length)
              : '';
            const source =
              importId &&
              timetableRecords.find(
                (row) =>
                  row.id === importId &&
                  row.kind === 'timetable' &&
                  row.schoolId === schoolId &&
                  `${row.academicYear}|${row.semester}` === activeTerm,
              );
            const clock = source ? actualClockLabel(source.startTime, source.endTime) : null;
            const periodLabel = source ? source.periodLabel?.trim() : '';
            return (
              <li key={course.id}>
                <strong>{course.name}</strong>
                <p>
                  {WEEKDAY_LABELS[course.day - 1] || '星期未填'} ·{' '}
                  {clock
                    ? clock
                    : periodLabel
                      ? `校方節次 ${periodLabel}`
                      : course.start > 0
                      ? `第 ${course.start}–${course.end} 節（時間未確認）`
                      : '時間未確認'}
                  {' · '}
                  {course.room || '教室未填'}
                </p>
              </li>
            );
          })}
          {missingImportTimes.map((record) => {
            const clock = actualClockLabel(record.startTime, record.endTime);
            return (
              <li key={`record:${record.id}`}>
                <strong>{record.title}</strong>
                <p>
                  {record.date ? <><time dateTime={record.date}>{record.date}</time>{' '}</> : null}
                  {['', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'][
                    record.dayOfWeek || 0
                  ] || '星期未填'}
                  {' · '}
                  {clock || (record.periodLabel?.trim() ? `校方節次 ${record.periodLabel}` : '時間未確認')}
                  {' · '}
                  {record.location || '教室未填'}
                </p>
              </li>
            );
          })}
        </ul>
        {!visibleCourses.length && !missingImportTimes.length && (
          <p>這所學校還沒有個人課程紀錄。</p>
        )}
        <Link className="btn" href={importHref}>
          整理個人紀錄
        </Link>
        <PersonalCalendarExport
          key={`calendar:${schoolId}:${uid}:${activeTerm}`}
          records={withClassExceptions(timetableRecords, timetable.classExceptions)}
          schoolId={schoolId}
          termKey={activeTerm}
          disabled={busy || imported.loading || !!imported.error || schoolTimetable.loading || !!schoolTimetable.error}
        />
      </section>
    );
  }

  const timetableEmpty =
    !emptySchoolSchedule &&
    !schoolTimetable.loading &&
    !schoolTimetable.error &&
    !imported.loading &&
    !imported.error &&
    !visibleCourses.length &&
    !missingImportTimes.length;
  const conflicts = findCourseConflicts(visibleCourses);
  const selected = friends.find((friend) => friend.id === selectedFriend);
  const friendPlanning = selected
    ? planningReadiness(selected.courses, periodTotal, WEEKDAY_LABELS.length)
    : null;
  const windows =
    planning.ready && selected && friendPlanning?.ready
      ? meetupWindows(visibleCourses, selected.courses, periodProfile)
      : [];
  const sendMeetup = async (kind: 'meal' | 'study', day: number, startMinute: number) => {
    if (
      !uid ||
      !selected ||
      !planning.ready ||
      !friendPlanning?.ready ||
      meetupBusy ||
      savingRef.current
    )
      return;
    setMeetupBusy(true);
    const label = meetupLabel({ day, kind, startMinute });
    try {
      const result = await createMeetup({
        schoolId,
        creatorUid: uid,
        inviteeUid: selected.id,
        kind,
        day,
        startMinute,
        note: kind === 'meal' ? '約吃飯' : '約讀書',
      });
      setNotice(
        result === 'already'
          ? `「${label}」之前就約過了，不會再送一次。`
          : `已送出邀請：${label}。對方會在「找人」和「我的課表」看到。`,
      );
    } catch {
      setNotice('邀請沒有送出，請稍後再試。');
    } finally {
      setMeetupBusy(false);
    }
  };

  const saveCourse = async (course: PersonalCourse) => {
    if (course.id.startsWith('import:')) return;
    const issues = validateCourseDraft(course, periodTotal, WEEKDAY_LABELS.length);
    if (Object.keys(issues).length) {
      setNotice(Object.values(issues).join(' '));
      return;
    }
    const cleaned = cleanCourse(course);
    const next = timetable.courses.some((item) => item.id === cleaned.id)
      ? timetable.courses.map((item) => (item.id === cleaned.id ? cleaned : item))
      : [...timetable.courses, cleaned];
    if (await persist({ ...timetable, courses: next }, '課程已更新。')) {
      focusAfterCommit.current = { kind: 'course', id: cleaned.id };
      if (view === 'day' && cleaned.day > 0) setDay(cleaned.day);
      setEditing(null);
      if (savesToManual) {
        setImportTerm('manual');
        setNotice((message) => `${message} 已切換至手動課表。`);
      }
    }
  };

  const removeCourse = async (id: string) => {
    if (id.startsWith('import:')) return;
    if (
      await persist(
        { ...timetable, courses: timetable.courses.filter((item) => item.id !== id) },
        '已從課表拿掉這門課。',
      )
    ) {
      focusAfterCommit.current = { kind: 'add' };
      setEditing(null);
    }
  };

  const copyShare = async () => {
    if (
      !uid ||
      busy ||
      sharingRef.current ||
      !activeRef.current ||
      imported.loading ||
      imported.error ||
      schoolTimetable.loading ||
      schoolTimetable.error ||
      !shareCourses.length
    )
      return;
    const requestedView = shareViewKey;
    const isCurrentShare = () => activeRef.current && shareViewRef.current === requestedView;
    sharingRef.current = true;
    setShareBusy(true);
    setShareResult(null);
    try {
      const server = await createServerShare(schoolId, shareMeta.title || '我的課表', {
        courses: shareCourses,
        meta: shareMeta,
      });
      if (!isCurrentShare()) return;
      const parsed = new URL(server.path, window.location.origin);
      if (
        parsed.origin !== window.location.origin ||
        !/^\/timetable\/s\/[A-Za-z0-9_-]+$/.test(parsed.pathname)
      ) {
        throw new Error('invalid-timetable-share-path');
      }
      const url = parsed.toString();
      setShareResult({ key: requestedView, url });
      if (!navigator.clipboard?.writeText) {
        setNotice('瀏覽器無法自動複製。請手動複製下方連結。');
        return;
      }
      try {
        await navigator.clipboard.writeText(url);
        if (isCurrentShare()) setNotice(shareCopiedCopy(server.expiresAt));
      } catch {
        if (isCurrentShare()) setNotice('瀏覽器未完成複製，請手動複製下方連結。');
      }
    } catch (error) {
      if (isCurrentShare()) {
        setShareResult(null);
        setNotice(shareFailureCopy(error));
      }
    } finally {
      sharingRef.current = false;
      if (activeRef.current) setShareBusy(false);
    }
  };

  const runPlan = (title: string, query: string) => {
    if (!planning.ready) return;
    const answer = planner?.ask(query) || '這份課表算不出結果，先確認課有排上星期和節次。';
    setPlanResult({
      title,
      lines: answer
        .split(/\n|；/)
        .map((line) => line.trim())
        .filter(Boolean),
    });
  };

  const todayFree = () => {
    if (!planning.ready) return;
    const now = new Date();
    const today = new Date(now.getTime() + 28_800_000).getUTCDay() || 7;
    runPlan('今天空堂', `${WEEKDAY_LABELS[today - 1]}空堂`);
  };

  return (
    <div className={movement.workspace} ref={workspaceRef}>
      {invites.length > 0 && (
        <section className={styles.panel} aria-label="邀約">
          <h2>有人約你</h2>
          <ul className={styles.list}>
            {invites.map((item) => (
              <li key={item.id}>
                <p>
                  {friends.find((friend) => friend.id === item.creatorUid)?.name || '同學'} 約你：
                  {meetupLabel(item)}
                </p>
                <div className={`${styles.toolbar} ${movement.toolbar}`}>
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => void answerInvite(item.id, 'accepted')}
                  >
                    答應
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void answerInvite(item.id, 'declined')}
                  >
                    婉拒
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {notice && (
        <p className={styles.note} role="status">
          {notice}
        </p>
      )}
      {conflicts.length > 0 && (
        <section className={styles.warning} aria-label="衝堂">
          有 {conflicts.length} 組課程時間重疊，仍可先留著，約人時會避開這些時段。
        </section>
      )}
      {terms.length > 0 && (
        <div className={`${styles.toolbar} ${movement.toolbar}`}>
          <label className={styles.field}>
            {schoolTimetable.records.length ? '顯示學期' : '顯示自行匯入的學期'}
            <select value={activeTerm} onChange={(event) => setImportTerm(event.target.value)}>
              <option value="manual">原本的手動課表</option>
              {terms.map((term) => (
                <option key={term.key} value={term.key}>
                  {term.academicYear && term.semester
                    ? `${term.academicYear} 學年度 ${term.semester} 學期`
                    : '學期未確認'}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {!timetableEmpty && (
        <div className={`${styles.toolbar} ${movement.toolbar}`}>
          {!hasOnlyListedMeetings && !emptySchoolSchedule && <div className={styles.segment} role="group" aria-label="課表顯示方式">
            <button type="button" aria-pressed={view === 'grid'} onClick={() => setView('grid')}>
              格子
            </button>
            <button type="button" aria-pressed={view === 'week'} onClick={() => setView('week')}>
              一週
            </button>
            <button type="button" aria-pressed={view === 'day'} onClick={() => setView('day')}>
              單日
            </button>
          </div>}
          {!hasOnlyListedMeetings && !emptySchoolSchedule && view === 'day' && (
            <label className={styles.field}>
              上課日
              <select value={day} onChange={(event) => setDay(Number(event.target.value))}>
                {WEEKDAY_LABELS.map((label, index) => (
                  <option value={index + 1} key={label}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            ref={addCourseRef}
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => openCourse({ ...cleanCourse({ day, start: 1, end: 1 }), name: '' })}
          >
            新增課程
          </button>
          {uid ? (
            <button
              type="button"
              className="btn"
              onClick={() => void copyShare()}
              disabled={
                busy || shareBusy || imported.loading || !!imported.error || schoolTimetable.loading || !!schoolTimetable.error || !shareCourses.length
              }
              aria-busy={shareBusy}
            >
              {shareBusy ? '正在產生連結…' : '複製分享連結'}
            </button>
          ) : null}
        </div>
      )}
      {shareUrl && (
        <label className={styles.field}>
          分享連結
          <input
            className="input"
            aria-label="分享連結"
            value={shareUrl}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      )}

      {imported.error && (
        <p role="alert" className={styles.notice}>
          {imported.error}
        </p>
      )}
      {imported.loading && <p role="status">正在讀取匯入課表…</p>}
      {schoolTimetable.loading && <p role="status">正在讀取校方課表…</p>}
      {schoolTimetable.updating && <p role="status">正在更新校方課表…</p>}
      {schoolTimetable.error && <p role="alert">{schoolTimetable.error}</p>}
      {schoolTimetable.fetchedAt && <time dateTime={schoolTimetable.fetchedAt}>
        最後更新：{formatTaipeiDateTime(schoolTimetable.fetchedAt)}
      </time>}
      {loginImportStatus && (
        <p role="status" className={styles.notice}>
          {loginImportStatus}
        </p>
      )}
      {autoWriteStatus && (
        <p role="status" className={styles.notice}>
          {autoWriteStatus}
        </p>
      )}
      {schoolTimetable.window && activeTerm !== 'manual' && (
        <p aria-label="校方課表查詢期間">
          <time dateTime={schoolTimetable.window.startDate}>{schoolTimetable.window.startDate}</time>
          {' ～ '}
          <time dateTime={schoolTimetable.window.endDate}>{schoolTimetable.window.endDate}</time>
        </p>
      )}
      {(schoolTimetable.connected || schoolTimetable.error) && (
        <button type="button" className="btn" disabled={schoolTimetable.loading || schoolTimetable.updating}
          onClick={() => void schoolTimetable.reload()}>
          重新讀取校方課表
        </button>
      )}
      {schoolTimetable.source !== 'pu-ecampus' && schoolTimetable.phase === 'disconnected' && (
        <Link className="btn" href={`/tronclass?campus=${encodeURIComponent(schoolId)}`}>
          連接 TronClass
        </Link>
      )}
      {timetableEmpty ? (
        <section className={movement.empty} aria-label={emptyTitle}>
          <h2>{emptyTitle}</h2>
          <p>先匯入截圖或檔案，確認後就能查看上課時間與教室。</p>
          <div className={movement.emptyActions}>
            <Link className="btn primary" href={importHref}>
              匯入我的課表
            </Link>
            <button
              ref={addCourseRef}
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => openCourse({ ...cleanCourse({ day, start: 1, end: 1 }), name: '' })}
            >
              手動新增課程
            </button>
          </div>
        </section>
      ) : emptySchoolSchedule ? (
        <p role="status">查詢期間沒有排課。</p>
      ) : hasOnlyListedMeetings ? null : view === 'grid' ? (
        <TimetableGrid
          courses={visibleCourses}
          disabled={busy}
          onEdit={openCourse}
          periodProfile={periodProfile}
          clockForCourse={clockForCourse}
        />
      ) : (
        <TimetableAgenda
          courses={visibleCourses}
          day={view === 'day' ? day : undefined}
          periodProfile={periodProfile}
          disabled={busy}
          onOpen={openCourse}
          clockForCourse={clockForCourse}
          showEmptyDays={!missingImportTimes.length && !schoolTimetable.loading && !schoolTimetable.error}
        />
      )}

      {missingImportTimes.length > 0 && (
        <section className={styles.panel} aria-label="其他上課時間">
          <h2>其他上課時間</h2>
          <ul className={styles.list}>
            {missingImportTimes.map(record => {
              const courseId = automaticSchoolCourseId(record.id);
              const clock = actualClockLabel(record.startTime, record.endTime);
              return <li key={record.id}>
                <Link href={courseId ? schoolCourseHref(courseId, { revision: schoolTimetable.revision })
                  : isAutomaticSchoolTimetableRecord(record.id) ? '/timetable?campus=pu' : importHref}>
                  {record.title}
                </Link>
                <p>{record.date ? <><time dateTime={record.date}>{record.date}</time>{' '}</> : null}
                  {record.dayOfWeek ? WEEKDAY_LABELS[record.dayOfWeek - 1] : '星期未確認'} ·{' '}
                  {clock || record.source.rawText || '上課時間未確認'}
                  {record.location ? ` · ${record.location}` : ''}</p>
              </li>;
            })}
          </ul>
        </section>
      )}

      <UnscheduledCourses
        courses={legacyCourses}
        disabled={busy}
        onEdit={openCourse}
        periodProfile={periodProfile}
      />
      <p className={styles.notice}>每週基準課表；單次調整可在「調課與停課」查看。</p>
      <PersonalCalendarExport
        key={`calendar:${schoolId}:${uid}:${activeTerm}`}
        records={withClassExceptions(
          [...manualClassRecords(timetable), ...timetableRecords],
          timetable.classExceptions,
        )}
        schoolId={schoolId}
        termKey={
          !terms.length || activeTerm === 'manual'
            ? `${timetable.meta.year || '未填'}|${timetable.meta.semester || '未填'}`
            : activeTerm
        }
        disabled={busy || imported.loading || !!imported.error || schoolTimetable.loading || !!schoolTimetable.error}
      />
      <details key={`adjustments:${schoolId}:${uid}:${activeTerm}`} className={movement.secondary}>
        <summary>調課與停課</summary>
        <ClassExceptions
          records={[...manualClassRecords(timetable), ...timetableRecords]}
          exceptions={timetable.classExceptions}
          schoolId={schoolId}
          termKey={
            activeTerm === 'manual'
              ? `${timetable.meta.year || '未填'}|${timetable.meta.semester || '未填'}`
              : activeTerm
          }
          disabled={busy || imported.loading || !!imported.error || schoolTimetable.loading || !!schoolTimetable.error}
          onSave={async (classExceptions) => {
            if (!(await persist({ ...timetable, classExceptions }, '這次安排已儲存。'))) {
              throw new Error('尚未完成儲存，請重試。');
            }
          }}
        />
      </details>
      <p className={styles.notice}>{TIMETABLE_DEVICE_ONLY_STORED_COPY}</p>
      {uid ? (
        <label className={styles.field}>
          <input
            type="checkbox"
            checked={timetable.shareWithFriends !== false}
            onChange={(event) =>
              void persist(
                { ...timetable, shareWithFriends: event.target.checked },
                event.target.checked
                  ? '好友加完後看得到這份課表。'
                  : '已關掉好友課表。對方現在看不到。',
              )
            }
          />
          讓已接受的好友看這份課表
        </label>
      ) : null}
      {terms.length > 0 && schoolTimetable.records.length === 0 && (
        <p className={styles.notice}>
          自行匯入 {importedCourses.length}{' '}
          筆。原有手動課表只有在學期相符時一起顯示，也可切換查看。點選可回到匯入頁修改；其他學校課程請查看
          <Link href={importHref}>個人紀錄</Link>。
          {savesToManual ? ' 新增課程會儲存至手動課表，儲存後會自動切換。' : ''}
        </p>
      )}
      {!uid && (
        <SignInPrompt compact>
          <ShareNeedsSchoolAccountNotice schoolId={schoolId} />
        </SignInPrompt>
      )}
      {visibleCourseAction && (
        <Modal
          isOpen
          title={visibleCourseAction.name}
          onClose={() => setCourseAction(null)}
          size="sm"
        >
          <div className={styles.toolbar} role="group" aria-label={`${visibleCourseAction.name} 的下一步`}>
            {!isAutomaticSchoolTimetableRecord(visibleCourseAction.id.replace(/^import:/, '')) && (
              <button type="button" className="btn" onClick={beginImportEdit}>
                回到匯入編輯
              </button>
            )}
            <Link
              className="btn primary"
              href={courseWorkHrefFor(visibleCourseAction)}
              onClick={() => setCourseAction(null)}
            >
              {TIMETABLE_COURSE_WORK_LABEL}
            </Link>
            <Link
              className="btn"
              href={leaveHrefFor(visibleCourseAction)}
              onClick={() => setCourseAction(null)}
            >
              請假
            </Link>
          </div>
        </Modal>
      )}
      {editing && (
        <EditableCourseDialog
          key={editing.id}
          course={editing}
          courses={timetable.courses}
          existing={Boolean(savedEditingCourse)}
          busy={busy}
          feedback={notice}
          onChange={setEditing}
          onSave={() => void saveCourse(editing)}
          onRemove={() => void removeCourse(editing.id)}
          onCancel={() => {
            if (!savingRef.current) setEditing(null);
          }}
          periodProfile={periodProfile}
          courseWorkHref={editingCourseWorkHref}
        />
      )}

      {!timetableEmpty && (
        <section className={styles.panel} aria-label="匯入課表">
          <h2>匯入課表</h2>
          <p className={styles.notice}>截圖、文字與檔案都可以先整理成草稿，再逐筆確認。</p>
          <div className={`${styles.toolbar} ${movement.toolbar}`}>
            <Link className="btn primary" href={importHref}>
              匯入截圖或檔案
            </Link>
          </div>
        </section>
      )}

      <section className={styles.panel} aria-label="幫我安排" ref={planningPanel} tabIndex={-1}>
        <h2>幫我安排</h2>
        <p className={styles.notice}>
          {planning.ready
            ? '依目前選取學期的課表計算；尚未匯入的課程仍需自行核對。'
            : planning.message}
        </p>
        <div className={`${styles.toolbar} ${movement.toolbar}`}>
          <button
            type="button"
            className="btn"
            disabled={busy || !planning.ready}
            onClick={() => runPlan('下一堂', '下一堂')}
          >
            下一堂
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy || !planning.ready}
            onClick={todayFree}
          >
            今天空堂
          </button>
        </div>
        <div className={`${styles.toolbar} ${movement.toolbar}`}>
          <label className={styles.field}>
            星期
            <select value={studyDay} onChange={(event) => setStudyDay(Number(event.target.value))}>
              {WEEKDAY_LABELS.map((label, index) => (
                <option key={label} value={index + 1}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            時數
            <select
              value={studyHours}
              onChange={(event) => setStudyHours(Number(event.target.value))}
            >
              {[1, 2, 3, 4].map((hours) => (
                <option key={hours} value={hours}>
                  {hours} 小時
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn"
            disabled={busy || !planning.ready}
            onClick={() => {
              if (!planning.ready || savingRef.current) return;
              const slots = studySlots(visibleCourses, studyDay, studyHours, periodProfile);
              setPlanResult({
                title: `${WEEKDAY_LABELS[studyDay - 1]}排 ${studyHours} 小時讀書`,
                lines: slots.length ? slots : ['這天的空堂都不夠長，換一天或少排一點。'],
              });
            }}
          >
            排讀書時間
          </button>
        </div>
        {planResult && (
          <div aria-live="polite">
            <h3>{planResult.title}</h3>
            <ul>
              {planResult.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className={styles.panel} aria-label="共同空堂">
        <h2>共同空堂</h2>
        {!uid ? (
          <FriendTimetableAccessNotice
            schoolId={schoolId}
            busy={busy}
            onViewOwnFree={
              planning.ready
                ? () => {
                    todayFree();
                    planningPanel.current?.focus();
                  }
                : undefined
            }
          />
        ) : friends.length === 0 ? (
          <p className={styles.notice}>
            目前沒有已接受的好友，或對方還沒把課表開放給好友。去 <a href="/friends">找人</a>{' '}
            送出邀請。
          </p>
        ) : (
          <>
            <label className={styles.field}>
              朋友
              <select
                value={selectedFriend || ''}
                onChange={(event) => setSelectedFriend(event.target.value || null)}
              >
                <option value="">選擇一位朋友</option>
                {friends.map((friend) => (
                  <option value={friend.id} key={friend.id}>
                    {friend.name}
                    {friend.courses.length ? '' : '（還沒有課表）'}
                  </option>
                ))}
              </select>
            </label>
            {selected && planning.ready && friendPlanning?.ready && windows.length === 0 && (
              <p className={styles.notice}>這週找不到兩個人都沒課、有一小時的時段。</p>
            )}
            {selected && !planning.ready && <p className={styles.notice}>{planning.message}</p>}
            {selected && selected.courses.length > 0 && !friendPlanning?.ready && (
              <p className={styles.notice}>
                好友課表仍有不完整的時間資料，暫不提供共同空堂與邀約。
              </p>
            )}
            {selected && !selected.courses.length && (
              <p className={styles.notice}>
                目前沒有可用的好友課表，不會把缺少資料誤判為整天空堂。
              </p>
            )}
            {selected &&
              windows
                .slice(0, 8)
                .map((window) => (
                  <MeetupWindowRow
                    key={`${window.day}-${window.start}`}
                    window={window}
                    busy={meetupBusy}
                    onSend={(kind, startMinute) => void sendMeetup(kind, window.day, startMinute)}
                  />
                ))}
          </>
        )}
      </section>
    </div>
  );
}

function MeetupWindowRow({
  window,
  busy,
  onSend,
}: {
  window: MeetupWindow;
  busy: boolean;
  onSend: (kind: 'meal' | 'study', startMinute: number) => void;
}) {
  const options = meetupStartOptions(window);
  const [start, setStart] = useState(options[0] ?? window.start);
  return (
    <div className={`${styles.toolbar} ${movement.toolbar}`}>
      <span>{meetupWindowLabel(window)}</span>
      <label className={styles.field}>
        開始
        <select value={start} onChange={(event) => setStart(Number(event.target.value))}>
          {options.map((at) => (
            <option value={at} key={at}>
              {minutesLabel(at)}
            </option>
          ))}
        </select>
      </label>
      <span>1 小時</span>
      <button type="button" className="btn" disabled={busy} onClick={() => onSend('meal', start)}>
        約吃飯
      </button>
      <button type="button" className="btn" disabled={busy} onClick={() => onSend('study', start)}>
        約讀書
      </button>
    </div>
  );
}
