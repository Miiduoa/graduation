'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { currentReturnPath } from '@/lib/navigation';
import { useLocationHash } from '@/lib/useLocationHash';
import { CourseAnnouncement } from './CourseAnnouncement';
import { schoolCourseHref, type SchoolCourseDestination } from '@/lib/schoolCourseRoutes';
import {
  createTronClassBindingConsent,
  type TronClassBindingConsent,
} from '@campus/shared/src/tronClassBindingConsent';
import {
  isTronClassActorRevoked,
  keepsTronClassConnectEntry,
} from '@campus/shared/src/tronClassIntegration';
import {
  compareTronClassCoursework,
  tronClassCourseDirectoryAccessName,
  tronClassCourseLabel,
  tronClassCourseMeta,
  tronClassCourseRoleLabel,
  tronClassCourseworkState,
  type TronClassCourseworkState,
} from '@campus/shared/src/tronClassWorkspacePresentation';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { useAuth } from '@/components/AuthGuard';
import { useSchoolSessionBridgeState } from '@/components/SchoolSessionNotice';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { SiteShell } from '@/components/SiteShell';
import { TronClassScheduleList } from '@/components/timetable/TronClassScheduleList';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import {
  createTronClassClient,
  safeTronClassHref,
  tronClassUploadKey,
  tronClassErrorMessage,
  TronClassRequestError,
  type TronClassClient,
  type TronClassIdentity,
} from '@/lib/tronClassIntegrationClient';
import type {
  TronClassConnection,
  TronClassCourseIndex,
  TronClassHomeworkItem,
  TronClassSnapshot,
} from '@/lib/tronClassIntegrationTypes';
import {
  parseTronClassWorkspaceDestination,
  tronClassWorkspaceHref,
  type TronClassCourseTarget,
  type TronClassCourseView,
  type TronClassWorkspaceDestination,
} from '@/lib/tronClassWorkspaceLink';
import { buildTronClassWorkHref, type TronClassWorkLanding } from '@/lib/tronClassWorkLanding';
import {
  acknowledgeTronClassDraftHandoff,
  discardTronClassDraftHandoff,
  readTronClassDraftHandoff,
  type TronClassDraftHandoffScope,
} from '@/lib/tronClassDraftHandoff';
import {
  schoolCourseLandingHref,
  type SchoolCourseLanding,
} from '@/lib/schoolCourseRoutes';
import { TronClassAssignment } from './TronClassAssignment';
import { SourceLink, tronClassTime } from './TronClassSource';
import { TronClassAttendancePanel } from './TronClassAttendancePanel';
import { TronClassExams } from './TronClassExams';
import { TronClassCourseActivities } from './TronClassCourseActivities';
import { TronClassCourseGrades } from './TronClassCourseGrades';
import { TronClassMaterialDownload } from './TronClassMaterialDownload';
import { TronClassAgentAccess } from './TronClassAgentAccess';
import { createTronClassAgentClient } from '@/lib/tronClassAgentClient';
import {
  captureTronClassSnapshotGuard,
  invalidateTronClassSnapshot,
  notifyTronClassConnectionSettled,
  publishTronClassSnapshot,
  readTronClassSnapshot,
  subscribeTronClassSnapshotInvalidation,
  type TronClassSnapshotScope,
} from '@/lib/tronClassSnapshotContinuity';
import { sameTronClassDraftScope, type TronClassLocalDraft } from './tronClassLocalDraft';
import { CourseNotes } from '@/features/nuni/CourseNotes';
import { useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import { tronClassActivityHref } from '@campus/shared/src/puLmsReadonly';
import {
  enabledTronClassLoginSchoolIds,
  getTronClassLoginSchool,
  PU_TRONCLASS_LOGIN_SCHOOL,
  tronClassListedOriginOf,
  type TronClassLoginSchool,
} from '@campus/shared/src/tronClassLoginSchools';
import styles from './tronclass.module.css';

type WorkspaceTab = 'homework' | 'grades' | TronClassCourseView;

function workspaceConnectSchool(
  connection: TronClassConnection | null,
  pageSchoolId: string | null | undefined,
  enabledIds: readonly string[],
): TronClassLoginSchool | null {
  const bound = connection && (connection.connected || connection.account || connection.revision)
    ? getTronClassLoginSchool(connection.schoolId)
    : null;
  const page = getTronClassLoginSchool(pageSchoolId);
  const school = bound ?? page;
  if (!school) {
    return enabledIds.includes(PU_TRONCLASS_LOGIN_SCHOOL.schoolId) ? PU_TRONCLASS_LOGIN_SCHOOL : null;
  }
  return enabledIds.includes(school.schoolId) ? school : null;
}

type WorkspaceNavigation = {
  initialView: WorkspaceTab;
  entry: number;
  intent: TronClassCourseTarget | null;
  consume: () => void;
  current: TronClassCourseTarget | null;
  replace: (next: TronClassCourseTarget | null, exitDirectory?: boolean) => void;
  fixedDestination: boolean;
};

function schoolTabToView(tab: SchoolCourseDestination['tab']): WorkspaceTab | undefined {
  switch (tab) {
    case 'homework':
      return undefined;
    case 'activities':
      return 'school';
    case 'grades':
      return 'grades';
    case 'announcements':
    case 'materials':
    case 'exams':
    case 'attendance':
      return tab;
    default: {
      const _exhaustive: never = tab;
      return _exhaustive;
    }
  }
}

function viewToSchoolTab(
  view: TronClassCourseTarget['view'] | 'grades',
  fallback: SchoolCourseDestination['tab'] = 'homework',
): SchoolCourseDestination['tab'] {
  if (!view) return 'homework';
  if (view === 'grades') return 'grades';
  if (view === 'school') return fallback === 'grades' ? 'grades' : 'activities';
  return view;
}

function workspaceAddress(target: TronClassCourseTarget | null) {
  return tronClassWorkspaceHref(target?.courseId, target?.homeworkId, target?.view);
}

type SchoolDraft = { studentKey: string; draft: TronClassLocalDraft };
type IncomingDraft = {
  id: string;
  scope: TronClassDraftHandoffScope;
  draft: TronClassLocalDraft;
  originalDraft?: TronClassLocalDraft;
  chosenDraft?: TronClassLocalDraft;
  homework: TronClassHomeworkItem;
  generation: number;
  isSourceCurrent: () => boolean;
};
const MAX_LOCAL_DRAFTS = 5;
type HomeworkFilter = 'all' | TronClassCourseworkState;
const homeworkFilters: { value: HomeworkFilter; label: string }[] = [
  { value: 'all', label: '全部作業' },
  { value: 'pending', label: '待繳交' },
  { value: 'overdue', label: '已過截止' },
  { value: 'unknown', label: '狀態待確認' },
  { value: 'submitted', label: '已繳交' },
  { value: 'teaching', label: '授課作業' },
];
const homeworkLabels: Record<TronClassCourseworkState, string> = {
  pending: '待繳交',
  overdue: '已過截止・未繳交',
  unknown: '狀態待確認',
  submitted: 'TronClass 已繳交',
  teaching: '授課作業',
};

function verifiedStudentKey(connection: TronClassConnection | null): string | null {
  return connection?.connected &&
    typeof connection.studentKey === 'string' &&
    /^[a-f0-9]{64}$/.test(connection.studentKey)
    ? connection.studentKey
    : null;
}

function sameLocalDraft(left: TronClassLocalDraft, right: TronClassLocalDraft): boolean {
  return sameTronClassDraftScope(left, right.courseId, right.homeworkId) &&
    left.content === right.content && left.files.length === right.files.length &&
    left.files.every((file, index) => file === right.files[index]);
}

function landingTab(landing: SchoolCourseLanding) {
  return 'tab' in landing ? landing.tab : undefined;
}

function landingTarget(workLanding: SchoolCourseLanding | null | undefined): TronClassCourseTarget | null {
  if (!workLanding) return null;
  if (workLanding.homeworkId !== undefined) {
    return { courseId: workLanding.courseId, homeworkId: workLanding.homeworkId };
  }
  const tab = landingTab(workLanding);
  const view = tab === 'homework' || tab === undefined ? undefined
    : tab === 'activities' || tab === 'grades' ? 'school'
    : tab === 'announcements' || tab === 'materials'
      || tab === 'exams' || tab === 'attendance' ? tab
      : undefined;
  return view ? { courseId: workLanding.courseId, view } : { courseId: workLanding.courseId };
}

/** Only an exact homework landing can carry a draft handoff or select an editor. */
function homeworkLanding(landing: SchoolCourseLanding | null | undefined): TronClassWorkLanding | null {
  if (!landing || landing.homeworkId === undefined || !landing.revision) return null;
  return {
    campus: 'pu', courseId: landing.courseId, homeworkId: landing.homeworkId, revision: landing.revision,
    ...('draftHandoff' in landing && landing.draftHandoff !== undefined ? { draftHandoff: landing.draftHandoff } : {}),
  };
}

export function TronClassWorkspace({
  googleManagementEnabled = false,
  fromStudentCard = false,
  campusLoginAvailable = false,
  destination = null,
  workLanding = null,
  fixedDestination = false,
  onNavigate,
  initialTab,
  courseTab,
  workspaceSchoolId = null,
  tronClassLoginSchoolIds = enabledTronClassLoginSchoolIds(undefined),
}: {
  campusLoginAvailable?: boolean;
  googleManagementEnabled?: boolean;
  fromStudentCard?: boolean;
  destination?: TronClassWorkspaceDestination;
  workLanding?: SchoolCourseLanding | null;
  fixedDestination?: boolean;
  onNavigate?: (target: TronClassCourseTarget | null, exitDirectory?: boolean) => void;
  /** Direct attendance entry from /tronclass?tab=attendance; does not name a course or student. */
  initialTab?: 'homework' | 'attendance';
  courseTab?: WorkspaceTab;
  /** 這個工作區所屬學校；沒帶時改看網址上的 schoolId／school／campus。 */
  workspaceSchoolId?: string | null;
  /** 目前開放 TronClass 登入的學校；沒帶時只有靜宜。 */
  tronClassLoginSchoolIds?: readonly string[];
}) {
  const search = useSearchParams();
  const campusSearch = useCampusNavigationSearch(search);
  const visibleDestination = useMemo(() => {
    // A shallow history entry can be restored with the previous server tree.
    if (fixedDestination || !search) return destination;
    const params: Record<string, string | string[]> = {};
    for (const key of ['campus', 'school', 'schoolId', 'courseId', 'homeworkId', 'view']) {
      const values = search.getAll(key);
      if (values.length) params[key] = values.length === 1 ? values[0] : values;
    }
    return parseTronClassWorkspaceDestination(params);
  }, [destination, fixedDestination, search]);
  // Exact homework landings keep their own guarded read; only course landings select a view.
  const landingIntent = homeworkLanding(workLanding) ? null : landingTarget(workLanding);
  const target = typeof visibleDestination === 'object' ? visibleDestination : landingIntent;
  const searchTabs = search?.getAll('tab') ?? [];
  const initialView: WorkspaceNavigation['initialView'] =
    courseTab ??
    target?.view ??
    ((
      searchTabs.length > 0
        ? searchTabs.length === 1 && searchTabs[0] === 'attendance'
        : initialTab === 'attendance'
    ) ? 'attendance' : 'homework');
  const directoryAddress = initialView === 'attendance' ? '/tronclass?campus=pu&tab=attendance' : tronClassWorkspaceHref();
  const currentAddress = (value: TronClassCourseTarget | null) => value ? workspaceAddress(value) : directoryAddress;
  const requested =
    typeof visibleDestination === 'string' ? visibleDestination : currentAddress(target);
  const [address, setAddress] = useState({ requested, target, intent: target, entry: 0 });
  if (address.requested !== requested) {
    // An echo of a shallow edit keeps the editor and its active requests.
    const isNewEntry = currentAddress(address.target) !== requested;
    setAddress({
      requested,
      target,
      intent: isNewEntry ? target : address.intent,
      entry: isNewEntry ? address.entry + 1 : address.entry,
    });
  }
  const navigation: WorkspaceNavigation = {
    initialView,
    entry: address.entry,
    current: address.target,
    intent: address.intent,
    fixedDestination,
    consume() {
      setAddress((current) => ({ ...current, intent: null }));
    },
    replace(next, exitDirectory) {
      onNavigate?.(next, exitDirectory);
      const href = currentAddress(next);
      if (window.location.pathname !== '/tronclass') {
        setAddress((current) => ({ ...current, target: next, intent: null }));
        return;
      }
      if (href !== window.location.pathname + window.location.search + window.location.hash) {
        // Next preserves its router state for a native replace. Back returns to the source page.
        try {
          window.history.replaceState(null, '', href);
        } catch {
          // Browsing still works when a restricted WebView denies history access.
        }
      }
      setAddress((current) => ({ ...current, target: next, intent: null }));
    },
  };
  // This workspace belongs to Providence, even when another campus is saved for public browsing.
  const hash = useLocationHash();
  const landingHomework = homeworkLanding(workLanding);
  const landingHref = workLanding &&
    (landingHomework ? buildTronClassWorkHref(landingHomework) : schoolCourseLandingHref(workLanding));
  const currentHref = currentAddress(address.target);
  const returnBase = landingHref || currentHref;
  const returnUrl = fromStudentCard
    ? `${returnBase}${returnBase.includes('?') ? '&' : '?'}from=student-card`
    : returnBase;
  const schoolAccountReturn = fixedDestination && address.target?.courseId && !landingHomework?.draftHandoff
    ? schoolCourseHref(address.target.courseId, {
        tab: courseTab === 'homework' ? 'homework' : viewToSchoolTab(courseTab ?? address.target.view),
        homeworkId: address.target.homeworkId,
        revision: workLanding?.revision,
      })
    : returnUrl;
  const courseworkPath = currentReturnPath(
    fixedDestination && address.target?.courseId
      ? `/classroom/school/${address.target.courseId}`
      : '/tronclass',
    'campus=pu',
    hash,
  );
  const [bindingConsent] = useState(createTronClassBindingConsent);
  const platform = useOptionalNuniSession();
  const schoolBridge = useSchoolSessionBridgeState();
  const firebase = useAuth();
  const platformSession = platform?.session;
  const platformAccountId = platformSession?.platformAccountId ?? null;
  const platformContext = platformSession?.context ?? null;
  // A legacy LMS binding is not proof that this school login belongs to the
  // platform account. Only campus sign-in or a verified, current bridge is.
  const schoolAccountLinked = !!platformSession?.courseworkRevision || (
    schoolBridge?.status === 'ready' && !schoolBridge.busy &&
    schoolBridge.scopeKey === JSON.stringify([platformAccountId, platformContext])
  );
  const schoolAccountRestricted = !!platformSession?.isPlatformOperator && campusLoginAvailable && !schoolAccountLinked;
  const schoolAccountLink = platformSession && campusLoginAvailable && !schoolAccountLinked && !schoolAccountRestricted
    ? `/auth/platform/campus?${new URLSearchParams({ mode: 'link-existing', school: 'pu', returnUrl: schoolAccountReturn })}`
    : null;
  // Reconnecting a verified PU account must also renew its E-campus handoff.
  // The workspace resolves the actual binding's school before using this link.
  // A trailing # prevents Next Link from copying the document hash onto the login URL.
  const schoolAccountReconnectHref = platformSession && campusLoginAvailable && !platformSession.isPlatformOperator
    ? `/auth/platform/campus?${new URLSearchParams({
        mode: 'link-existing', school: 'pu',
        returnUrl: currentReturnPath(schoolAccountReturn, undefined, hash),
      })}${hash ? '#' : ''}`
    : null;
  const firebaseOwner = platformSession ? null : (firebase.user?.uid ?? null);
  const latestFirebaseUser = useRef(firebase.user);
  useLayoutEffect(() => {
    latestFirebaseUser.current = firebase.user;
  }, [firebase.user]);
  const identity = useMemo<TronClassIdentity | null>(() => {
    if (platformAccountId !== null && platformContext !== null)
      return { kind: 'platform', context: platformContext };
    if (firebaseOwner)
      return {
        kind: 'firebase',
        getIdToken: async () => {
          const user = latestFirebaseUser.current;
          if (!user || user.uid !== firebaseOwner)
            throw new TronClassRequestError(
              'SESSION_CHANGED',
              '登入帳號已變更，請重新開啟此頁面。',
              409,
            );
          return user.getIdToken();
        },
      };
    return null;
  }, [platformAccountId, platformContext, firebaseOwner]);
  const platformBlocked =
    !!platform && (platform.loading || !!platform.error || platform.pendingLogout);
  const loading = platform?.loading || (!platformSession && firebase.loading);
  const owner = platformSession
    ? `platform:${platformSession.platformAccountId}`
    : firebase.user
      ? `firebase:${firebase.user.uid}`
      : null;
  const workspaceKey = platformSession ? `${owner}:${platformSession.context}` : owner;
  const snapshotScope = useMemo<TronClassSnapshotScope | null>(
    () =>
      platformAccountId !== null && platformContext !== null
        ? {
            kind: 'platform',
            accountId: platformAccountId,
            context: platformContext,
            schoolId: 'pu',
          }
        : firebaseOwner
          ? { kind: 'firebase', uid: firebaseOwner, schoolId: 'pu' }
          : null,
    [platformAccountId, platformContext, firebaseOwner],
  );
  const ready =
    (platformContext !== null || !!firebaseOwner) &&
    !!owner &&
    !platformBlocked &&
    !loading &&
    (platformSession || !firebase.error);
  // A platform refresh retains its previously verified account/context while
  // loading. Keep only that identity's page-memory drafts, not the private UI or
  // its active requests. Error, logout or a different key destroys the boundary.
  const retainDuringPlatformRefresh =
    !!platformSession && platform?.loading && !platform.error && !platform.pendingLogout;

  if (visibleDestination === 'unsupported-school')
    return (
      <SiteShell title="校方課程">
        <section className={styles.panel}>
          <h2>請確認連結的校園</h2>
          <p>這個玩課雲工作區適用於靜宜大學。請從校方課程頁前往所選校園的學習平臺。</p>
          <Link className="btn primary" href={campusServiceHref('/school-courses', campusSearch)}>
            查看校方課程
          </Link>
        </section>
      </SiteShell>
    );

  return (
    // The course list keeps the academic strip. Inside a course, its own tabs and
    // 「返回課程清單」 lead, so the first assignment fits above the mobile navigation.
    <SiteShell title="玩課雲課務" schoolName="靜宜大學" showAcademicNavigation={!address.target?.courseId}>
      <div
        className={styles.workspace}
        data-course-page={address.target?.courseId && !address.target.homeworkId ? true : undefined}
      >
        {fromStudentCard && <Link className={styles.back} href="/student-card?campus=pu">返回數位學生證</Link>}
        {fixedDestination && <Link className={styles.back} href="/classroom?campus=pu">返回我的課程</Link>}
        {/* 課程清單上方已有課務導覽，這裡只放帳號設定。 */}
        {ready && platformSession && googleManagementEnabled && (
          <nav className={styles.workspaceLinks} aria-label="帳號">
            <Link
              className={styles.back}
              href={`/auth/platform/link/google?${new URLSearchParams({ returnUrl: courseworkPath })}`}
            >
              綁定 Google 帳號
            </Link>
            <a
              className={styles.back}
              href="/auth/platform/link/google"
              target="_blank"
              rel="noopener noreferrer"
            >
              管理 nuni 的 Google 登入方式（另開分頁）
            </a>
          </nav>
        )}
        {visibleDestination === 'invalid' && (
          <p role="status" className={styles.notice}>
            無法辨識這個課務連結，請從課程清單選擇。
          </p>
        )}
        {!ready && (
          <section className={styles.panel}>
            {loading ? (
              <p role="status">正在確認登入狀態…</p>
            ) : (
              <>
                <h2>連接你的學校課程</h2>
                <p>
                  {platform?.pendingLogout
                    ? '請先完成登出，再登入要連接課程的帳號。'
                    : platform?.error ||
                      (campusLoginAvailable
                        ? '使用靜宜玩課雲帳號登入。'
                        : '先登入 nuni，再連接你的靜宜玩課雲帳號，即可查看自己的課程、作業、公告與教材。')}
                </p>
                <div className={styles.actions}>
                  <Link
                    className="btn primary"
                    href={`${campusLoginAvailable ? '/auth/platform/campus' : '/classroom/login'}?returnUrl=${encodeURIComponent(schoolAccountReturn)}`}
                  >
                    {campusLoginAvailable ? '使用 TronClass 登入 nuni' : '登入 nuni'}
                  </Link>
                  {platform?.error && (
                    <button className="btn" onClick={() => void platform.refresh()}>
                      重新確認登入
                    </button>
                  )}
                  {platform?.pendingLogout && (
                    <button className="btn" onClick={() => void platform.logout()}>
                      完成登出
                    </button>
                  )}
                </div>
              </>
            )}
          </section>
        )}
        {(ready || retainDuringPlatformRefresh) && (
          <AccountDraftRetention
            key={workspaceKey}
            identity={identity!}
            owner={owner!}
            active={!!ready}
            bindingConsent={bindingConsent}
            snapshotScope={snapshotScope!}
            navigation={navigation}
            workLanding={workLanding}
            lockToDestination={typeof destination === 'object' && !!destination && !onNavigate}
            pageSchoolId={workspaceSchoolId
              ?? search?.get('schoolId')
              ?? search?.get('school')
              ?? search?.get('campus')
              ?? null}
            tronClassLoginSchoolIds={tronClassLoginSchoolIds}
            schoolAccountLink={schoolAccountLink}
            schoolAccountReconnectHref={schoolAccountReconnectHref}
            schoolAccountRestricted={schoolAccountRestricted}
          />
        )}
      </div>
    </SiteShell>
  );
}

export function TronClassWorkspaceContent({
  standalone: _standalone = false,
  googleManagementEnabled = false,
  campusLoginAvailable = false,
  destination,
}: {
  standalone?: boolean;
  googleManagementEnabled?: boolean;
  campusLoginAvailable?: boolean;
  destination?: SchoolCourseDestination;
}) {
  const router = useRouter();
  const navigate = useCallback((target: TronClassCourseTarget | null, exitDirectory = false) => {
    if (!destination) return;
    if (!target) {
      if (exitDirectory) router.push('/classroom?campus=pu');
      return;
    }
    router.replace(schoolCourseHref(target.courseId, {
      tab: viewToSchoolTab(target.view, destination.tab),
      homeworkId: target.homeworkId,
    }), { scroll: false });
  }, [destination, router]);
  const tab = destination ? schoolTabToView(destination.tab) : undefined;
  return (
    <TronClassWorkspace
      key={destination ? `${destination.courseId}:${destination.tab}:${destination.homeworkId ?? ''}` : 'workspace'}
      googleManagementEnabled={googleManagementEnabled}
      campusLoginAvailable={campusLoginAvailable}
      destination={
        destination
          ? {
              courseId: destination.courseId,
              homeworkId: destination.homeworkId,
              view: tab && tab !== 'grades' && tab !== 'homework' ? tab : undefined,
            }
          : null
      }
      fixedDestination={!!destination}
      onNavigate={destination ? navigate : undefined}
      courseTab={tab}
    />
  );
}

function AccountDraftRetention({
  identity,
  owner,
  active,
  bindingConsent,
  snapshotScope,
  navigation,
  workLanding,
  lockToDestination,
  pageSchoolId,
  tronClassLoginSchoolIds,
  schoolAccountLink,
  schoolAccountReconnectHref,
  schoolAccountRestricted,
}: {
  navigation: WorkspaceNavigation;
  workLanding: SchoolCourseLanding | null;
  lockToDestination: boolean;
  schoolAccountLink: string | null;
  schoolAccountReconnectHref: string | null;
  schoolAccountRestricted: boolean;
  identity: TronClassIdentity;
  owner: string;
  active: boolean;
  bindingConsent: TronClassBindingConsent;
  snapshotScope: TronClassSnapshotScope;
  pageSchoolId: string | null;
  tronClassLoginSchoolIds: readonly string[];
}) {
  const [recoveryDrafts, setRecoveryDrafts] = useState<SchoolDraft[]>([]);
  // No hidden editor/DOM remains during verification. Remounting the account
  // requires a fresh school status; recovery still requires the same studentKey
  // and a fresh prepare before the retained text or File handles become visible.
  return active ? (
    <AccountWorkspace
      identity={identity}
      owner={owner}
      recoveryDrafts={recoveryDrafts}
      setRecoveryDrafts={setRecoveryDrafts}
      bindingConsent={bindingConsent}
      snapshotScope={snapshotScope}
      navigation={navigation}
      workLanding={workLanding}
      lockToDestination={lockToDestination}
      pageSchoolId={pageSchoolId}
      tronClassLoginSchoolIds={tronClassLoginSchoolIds}
      schoolAccountLink={schoolAccountLink}
      schoolAccountReconnectHref={schoolAccountReconnectHref}
      schoolAccountRestricted={schoolAccountRestricted}
    />
  ) : null;
}

function AccountWorkspace({
  identity,
  owner,
  recoveryDrafts,
  setRecoveryDrafts,
  bindingConsent,
  snapshotScope,
  navigation,
  workLanding,
  lockToDestination,
  pageSchoolId,
  tronClassLoginSchoolIds,
  schoolAccountLink,
  schoolAccountReconnectHref,
  schoolAccountRestricted,
}: {
  navigation: WorkspaceNavigation;
  workLanding: SchoolCourseLanding | null;
  lockToDestination: boolean;
  schoolAccountLink: string | null;
  schoolAccountReconnectHref: string | null;
  schoolAccountRestricted: boolean;
  identity: TronClassIdentity;
  owner: string;
  recoveryDrafts: SchoolDraft[];
  setRecoveryDrafts: Dispatch<SetStateAction<SchoolDraft[]>>;
  bindingConsent: TronClassBindingConsent;
  snapshotScope: TronClassSnapshotScope;
  pageSchoolId: string | null;
  tronClassLoginSchoolIds: readonly string[];
}) {
  const client = useMemo(() => createTronClassClient(identity), [identity]);
  const agentClient = useMemo(() => createTronClassAgentClient(identity), [identity]);
  const [connection, setConnection] = useState<TronClassConnection | null>(null);
  const connectSchool = workspaceConnectSchool(connection, pageSchoolId, tronClassLoginSchoolIds);
  const canonicalReconnectHref = connectSchool?.schoolId === 'pu' && !schoolAccountLink
    ? schoolAccountReconnectHref : null;
  const legacyConnectSchoolId = !schoolAccountLink && !canonicalReconnectHref && !schoolAccountRestricted
    ? connectSchool?.schoolId ?? null : null;
  const currentLegacyConnectSchoolId = useRef(legacyConnectSchoolId);
  // A captured form callback cannot outlive its current school/login policy.
  useLayoutEffect(() => {
    currentLegacyConnectSchoolId.current = legacyConnectSchoolId;
    return () => { currentLegacyConnectSchoolId.current = null; };
  }, [legacyConnectSchoolId]);
  const connectionSchool = connection ? getTronClassLoginSchool(connection.schoolId) : null;
  const [historyRevision, setHistoryRevision] = useState<string | null>(null);
  const coursePeriod = connection?.revision && historyRevision === connection.revision ? 'ended' : undefined;
  const [loading, setLoading] = useState(true);
  const [epoch, setEpoch] = useState(0);
  const [awaitingBindingConsent, setAwaitingBindingConsent] = useState(false);
  const [error, setError] = useState('');
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [editing, setEditing] = useState(false);
  const showDisabledSchoolNotice = Boolean(
    connection && editing && !connectSchool && connectionSchool
      && !tronClassLoginSchoolIds.includes(connectionSchool.schoolId),
  );
  const [disconnecting, setDisconnecting] = useState(false);
  const connectionControls = useRef<HTMLDetailsElement | null>(null);
  const restoreConnectionControls = useRef(false);
  const [busy, setBusy] = useState(false);
  const [submissionBusy, setSubmissionBusy] = useState(false);
  const draftScope = useRef<{ studentKey: string; revision: string } | null>(null);
  const alive = useRef(true);
  const lock = useRef(false);
  const connectionRequest = useRef(0);
  const connectController = useRef<AbortController | null>(null);
  // A canceled request or rejected transport response does not establish whether
  // the server committed a replacement. Keep only non-secret form context.
  const connectRecovery = useRef<{
    account: string;
    revision: string | null;
    message: string;
  } | null>(null);
  useLayoutEffect(() => {
    if (!restoreConnectionControls.current || editing || disconnecting || !connection?.connected)
      return;
    const controls = connectionControls.current;
    if (!controls) return;
    restoreConnectionControls.current = false;
    controls.open = true;
    controls.querySelector('summary')?.focus();
  }, [connection?.connected, editing, disconnecting]);
  const acceptConnection = useCallback(
    (value: TronClassConnection) => {
      // A fresh, current status can revoke shared reads. Passive cache lookups
      // cannot do this, since their connection object may belong to an old request.
      if (
        !value.connected ||
        (value.expiresAt !== null && Date.parse(value.expiresAt) <= Date.now())
      ) {
        invalidateTronClassSnapshot(snapshotScope);
      }
      const studentKey = verifiedStudentKey(value);
      draftScope.current =
        studentKey && value.revision ? { studentKey, revision: value.revision } : null;
      if (value.connected || !value.account) {
        setRecoveryDrafts((drafts) =>
          studentKey ? drafts.filter((draft) => draft.studentKey === studentKey) : [],
        );
      }
      if (value.connected) bindingConsent.accept(owner, value.revision, value.account);
      setAwaitingBindingConsent(false);
      setConnection(value);
    },
    [bindingConsent, owner, setAwaitingBindingConsent, setRecoveryDrafts, snapshotScope],
  );
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      // An unresolved replacement of the same school account must not pause
      // the workspace. Status compares accounts before consent is paused.
      connectController.current?.abort();
      connectController.current = null;
      lock.current = false;
      draftScope.current = null;
    };
  }, [client, bindingConsent, owner]);
  useEffect(() => {
    let current = true;
    const request = ++connectionRequest.current;
    const controller = new AbortController();
    const snapshotCurrent = captureTronClassSnapshotGuard(snapshotScope);
    void client.status(controller.signal).then(
      (value) => {
        if (!current || request !== connectionRequest.current || !snapshotCurrent()) return;
        setBusy(false);
        const recovery = connectRecovery.current;
        // On a first connection there may be no previously accepted revision.
        // A status read must not silently authorize a different school account.
        if (
          recovery &&
          value.connected &&
          value.account?.trim().toLowerCase() !== recovery.account.toLowerCase()
        ) {
          bindingConsent.changed(owner, recovery.revision, value.account);
        }
        const pause =
          value.connected && !bindingConsent.permits(owner, value.revision, value.account);
        if (pause) {
          invalidateTronClassSnapshot(snapshotScope);
          setAwaitingBindingConsent(true);
          setConnection(value);
        } else acceptConnection(value);
        connectRecovery.current = null;
        setEditing(!value.connected);
        setAccount(value.account ?? recovery?.account ?? '');
        setError(
          pause
            ? 'TronClass 連接已變更。請確認目前的 TronClass 帳號，再繼續讀取課程。'
            : recovery && value.connected && value.revision === recovery.revision
              ? '原有連接仍存在；這次更新未確認，請先核對目前的 TronClass 帳號。'
              : !value.connected && recovery
                ? recovery.message
                : !value.connected && value.account
                  ? 'TronClass 登入已失效，請重新連接後繼續。'
                  : '',
        );
        setLoading(false);
      },
      (reason) => {
        if (!current || request !== connectionRequest.current || !snapshotCurrent()) return;
        invalidateTronClassSnapshot(snapshotScope);
        setBusy(false);
        setError(
          connectRecovery.current
            ? '尚未確認這次連接是否成功。請先重新確認連接，不需要再次輸入密碼。'
            : tronClassErrorMessage(reason),
        );
        setLoading(false);
      },
    );
    return () => {
      current = false;
      controller.abort();
    };
  }, [client, epoch, acceptConnection, bindingConsent, owner, snapshotScope]);

  useEffect(
    () =>
      subscribeTronClassSnapshotInvalidation(snapshotScope, (source) => {
        ++connectionRequest.current;
        connectController.current?.abort();
        connectController.current = null;
        lock.current = false;
        draftScope.current = null;
        setPassword('');
        setBusy(false);
        setSubmissionBusy(false);
        setConnection(null);
        setDisconnecting(false);
        setAwaitingBindingConsent(false);
        setLoading(source === 'remote');
        setError(source === 'remote' ? '' : '課務連接已更新，請重新確認後再讀取。');
        if (source === 'remote') setEpoch((value) => value + 1);
      }),
    [snapshotScope],
  );

  useEffect(() => {
    if (!connection?.connected || !connection.expiresAt) return;
    const expiresAt = Date.parse(connection.expiresAt);
    let timer: number;
    const check = () => {
      window.clearTimeout(timer);
      const remaining = expiresAt - Date.now();
      if (remaining > 0) {
        timer = window.setTimeout(check, Math.min(remaining, 2_147_483_647));
        return;
      }
      invalidateTronClassSnapshot(snapshotScope);
      setConnection({ ...connection, connected: false });
      setEditing(true);
      setError('TronClass 登入已失效，請重新連接後繼續。');
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [connection, snapshotScope]);

  function suspendDraft() {
    // Keep page-memory drafts sealed until the same school identity is verified.
    draftScope.current = null;
  }

  function retainDraft(
    revision: string,
    studentKey: string | null,
    draft: TronClassLocalDraft | null,
    courseId: number,
    homeworkId: number,
  ) {
    const current = draftScope.current;
    if (
      !alive.current ||
      !studentKey ||
      !current ||
      current.revision !== revision ||
      current.studentKey !== studentKey
    )
      return;
    setRecoveryDrafts((values) => {
      const otherDrafts = values.filter(
        (value) =>
          value.studentKey === studentKey &&
          !sameTronClassDraftScope(value.draft, courseId, homeworkId),
      );
      if (!draft) return otherDrafts;
      // The list stops opening a sixth new editor; never evict an existing draft.
      if (otherDrafts.length >= MAX_LOCAL_DRAFTS) return values;
      return [...otherDrafts, { studentKey, draft }];
    });
  }

  function reloadStatus(sourceRevision?: string | null, reason?: unknown) {
    invalidateTronClassSnapshot(snapshotScope);
    ++connectionRequest.current;
    suspendDraft();
    setPassword('');
    setDisconnecting(false);
    if (reason instanceof TronClassRequestError && reason.code === 'TRONCLASS_BINDING_CHANGED')
      bindingConsent.changed(owner, sourceRevision ?? null, connection?.account);
    if (reason instanceof TronClassRequestError && keepsTronClassConnectEntry(reason.code)) {
      // Keep compare-and-set revision and the account/password form. School
      // session expiry and nuni session codes are not a binding wipe.
      setConnection((value) => (value ? { ...value, connected: false } : value));
      setEditing(true);
      setLoading(false);
      setError(
        reason.code === 'TRONCLASS_RECONNECT_REQUIRED'
          ? 'TronClass 登入已失效，請重新連接後繼續。'
          : tronClassErrorMessage(reason),
      );
      return;
    }
    setConnection(null);
    setLoading(true);
    setError('');
    setEpoch((value) => value + 1);
  }

  function onWorkspaceConnectionChanged(reason?: unknown) {
    // A refresh from a revision-scoped view can discover a replacement binding.
    // Keep that status separate from accepting it for coursework and Agent access.
    reloadStatus(connection?.revision, reason);
  }

  async function connect(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !alive.current || schoolAccountLink || canonicalReconnectHref || schoolAccountRestricted ||
      lock.current || submissionBusy || !account.trim() || !password || !connection || !connectSchool ||
      currentLegacyConnectSchoolId.current !== connectSchool.schoolId
    ) return;
    lock.current = true;
    const request = ++connectionRequest.current;
    const controller = new AbortController();
    connectController.current = controller;
    const expectedRevision = connection.revision;
    const suppliedAccount = account.trim();
    invalidateTronClassSnapshot(snapshotScope);
    connectRecovery.current = {
      account: suppliedAccount,
      revision: expectedRevision,
      message: '連接尚未完成。請核對 TronClass 帳號後再試一次。',
    };
    bindingConsent.accept(owner, expectedRevision, suppliedAccount);
    setBusy(true);
    setError('');
    const suppliedPassword = password;
    setPassword('');
    suspendDraft();
    // Retire old reads, downloads and grants before starting a replacement login.
    setConnection({ ...connection, connected: false });
    try {
      const value = await client.connect(
        suppliedAccount,
        suppliedPassword,
        expectedRevision,
        connectSchool.schoolId,
        controller.signal,
      );
      if (!alive.current || controller.signal.aborted || request !== connectionRequest.current)
        return;
      connectRecovery.current = null;
      acceptConnection(value);
      setAccount(value.account ?? '');
      setEditing(!value.connected);
      setDisconnecting(false);
    } catch (reason) {
      if (!alive.current || controller.signal.aborted || request !== connectionRequest.current)
        return;
      if (reason instanceof TronClassRequestError && reason.code === 'TRONCLASS_BINDING_CHANGED') {
        reloadStatus(expectedRevision, reason);
      } else if (
        reason instanceof TronClassRequestError &&
        ['TRONCLASS_INVALID_CREDENTIALS', 'TRONCLASS_INVALID_INPUT'].includes(reason.code)
      ) {
        // Explicit pre-commit rejection: retain the existing reconnect form.
        connectRecovery.current = null;
        setError(tronClassErrorMessage(reason));
      } else {
        // Timeout, network failure, malformed success and generic server errors
        // may follow a committed binding. Never offer another write with its
        // obsolete CAS revision before reading the authoritative status.
        connectRecovery.current = {
          account: suppliedAccount,
          revision: expectedRevision,
          message: tronClassErrorMessage(reason),
        };
        reloadStatus();
      }
    } finally {
      notifyTronClassConnectionSettled(snapshotScope);
      // A late response from a canceled attempt must not unlock a newer one.
      if (connectController.current === controller) {
        connectController.current = null;
        lock.current = false;
        if (alive.current) setBusy(false);
      }
    }
  }

  function cancelConnect() {
    const controller = connectController.current;
    if (!controller) return;
    connectController.current = null;
    ++connectionRequest.current;
    controller.abort();
    lock.current = false;
    setBusy(false);
    // Cancellation cannot reverse a binding committed just before the abort.
    // Read its current revision before allowing another login or showing data.
    reloadStatus();
    notifyTronClassConnectionSettled(snapshotScope);
  }

  async function disconnect() {
    if (lock.current || submissionBusy || !connection) return;
    lock.current = true;
    setBusy(true);
    setError('');
    // Explicit unlink also discards local work even if the request later fails.
    invalidateTronClassSnapshot(snapshotScope);
    const request = ++connectionRequest.current;
    const snapshotCurrent = captureTronClassSnapshotGuard(snapshotScope);
    draftScope.current = null;
    setRecoveryDrafts([]);
    setConnection({ ...connection, connected: false });
    try {
      const value = await client.disconnect(connection.revision);
      if (!alive.current || request !== connectionRequest.current || !snapshotCurrent()) return;
      bindingConsent.accept(owner, value.revision, value.account);
      acceptConnection(value);
      setAccount('');
      setPassword('');
      setEditing(true);
      setDisconnecting(false);
    } catch (reason) {
      if (alive.current && request === connectionRequest.current && snapshotCurrent()) {
        lock.current = false;
        setBusy(false);
        reloadStatus(
          connection.revision,
          reason instanceof TronClassRequestError && reason.code === 'TRONCLASS_BINDING_CHANGED'
            ? reason
            : undefined,
        );
        setError(tronClassErrorMessage(reason));
      }
    } finally {
      notifyTronClassConnectionSettled(snapshotScope);
      if (request === connectionRequest.current) {
        lock.current = false;
        if (alive.current) setBusy(false);
      }
    }
  }

  // Once the binding is verified and idle, coursework is the page's subject;
  // the connection shrinks to one status row and expands again for any change.
  const connectionSettled = !!connection?.connected && !editing && !disconnecting &&
    !loading && !error && !awaitingBindingConsent && !schoolAccountLink && !schoolAccountRestricted;
  // A not-yet-acknowledged handoff also owns document-local text and File handles.
  const preserveLocalWork = recoveryDrafts.length > 0 || !!homeworkLanding(workLanding)?.draftHandoff;
  const compactConnection = navigation.fixedDestination && connectionSettled;
  const ConnectionPanel = compactConnection ? 'details' : 'section';
  return (
    <div className={styles.stack}>
      {connection?.connected && connection.revision && !awaitingBindingConsent && !navigation.current && (
        <div className={styles.tabs} role="group" aria-label="課程期間">
          <button type="button" className={!coursePeriod ? styles.tabActive : ''} aria-pressed={!coursePeriod}
            disabled={busy || submissionBusy} onClick={() => setHistoryRevision(null)}>目前課程</button>
          <button type="button" className={coursePeriod ? styles.tabActive : ''} aria-pressed={!!coursePeriod}
            disabled={busy || submissionBusy} onClick={() => setHistoryRevision(connection.revision)}>歷年課程</button>
        </div>
      )}
      {connection?.connected && connection.revision && !awaitingBindingConsent && (
        <ConnectedWorkspace
          key={JSON.stringify([
            connection.revision,
            navigation.entry,
            coursePeriod ?? 'current',
            // A shallow tab change rewrites ?view= and must keep the open course;
            // a new entry (including /tronclass?tab=attendance) advances `entry`.
            (workLanding && (homeworkLanding(workLanding)
              ? buildTronClassWorkHref(homeworkLanding(workLanding)!)
              : schoolCourseLandingHref(workLanding))) ?? '',
          ])}
          navigation={navigation}
          workLanding={workLanding}
          lockToDestination={lockToDestination}
          coursePeriod={coursePeriod}
          client={client}
          revision={connection.revision}
          owner={owner}
          connection={connection}
          snapshotScope={snapshotScope}
          onConnectionChanged={onWorkspaceConnectionChanged}
          onSubmissionBusy={setSubmissionBusy}
          recoveryDrafts={recoveryDrafts
            .filter((value) => value.studentKey === verifiedStudentKey(connection))
            .map((value) => value.draft)}
          onDiscardDraft={(courseId, homeworkId) =>
            retainDraft(
              connection.revision!,
              verifiedStudentKey(connection),
              null,
              courseId,
              homeworkId,
            )
          }
          onDraftChange={(draft, courseId, homeworkId) =>
            retainDraft(
              connection.revision!,
              verifiedStudentKey(connection),
              draft,
              courseId,
              homeworkId,
            )
          }
        />
      )}
      <ConnectionPanel
        className={`${styles.panel} ${styles.connectionPanel}${connectionSettled ? ` ${styles.connectionSettled}` : ''}`}
        aria-labelledby="tronclass-connection-heading"
      >
        {compactConnection && <summary>TronClass 帳號</summary>}
        <div className={styles.heading}>
          <div>
            <h2 id="tronclass-connection-heading">靜宜大學・玩課雲</h2>
            {connection?.connected && (
              <p className={styles.muted}>
                {connection.userName ? `${connection.userName} · ` : ''}
                {connection.account}
              </p>
            )}
          </div>
          {connection?.connected && <span className={styles.connected}>已連接</span>}
        </div>
        {loading && <p role="status">正在確認 TronClass 連接…</p>}
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {!coursePeriod && recoveryDrafts.length > 0 && !connection?.connected && (
          <div className={styles.notice} role="status">
            <p>本頁暫時保留了作業文字與附件。重新連接同一個 TronClass 帳號後，可以回到剛才的作業。</p>
            <p>關閉或重新整理頁面會清除保留的草稿。</p>
            <button className={styles.textButton} onClick={() => setRecoveryDrafts([])}>
              清除保留的草稿
            </button>
          </div>
        )}
        {!loading && !connection && (
          <button className="btn" onClick={() => reloadStatus()}>
            重新確認連接
          </button>
        )}
        {awaitingBindingConsent && connection?.connected && !editing && !disconnecting && (
          <button
            className="btn"
            onClick={() => {
              acceptConnection(connection);
              setError('');
            }}
          >
            繼續讀取目前帳號的課程
          </button>
        )}
        {showDisabledSchoolNotice && connectionSchool && (
          <p className={styles.muted} role="status">
            這個連接來自{connectionSchool.name}的 TronClass 登入。要更新連接，請登出 nuni 後再用 TronClass 登入一次。
          </p>
        )}
        {schoolAccountLink && !loading && !disconnecting && !busy && !submissionBusy && (
          <Link
            className="btn primary"
            href={schoolAccountLink}
            target={preserveLocalWork ? '_blank' : undefined}
            rel={preserveLocalWork ? 'noopener noreferrer' : undefined}
            aria-label={preserveLocalWork ? '連結學校身分（另開分頁，保留此頁作業草稿）' : undefined}
          >
            連結學校身分
          </Link>
        )}
        {connection && editing && canonicalReconnectHref && !loading && !disconnecting && !busy && !submissionBusy && (
          <Link
            className="btn primary"
            href={canonicalReconnectHref}
            target={preserveLocalWork ? '_blank' : undefined}
            rel={preserveLocalWork ? 'noopener noreferrer' : undefined}
            aria-label={preserveLocalWork ? '重新連接學校帳號（另開分頁，保留此頁作業草稿）' : undefined}
          >
            重新連接學校帳號
          </Link>
        )}
        {schoolAccountRestricted && !loading && !disconnecting && !busy && !submissionBusy && (
          <div role="alert">
            <p>平台管理帳號無法連結學校身分，請使用個人帳號處理課務。</p>
            <Link
              className="btn"
              href="/profile/work"
              target={preserveLocalWork ? '_blank' : undefined}
              rel={preserveLocalWork ? 'noopener noreferrer' : undefined}
              aria-label={preserveLocalWork ? '返回工作區（另開分頁，保留此頁作業草稿）' : undefined}
            >
              返回工作區
            </Link>
          </div>
        )}
        {connection && editing && connectSchool && !schoolAccountLink && !canonicalReconnectHref && !schoolAccountRestricted && (
          <form onSubmit={(event) => void connect(event)} className={styles.form}>
            <p className={styles.muted}>
              使用{connectSchool.name}的 TronClass 帳號與密碼連接。nuni
              會先讀取課程清單，再依你的選擇讀取作業、公告與教材。你可以隨時解除連接。
            </p>
            <p className={styles.muted}>
              {identity.kind === 'platform'
                ? `這筆連接會儲存在目前的 ${ACCOUNT_TERMS.platformAccount}。下次請用同一個 ${ACCOUNT_TERMS.platformAccount}登入。`
                : '這筆連接會儲存在目前登入網頁的帳號。下次請用同一個帳號和登入方式。'}
            </p>
            <fieldset disabled={busy || submissionBusy}>
              <div className={styles.credentials}>
                <label htmlFor="tronclass-account">
                  TronClass 帳號
                  <input
                    id="tronclass-account"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={120}
                    required
                    value={account}
                    onChange={(event) => setAccount(event.target.value)}
                  />
                </label>
                <label htmlFor="tronclass-password">
                  TronClass 密碼
                  <input
                    id="tronclass-password"
                    type="password"
                    autoComplete="current-password"
                    maxLength={512}
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </label>
              </div>
              <div className={styles.actions}>
                <button className="btn primary" type="submit">
                  {busy ? '連接中…' : connection.connected ? '更新連接' : '連接 TronClass'}
                </button>
                {connection.connected && (
                  <button
                    className="btn"
                    type="button"
                    onClick={() => {
                      restoreConnectionControls.current = true;
                      setEditing(false);
                      setPassword('');
                    }}
                  >
                    取消
                  </button>
                )}
              </div>
            </fieldset>
            {busy && (
              <div className={styles.actions}>
                <p role="status" className={styles.muted}>
                  正在登入學校平台，這可能需要一點時間。
                </p>
                <button className="btn" type="button" onClick={cancelConnect}>
                  取消連接
                </button>
              </div>
            )}
          </form>
        )}
        {connection?.connected && !editing && !disconnecting && (
          <details className={styles.connectionSettings} ref={connectionControls}>
            <summary>連線設定</summary>
            <div className={styles.actions}>
              {canonicalReconnectHref && !loading && !busy && !submissionBusy && (
                <Link
                  className="btn"
                  href={canonicalReconnectHref}
                  target={preserveLocalWork ? '_blank' : undefined}
                  rel={preserveLocalWork ? 'noopener noreferrer' : undefined}
                  aria-label={preserveLocalWork ? '重新連接學校帳號（另開分頁，保留此頁作業草稿）' : undefined}
                >
                  重新連接學校帳號
                </Link>
              )}
              {!schoolAccountLink && !canonicalReconnectHref && !schoolAccountRestricted && (
                <button
                  className="btn"
                  disabled={busy || submissionBusy}
                  onClick={() => {
                    setEditing(true);
                    setError('');
                  }}
                >
                  重新連接／更換帳號
                </button>
              )}
              <button
                className={styles.textButton}
                disabled={busy || submissionBusy}
                onClick={() => setDisconnecting(true)}
              >
                解除連接
              </button>
            </div>
          </details>
        )}
        {disconnecting && (
          <div className={styles.notice}>
            <p>解除後會停止同步，已繳交的作業仍會留在 TronClass。</p>
            <div className={styles.actions}>
              <button
                className="btn"
                disabled={busy || submissionBusy}
                onClick={() => void disconnect()}
              >
                {busy ? '處理中…' : '確認解除連接'}
              </button>
              <button
                className={styles.textButton}
                disabled={busy}
                onClick={() => {
                  restoreConnectionControls.current = true;
                  setDisconnecting(false);
                }}
              >
                保留連接
              </button>
            </div>
          </div>
        )}
      </ConnectionPanel>
      {connection?.connected && connection.revision && !awaitingBindingConsent && (
        <details className={styles.agentSettings}>
          <summary>助理的課程存取設定</summary>
          <TronClassAgentAccess
            key={`agent:${connection.revision}`}
            client={agentClient}
            revision={connection.revision}
            onConnectionChanged={onWorkspaceConnectionChanged}
          />
        </details>
      )}
    </div>
  );
}

function ConnectedWorkspace({
  navigation,
  workLanding,
  lockToDestination = false,
  coursePeriod,
  client,
  revision,
  owner,
  connection,
  snapshotScope,
  onConnectionChanged,
  onSubmissionBusy,
  recoveryDrafts,
  onDiscardDraft,
  onDraftChange,
}: {
  navigation: WorkspaceNavigation;
  workLanding: SchoolCourseLanding | null;
  lockToDestination?: boolean;
  coursePeriod?: 'ended';
  client: TronClassClient;
  revision: string;
  owner: string;
  connection: TronClassConnection;
  snapshotScope: TronClassSnapshotScope;
  onConnectionChanged: (reason?: unknown) => void;
  onSubmissionBusy: (busy: boolean) => void;
  recoveryDrafts: TronClassLocalDraft[];
  onDiscardDraft: (courseId: number, homeworkId: number) => void;
  onDraftChange: (draft: TronClassLocalDraft | null, courseId: number, homeworkId: number) => void;
}) {
  const [now, setNow] = useState(Date.now);
  const expiresAt = connection.expiresAt === null ? null : Date.parse(connection.expiresAt);
  const currentLanding = workLanding && workLanding.campus === connection.schoolId &&
    workLanding.revision === revision && schoolCourseLandingHref(workLanding) &&
    (expiresAt === null || expiresAt > now) ? workLanding : null;
  // A direct link selects only from fresh reads for this account and binding.
  const loginRevision = useOptionalNuniSession()?.session?.courseworkRevision;
  const campusOverview =
    !currentLanding &&
    !navigation.fixedDestination &&
    !navigation.current &&
    !coursePeriod &&
    loginRevision === revision &&
    snapshotScope.kind === 'platform';
  const pendingTarget = useRef(currentLanding && !homeworkLanding(currentLanding)
    ? landingTarget(currentLanding) : navigation.intent);
  const [snapshot, setSnapshot] = useState<TronClassSnapshot | null>(() =>
    currentLanding || navigation.intent || coursePeriod || navigation.initialView === 'attendance'
      ? null
      : readTronClassSnapshot(snapshotScope, connection, campusOverview),
  );
  // The snapshot includes a full course directory even for a single-course read.
  // Its directory cannot establish which course an empty activity array covers.
  const [snapshotReadScope, setSnapshotReadScope] = useState<string | null>(currentLanding || navigation.intent ? null : 'all');
  const [courseIndex, setCourseIndex] = useState<TronClassCourseIndex | null>(null);
  const [indexError, setIndexError] = useState('');
  const [directoryNotice, setDirectoryNotice] = useState('');
  const [indexLoading, setIndexLoading] = useState(!currentLanding);
  const [loading, setLoading] = useState(!!currentLanding);
  const [syncError, setSyncError] = useState('');
  const [draftError, setDraftError] = useState('');
  const [landingError, setLandingError] = useState(workLanding && !currentLanding
    ? workLanding.homeworkId !== undefined ? '這個作業入口的學校連接已更新，請從目前課程重新選擇作業。'
      : '這個課程入口的學校連接已更新，請從目前課程重新開啟。' : '');
  const [landingRetry, setLandingRetry] = useState(false);
  const initialCourse = currentLanding
    ? String(currentLanding.courseId)
    : navigation.intent ? String(navigation.intent.courseId) : 'all';
  const [course, setCourse] = useState(initialCourse);
  const currentCourse = useRef(initialCourse);
  const [tab, setTab] = useState<WorkspaceTab>(
    currentLanding && 'tab' in currentLanding
      ? currentLanding.tab === 'activities' || currentLanding.tab === 'grades' ? 'school' : currentLanding.tab
      : navigation.initialView,
  );
  const [query, setQuery] = useState('');
  // Local reading marks never imply acknowledgement by the school's service.
  const [reading, setReading] = useState<{ source: TronClassSnapshot | null; ids: Set<string> }>(
    { source: snapshot, ids: new Set() },
  );
  if (reading.source !== snapshot) setReading({ source: snapshot, ids: new Set() });
  const usesSnapshot = tab !== 'exams' && tab !== 'school' && tab !== 'attendance' && tab !== 'grades';
  const [courseQuery, setCourseQuery] = useState('');
  const [notesCourseId, setNotesCourseId] = useState<number | null>(null);
  const selectedCampus = useOptionalSelectedSchool();
  const [semester, setSemester] = useState('all');
  const [homeworkFilter, setHomeworkFilter] = useState<HomeworkFilter>('all');
  const [submissionBusy, setSubmissionBusy] = useState(false);
  const submissionBusyRef = useRef(false);
  useLayoutEffect(() => {
    submissionBusyRef.current = submissionBusy;
  }, [submissionBusy]);
  const [selected, setSelected] = useState<TronClassHomeworkItem | null>(null);
  const [selectedDraft, setSelectedDraft] = useState<TronClassLocalDraft | undefined>();
  const [draftChoice, setDraftChoice] = useState<IncomingDraft | null>(null);
  const [selectedHandoff, setSelectedHandoff] = useState<IncomingDraft | null>(null);
  const restoredHandoff = useRef<string | null>(null);
  const latestDrafts = useRef(recoveryDrafts);
  useLayoutEffect(() => { latestDrafts.current = recoveryDrafts; }, [recoveryDrafts]);
  const alive = useRef(true);
  const generation = useRef(0);
  const indexGeneration = useRef(0);
  const directorySequence = useRef(0);
  const acceptedDirectorySequence = useRef(0);
  const syncController = useRef<AbortController | null>(null);
  const indexController = useRef<AbortController | null>(null);
  const courseHeading = useRef<HTMLHeadingElement | null>(null);
  const courseSwitcher = useRef<HTMLDetailsElement | null>(null);
  const focusCourseHeading = useRef(false);
  // This page's last cross-course read. Returning from one course restores it
  // with its original read time instead of starting another multi-course read.
  const overview = useRef<TronClassSnapshot | null>(snapshot);
  const openedFrom = useRef<string | null>(null);
  const restoreHomeworkFocus = useRef<{ sourceId: string | null; rowId: string } | null>(null);
  const currentConnectionChanged = useRef(onConnectionChanged);
  useEffect(() => {
    currentConnectionChanged.current = onConnectionChanged;
  }, [onConnectionChanged]);

  // Use the same read as the assignments, not a potentially older course directory.
  const courseworkRoles = new Map(snapshot?.courses.map((item) => [item.id, item.courseRole]));

  function openHomework(
    item: TronClassHomeworkItem,
    updateAddress = true,
    sourceId: string | null = null,
  ) {
    if (submissionBusy || courseworkRoles.get(item.courseId) === 'teacher') return;
    pendingTarget.current = null;
    setDirectoryNotice('');
    const draft = recoveryDrafts.find((value) =>
      sameTronClassDraftScope(value, item.courseId, item.id),
    );
    if (!draft && recoveryDrafts.length >= MAX_LOCAL_DRAFTS) {
      setDraftError(
        `本頁已保留 ${MAX_LOCAL_DRAFTS} 份草稿。請先繼續或清除其中一份，再開啟其他作業。`,
      );
      return;
    }
    setDraftError('');
    if (updateAddress) openedFrom.current = sourceId;
    setDraftChoice(null);
    setSelectedHandoff(null);
    setSelectedDraft(draft);
    setTab('homework');
    setSelected(item);
    if (updateAddress) navigation.replace({ courseId: item.courseId, homeworkId: item.id });
  }


  function incomingScope(landing: TronClassWorkLanding): TronClassDraftHandoffScope | null {
    if (!alive.current || snapshotScope.kind !== 'platform' || owner !== `platform:${snapshotScope.accountId}` ||
      snapshotScope.schoolId !== 'pu' || !connection.connected || connection.schoolId !== 'pu' || landing.campus !== 'pu' ||
      connection.revision !== revision || landing.revision !== revision || !verifiedStudentKey(connection) ||
      (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= Date.now()))) return null;
    return { owner, context: snapshotScope.context, campus: 'pu', revision,
      courseId: landing.courseId, homeworkId: landing.homeworkId };
  }

  function originalDraftUnchanged(incoming: IncomingDraft) {
    const original = latestDrafts.current.find((item) =>
      sameTronClassDraftScope(item, incoming.homework.courseId, incoming.homework.id));
    return original && incoming.originalDraft ? sameLocalDraft(original, incoming.originalDraft)
      : !original && !incoming.originalDraft;
  }

  function currentIncomingDraft(incoming: IncomingDraft, draft = incoming.chosenDraft ?? incoming.draft): boolean {
    const landing = homeworkLanding(currentLanding);
    const scope = landing && incomingScope(landing);
    if (!scope || !incoming.isSourceCurrent() || landing?.draftHandoff !== incoming.id || incoming.generation !== generation.current ||
      scope.owner !== incoming.scope.owner || scope.context !== incoming.scope.context ||
      scope.revision !== incoming.scope.revision || scope.courseId !== incoming.scope.courseId ||
      scope.homeworkId !== incoming.scope.homeworkId || !sameLocalDraft(incoming.chosenDraft ?? incoming.draft, draft)) return false;
    const available = readTronClassDraftHandoff(incoming.id, scope);
    return !!available && sameLocalDraft(available, incoming.draft);
  }

  function incomingUnavailable() {
    setDraftChoice(null);
    setSelected(null);
    setSelectedDraft(undefined);
    setSelectedHandoff(null);
    setLandingError('這份草稿交接已失效，請返回助理重新帶入。');
    setLandingRetry(false);
  }

  function restoreIncomingDraft(incoming: IncomingDraft, keepOriginal = false) {
    if (submissionBusy || !currentIncomingDraft(incoming)) {
      if (!submissionBusy) incomingUnavailable();
      return;
    }
    const existing = latestDrafts.current.find((draft) =>
      sameTronClassDraftScope(draft, incoming.homework.courseId, incoming.homework.id));
    if (!originalDraftUnchanged(incoming)) {
      setDraftChoice({ ...incoming, originalDraft: existing });
      setDraftError('原草稿已更新，請重新選擇要接續的草稿。');
      return;
    }
    if (!existing && latestDrafts.current.length >= MAX_LOCAL_DRAFTS) {
      setDraftError(`本頁已保留 ${MAX_LOCAL_DRAFTS} 份草稿。請先繼續或清除其中一份，再開啟其他作業。`);
      setLandingRetry(true);
      return;
    }
    setDraftError('');
    setDraftChoice(null);
    restoredHandoff.current = null;
    const chosenDraft = keepOriginal ? existing : incoming.draft;
    if (!chosenDraft) { incomingUnavailable(); return; }
    setSelectedHandoff({ ...incoming, chosenDraft });
    setSelectedDraft(chosenDraft);
    setSelected(incoming.homework);
  }

  function openLandingDraft(item: TronClassHomeworkItem, landing: TronClassWorkLanding, request: number) {
    const scope = incomingScope(landing);
    if (!scope || !landing.draftHandoff) { incomingUnavailable(); return; }
    const existing = latestDrafts.current.find((draft) => sameTronClassDraftScope(draft, item.courseId, item.id));
    if (!existing && latestDrafts.current.length >= MAX_LOCAL_DRAFTS) {
      setDraftError(`本頁已保留 ${MAX_LOCAL_DRAFTS} 份草稿。請先繼續或清除其中一份，再開啟其他作業。`);
      setLandingRetry(true);
      return;
    }
    // The URL carries only an opaque handle. Read its private draft only after
    // this exact homework and the complete current course read have succeeded.
    const draft = readTronClassDraftHandoff(landing.draftHandoff, scope);
    if (!draft) { incomingUnavailable(); return; }
    const incoming = { id: landing.draftHandoff, scope, draft, originalDraft: existing, homework: item, generation: request,
      isSourceCurrent: captureTronClassSnapshotGuard(snapshotScope) };
    if (existing && !sameLocalDraft(existing, draft)) setDraftChoice(incoming);
    else restoreIncomingDraft(incoming);
  }

  function acknowledgeIncomingDraft(incoming: IncomingDraft, draft: TronClassLocalDraft) {
    if (restoredHandoff.current === incoming.id) return true;
    if (!currentIncomingDraft(incoming, draft) || !originalDraftUnchanged(incoming) || !acknowledgeTronClassDraftHandoff(incoming.id, incoming.scope)) {
      incomingUnavailable();
      return false;
    }
    restoredHandoff.current = incoming.id;
    // Retention starts only after the fresh prepare restored the exact local
    // content. A failed preparation must leave the prior local draft intact.
    onDraftChange(draft, draft.courseId, draft.homeworkId);
    return true;
  }

  async function sync(scope = course, replace = false, landing?: SchoolCourseLanding) {
    if (coursePeriod && scope === 'all') return;
    const request = ++generation.current;
    const directoryOrder = ++directorySequence.current;
    syncController.current?.abort();
    const controller = new AbortController();
    syncController.current = controller;
    const snapshotCurrent = captureTronClassSnapshotGuard(snapshotScope);
    setLoading(true);
    setSyncError('');
    setDirectoryNotice('');
    if (!landing && (draftChoice || (selectedHandoff && restoredHandoff.current !== selectedHandoff.id))) {
      setDraftChoice(null);
      setSelected(null);
      setSelectedDraft(undefined);
      setSelectedHandoff(null);
      setLandingRetry(!!currentLanding);
    }
    if (landing) {
      setLandingError('');
      setLandingRetry(false);
      setDraftChoice(null);
      setSelected(null);
      setSelectedDraft(undefined);
      setSelectedHandoff(null);
    }
    if (replace) {
      setSnapshot(null);
      setSnapshotReadScope(null);
    }
    const fullOverview = campusOverview && scope === 'all';
    try {
      let value = await client.sync(
        scope === 'all' ? undefined : Number(scope),
        controller.signal,
        courseIndex?.revision ?? snapshot?.revision ?? revision,
        fullOverview,
        coursePeriod,
      );
      if (!alive.current || request !== generation.current || !snapshotCurrent()) return;
      if (value.revision !== revision) {
        invalidateTronClassSnapshot(snapshotScope);
        ++generation.current;
        overview.current = null;
        setSnapshot(null);
        currentConnectionChanged.current();
        return;
      }
      if (scope === 'all') {
        // A backend cache or another mounted reader may finish out of order.
        // Keep this page on the same newest display version as the other views.
        const remembered = readTronClassSnapshot(snapshotScope, connection);
        if (
          remembered &&
          (Date.parse(remembered.fetchedAt) > Date.parse(value.fetchedAt) ||
            (!fullOverview && remembered.fetchedAt === value.fetchedAt))
        ) {
          value = remembered;
          if (fullOverview && !readTronClassSnapshot(snapshotScope, connection, true)) {
            value = { ...remembered, partial: true };
            setDirectoryNotice('目前顯示較新的作業資料。公告、教材與其他活動尚待更新。');
          }
        } else publishTronClassSnapshot(snapshotScope, revision, value, fullOverview ? 'overview' : 'all');
        overview.current = value;
      } else if (!coursePeriod) invalidateTronClassSnapshot(snapshotScope);
      const requested = landing ? null : pendingTarget.current;
      if (requested && scope === String(requested.courseId)) {
        if (!value.courses.some((item) => item.id === requested.courseId)) {
          setSnapshot(null);
          if (!navigation.fixedDestination) {
            currentCourse.current = 'all';
            setCourse('all');
          }
          setDirectoryNotice(
            navigation.fixedDestination
              ? '目前無法存取這門課程，請回到我的課程重新確認。'
              : '這次未取得連結指定的課程，請重新讀取課程清單。',
          );
          return;
        }
        if (requested.homeworkId) {
          const item = value.homework.find(
            (row) => row.courseId === requested.courseId && row.id === requested.homeworkId,
          );
          const role = value.courses.find((entry) => entry.id === requested.courseId)?.courseRole;
          if (item && role === 'teacher') {
            pendingTarget.current = null;
            setDirectoryNotice('這是你的授課作業，請從作業清單開啟校方教學頁面。');
          } else if (item && role !== 'student' && navigation.fixedDestination) {
            pendingTarget.current = null;
            setDirectoryNotice('目前無法確認這份作業的個人繳交權限。');
          } else if (item) openHomework(item, false);
          else setDirectoryNotice(
            navigation.fixedDestination
              ? '這次未取得指定作業，請重新讀取這門課。'
              : '這次未取得連結指定的作業，可重新讀取這門課。',
          );
        } else pendingTarget.current = null;
      }
      const homeworkTarget = homeworkLanding(landing);
      if (landing && homeworkTarget) {
        const matches = value.homework.filter((row) => row.courseId === homeworkTarget.courseId && row.id === homeworkTarget.homeworkId);
        const item = matches.length === 1 ? matches[0] : undefined;
        const incomplete = value.courses.filter((entry) => entry.id === homeworkTarget.courseId).length !== 1 ||
          value.errors.some((issue) =>
            (issue.area === 'courses' || issue.area === 'homework') &&
            (issue.courseId === null || issue.courseId === homeworkTarget.courseId)) ||
          (!!homeworkTarget.draftHandoff && (value.partial || value.errors.length > 0));
        if (incomplete || !item) {
          setLandingError(incomplete ? '這份作業尚未讀取完整，請重新開啟。' : '目前未取得這份作業，請重新開啟或選擇其他作業。');
          setLandingRetry(true);
        } else if (homeworkTarget.draftHandoff) openLandingDraft(item, homeworkTarget, request);
        else openHomework(item, false);
      }
      setSnapshot(value);
      setSnapshotReadScope(scope);
      if (landing && !homeworkTarget) {
        const tab = landingTab(landing);
        const incomplete = value.courses.filter((row) => row.id === landing.courseId).length !== 1 ||
          value.errors.some((issue) => (issue.area === 'courses' || issue.area === tab) &&
            (issue.courseId === null || issue.courseId === landing.courseId));
        if (incomplete) {
          setLandingError('這門課程尚未讀取完整，請重新開啟。');
          setLandingRetry(true);
        }
      }
      if (directoryOrder >= acceptedDirectorySequence.current) {
        acceptedDirectorySequence.current = directoryOrder;
        const errors = value.errors
          .filter((issue) => issue.area === 'courses' && issue.courseId === null)
          .map((issue) => ({ courseId: null, area: 'courses' as const, message: issue.message }));
        // A single-course sync still returns the full course directory. Retire
        // the remembered overview if a newer complete directory proves that a
        // course was removed or its course role changed.
        const rememberedOverview = overview.current;
        if (scope !== 'all' && rememberedOverview && errors.length === 0 &&
          Date.parse(value.fetchedAt) >= Date.parse(rememberedOverview.fetchedAt)) {
          const availableCourses = new Map(value.courses.map((item) => [item.id, item.courseRole ?? 'unknown']));
          if (rememberedOverview.courses.some((item) =>
            availableCourses.get(item.id) !== (item.courseRole ?? 'unknown'))) {
            overview.current = null;
            setDirectoryNotice('課程清單已變更，先前的跨課程作業已收起。');
          }
        }
        setCourseIndex({
          kind: 'course-index',
          revision: value.revision,
          fetchedAt: value.fetchedAt,
          courses: value.courses,
          errors,
          partial: errors.length > 0,
        });
        setIndexError('');
      }
    } catch (reason) {
      if (!alive.current || request !== generation.current || !snapshotCurrent()) return;
      if (reason instanceof TronClassRequestError && isTronClassActorRevoked(reason.code)) {
        invalidateTronClassSnapshot(snapshotScope);
        ++generation.current;
        ++indexGeneration.current;
        syncController.current?.abort();
        indexController.current?.abort();
        overview.current = null;
        setSnapshot(null);
        setSelected(null);
        setSelectedDraft(undefined);
        setDraftChoice(null);
        setSelectedHandoff(null);
        currentConnectionChanged.current(reason);
      } else {
        setSyncError(tronClassErrorMessage(reason));
        if (landing) setLandingRetry(true);
      }
    } finally {
      if (alive.current && request === generation.current) setLoading(false);
    }
  }

  async function loadCourseIndex() {
    const request = ++indexGeneration.current;
    const directoryOrder = ++directorySequence.current;
    indexController.current?.abort();
    const controller = new AbortController();
    indexController.current = controller;
    const snapshotCurrent = captureTronClassSnapshotGuard(snapshotScope);
    setIndexLoading(true);
    setIndexError('');
    setDirectoryNotice('');
    try {
      const value = await client.courses(
        controller.signal,
        courseIndex?.revision ?? snapshot?.revision ?? revision,
        coursePeriod,
      );
      if (!alive.current || request !== indexGeneration.current || !snapshotCurrent()) return;
      if (value.revision !== revision) {
        currentConnectionChanged.current();
        return;
      }
      if (directoryOrder >= acceptedDirectorySequence.current) {
        acceptedDirectorySequence.current = directoryOrder;
        const retained = [snapshot, overview.current, coursePeriod ? null : readTronClassSnapshot(snapshotScope, connection)].filter(
          (item): item is TronClassSnapshot => item !== null,
        );
        // An older directory cannot revoke membership confirmed by a newer
        // coursework read. Partial coverage cannot establish removal either.
        const hasNewerRead = [courseIndex, ...retained].some(
          (item) => item !== null && Date.parse(item.fetchedAt) > Date.parse(value.fetchedAt),
        );
        if (hasNewerRead && !pendingTarget.current) return;
        if (!hasNewerRead && !value.partial && value.errors.length === 0) {
          const availableCourses = new Map(
            value.courses.map((item) => [item.id, item.courseRole ?? 'unknown']),
          );
          if (
            (currentCourse.current !== 'all' && !availableCourses.has(Number(currentCourse.current))) ||
            (!navigation.fixedDestination && retained.some((item) =>
              item.courses.some(
                (entry) =>
                  !availableCourses.has(entry.id) ||
                  availableCourses.get(entry.id) !== (entry.courseRole ?? 'unknown'),
              ),
            ))
          ) {
            ++generation.current;
            syncController.current?.abort();
            invalidateTronClassSnapshot(snapshotScope);
            overview.current = null;
            setSnapshot(null);
            setSelected(null);
            setSelectedDraft(undefined);
            setDraftChoice(null);
            setSelectedHandoff(null);
            setLandingRetry(false);
            if (!navigation.fixedDestination) {
              currentCourse.current = 'all';
              setCourse('all');
            }
            setQuery('');
            setCourseQuery('');
            setSemester('all');
            setHomeworkFilter('all');
            setTab((current) => (current === 'attendance' ? 'attendance' : 'homework'));
            setLoading(false);
            setSyncError('');
            setDraftError('');
            focusCourseHeading.current = true;
            if (!pendingTarget.current && !navigation.fixedDestination) navigation.replace(null);
            setDirectoryNotice(
              navigation.fixedDestination
                ? '目前無法存取這門課程，請回到我的課程重新確認。'
                : '課程清單已變更，先前的課務已收起。請選擇目前的課程，或重新讀取跨課程作業。',
            );
          }
        }
        setCourseIndex(previous => {
          if (!value.partial && value.errors.length === 0) return value;
          // A partial index cannot establish that a previously checked course was removed.
          // Keep it selectable, but every private panel still revalidates its own scope.
          const remembered = previous?.courses ?? snapshot?.courses ?? [];
          const combined = new Map(remembered.map(item => [item.id, item]));
          for (const item of value.courses) combined.set(item.id, item);
          return { ...value, courses: [...combined.values()] };
        });
        const requested = pendingTarget.current;
        if (requested) {
          if (value.courses.some((item) => item.id === requested.courseId)) {
            currentCourse.current = String(requested.courseId);
            setCourse(String(requested.courseId));
            setTab(requested.view ?? 'homework');
            focusCourseHeading.current = true;
            if (requested.view === 'exams' || requested.view === 'attendance')
              pendingTarget.current = null;
            else void sync(String(requested.courseId), true);
          } else {
            ++generation.current;
            syncController.current?.abort();
            if (!navigation.fixedDestination) {
              currentCourse.current = 'all';
              setCourse('all');
            }
            setSnapshot(null);
            setLoading(false);
            setDirectoryNotice(
              navigation.fixedDestination
                ? (value.partial ? '課程清單尚未完整取得，請重新讀取。' : '目前無法存取這門課程，請回到我的課程重新確認。')
                : '這次未取得連結指定的課程，請重新讀取課程清單。',
            );
          }
        }
      }
    } catch (reason) {
      if (!alive.current || request !== indexGeneration.current || !snapshotCurrent()) return;
      if (reason instanceof TronClassRequestError && isTronClassActorRevoked(reason.code)) {
        invalidateTronClassSnapshot(snapshotScope);
        ++generation.current;
        ++indexGeneration.current;
        syncController.current?.abort();
        indexController.current?.abort();
        overview.current = null;
        setSnapshot(null);
        setSelected(null);
        setSelectedDraft(undefined);
        setDraftChoice(null);
        setSelectedHandoff(null);
        currentConnectionChanged.current(reason);
      } else if (directoryOrder >= acceptedDirectorySequence.current)
        setIndexError(tronClassErrorMessage(reason));
    } finally {
      if (alive.current && request === indexGeneration.current) setIndexLoading(false);
    }
  }

  useEffect(() => {
    alive.current = true;
    // Keep a link's retry inside this verified binding. A replacement binding
    // or login refresh must not reopen an editor from an earlier session.
    if (workLanding && !currentLanding) {
      pendingTarget.current = null;
      if (navigation.current && !navigation.fixedDestination) navigation.replace(null);
    } else if (pendingTarget.current) navigation.consume();
    else if (navigation.current && !navigation.fixedDestination) navigation.replace(null);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a verified binding starts its requested read
    if (currentLanding) void sync(String(currentLanding.courseId), true, currentLanding);
    else {
      void loadCourseIndex();
      if (campusOverview) void sync('all');
    }
    return () => {
      alive.current = false;
      syncController.current?.abort();
      indexController.current?.abort();
    };
    // The enclosing key is the verified account/binding revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, revision, campusOverview, coursePeriod]);

  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 60_000);
    window.addEventListener('focus', update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
    };
  }, []);

  const courses = courseIndex?.courses ?? snapshot?.courses ?? [];
  const selectedCourse = courses.find((item) => String(item.id) === course);
  // The course index names one school's TronClass; teaching links go back to that school.
  const courseSchoolOrigin = (courseId: number): string => {
    const found = courses.find((item) => item.id === courseId);
    return (found && tronClassListedOriginOf(found.href, `/course/${courseId}/content`)) ?? PU_TRONCLASS_LOGIN_SCHOOL.lmsOrigin;
  };
  const CourseHeading = navigation.fixedDestination ? 'h1' : 'h2';
  const showingDirectory = course === 'all' && (tab === 'attendance' || (!snapshot && !loading));
  const showCourseList = showingDirectory || (campusOverview && course === 'all');
  const semesters = [
    ...new Set(courses.map((item) => item.semester).filter((value): value is string => !!value)),
  ];
  const directoryCourses = courses.filter(
    (item) =>
      (semester === 'all' || item.semester === semester) &&
      `${item.name} ${tronClassCourseMeta(item)}`
        .toLocaleLowerCase()
        .includes(courseQuery.trim().toLocaleLowerCase()),
  );
  useLayoutEffect(() => {
    if (selected) return;
    const target = restoreHomeworkFocus.current;
    if (target) {
      restoreHomeworkFocus.current = null;
      const source = target.sourceId ? document.getElementById(target.sourceId) : null;
      const row = document.getElementById(target.rowId);
      const button = [source, row].find(
        (element) => element instanceof HTMLButtonElement && !element.disabled,
      );
      (button ?? courseHeading.current)?.focus();
    } else if (focusCourseHeading.current) courseHeading.current?.focus();
    focusCourseHeading.current = false;
  }, [course, showingDirectory, selected]);
  const includes = (item: { courseId: number | null; title: string; courseName: string }) =>
    (course === 'all' || String(item.courseId) === course) &&
    `${item.title} ${item.courseName}`
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase());
  const matchingHomework = snapshot?.homework.filter(includes) ?? [];
  const selectedCourseworkRole = selected ? courseworkRoles.get(selected.courseId) : undefined;
  // Retire the student editor in this render when the source context changes.
  if (selected && selectedCourseworkRole === 'teacher') {
    setSelected(null);
    setSelectedDraft(undefined);
  }
  const homeworkState = (item: TronClassHomeworkItem) =>
    tronClassCourseworkState(item, now, courseworkRoles.get(item.courseId));
  const homeworkCounts: Record<HomeworkFilter, number> = {
    all: matchingHomework.length,
    pending: 0,
    overdue: 0,
    unknown: 0,
    submitted: 0,
    teaching: 0,
  };
  for (const item of matchingHomework) homeworkCounts[homeworkState(item)]++;
  const homework = matchingHomework
    .filter((item) => homeworkFilter === 'all' || homeworkState(item) === homeworkFilter)
    .sort((left, right) => compareTronClassCoursework(left, right, now, courseworkRoles));
  const announcements = snapshot?.announcements.filter(item =>
    includes(item) || (String(item.courseId) === course &&
      item.content.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  ) ?? [];
  const materials = snapshot?.materials.filter(includes) ?? [];
  const count =
    tab === 'homework'
      ? homework.length
      : tab === 'announcements'
        ? announcements.length
        : materials.length;
  function selectCourse(value: string, resumeHomeworkId?: number) {
    if (submissionBusyRef.current) return;
    const nextTab = !resumeHomeworkId && tab === 'attendance' ? 'attendance' : 'homework';
    const target =
      value === 'all' ? null : { courseId: Number(value), homeworkId: resumeHomeworkId,
        ...(nextTab === 'attendance' ? { view: 'attendance' as const } : {}) };
    pendingTarget.current = resumeHomeworkId ? target : null;
    openedFrom.current = resumeHomeworkId ? `tronclass-resume-${value}-${resumeHomeworkId}` : null;
    setDirectoryNotice('');
    setDraftError('');
    focusCourseHeading.current = true;
    setSelected(null);
    setSelectedDraft(undefined);
    setQuery('');
    setHomeworkFilter('all');
    setTab(nextTab);
    setNow(Date.now());
    currentCourse.current = value;
    setCourse(value);
    if (courseSwitcher.current) courseSwitcher.current.open = false;
    navigation.replace(target, value === 'all');
    if (value !== 'all') {
      if (nextTab === 'attendance') {
        ++generation.current;
        syncController.current?.abort();
        setSnapshot(null);
        setSnapshotReadScope(null);
        setLoading(false);
        setSyncError('');
        return;
      }
      void sync(value, true);
      return;
    }
    // Explicit return to the directory retires a pending single-course read.
    ++generation.current;
    syncController.current?.abort();
    // Leaving a course restores this page's last overview with its original
    // read time; asking again from the overview itself puts it away.
    if (course === 'all') overview.current = null;
    const restored = overview.current?.revision === revision ? overview.current : null;
    setSnapshot(restored);
    setSnapshotReadScope(restored ? 'all' : null);
    setLoading(false);
    setSyncError('');
    setTab(navigation.initialView);
    if (coursePeriod) void loadCourseIndex();
  }

  function showTab(value: typeof tab, keepSearch = false) {
    if (submissionBusyRef.current) return;
    pendingTarget.current = null;
    setDirectoryNotice('');
    setSelected(null);
    setSelectedDraft(undefined);
    setTab(value);
    if (value === 'attendance' || value === 'exams' || value === 'grades') {
      ++generation.current;
      syncController.current?.abort();
      setLoading(false);
      setSyncError('');
    }
    if (
      value !== 'exams' &&
      value !== 'attendance' &&
      value !== 'grades' &&
      (!snapshot || (value === 'school' && snapshotReadScope !== course)) &&
      !loading
    )
      void sync();
    if (!keepSearch) setQuery('');
    navigation.replace(
      course === 'all'
        ? null
        : {
            courseId: Number(course),
            ...(value === 'homework' || value === 'grades' ? {} : { view: value }),
          },
    );
  }

  const courseSelector = (
    <label htmlFor="tronclass-course">
      課程
      <select
        id="tronclass-course"
        value={course}
        disabled={submissionBusy}
        onChange={(event) => selectCourse(event.target.value)}
      >
        <option value="all">{course === 'all' && snapshot ? '跨課程作業' : '課程清單'}</option>
        {courses.map((item) => (
          <option key={item.id} value={item.id}>
            {tronClassCourseLabel(item)}
          </option>
        ))}
      </select>
    </label>
  );
  const readCourseworkButton = usesSnapshot && (!coursePeriod || course !== 'all') && (
    <button
      className="btn"
      aria-label={course === 'all' ? undefined : '重新讀取這門課'}
      disabled={loading || submissionBusy}
      onClick={() => {
        if (course === 'all') {
          pendingTarget.current = null;
          setTab('homework');
          if (!selected) navigation.replace(null);
          setCourseQuery('');
          setSemester('all');
        }
        setNow(Date.now());
        void sync();
      }}
    >
      {course === 'all' ? (campusOverview ? '更新課務' : '讀取跨課程作業') : '重新整理'}
    </button>
  );
  const refreshCourseIndexButton = (
    <button
      className={styles.textButton}
      aria-label="重新讀取課程清單"
      disabled={indexLoading || submissionBusy}
      onClick={() => {
        setCourseQuery('');
        setSemester('all');
        void loadCourseIndex();
      }}
    >
      {showingDirectory ? '重新整理' : '重新讀取課程清單'}
    </button>
  );

  const assignmentPanel = selected && selectedCourseworkRole !== 'teacher' ? (
        <TronClassAssignment
          key={JSON.stringify([
            owner,
            verifiedStudentKey(connection),
            revision,
            selected.courseId,
            selected.id,
            selectedHandoff?.id ?? '',
          ])}
          client={client}
          revision={revision}
          owner={owner}
          homework={selected}
          anchored={lockToDestination}
          studentKey={verifiedStudentKey(connection)}
          initialDraft={selectedDraft}
          canRestoreDraft={selectedHandoff ? (draft) => currentIncomingDraft(selectedHandoff, draft) : undefined}
          onDraftRestored={selectedHandoff ? (draft) => acknowledgeIncomingDraft(selectedHandoff, draft) : undefined}
          onDraftChange={(draft) => {
            if (selectedHandoff && restoredHandoff.current !== selectedHandoff.id) return;
            onDraftChange(draft, selected.courseId, selected.id);
          }}
          onClose={() => {
            if (submissionBusyRef.current) return;
            restoreHomeworkFocus.current = {
              sourceId: openedFrom.current,
              rowId: `tronclass-homework-${selected.courseId}-${selected.id}`,
            };
            if (selectedHandoff && restoredHandoff.current !== selectedHandoff.id)
              setLandingRetry(!!currentLanding);
            setSelectedHandoff(null);
            showTab('homework', true);
          }}
          onBusy={(value) => {
            setSubmissionBusy(value);
            onSubmissionBusy(value);
          }}
          onConnectionChanged={onConnectionChanged}
          onSubmitted={() => {
            if (selectedHandoff && restoredHandoff.current !== selectedHandoff.id)
              setLandingRetry(!!currentLanding);
            invalidateTronClassSnapshot(snapshotScope);
            ++generation.current;
            setLoading(false);
            if (overview.current) overview.current = { ...overview.current, homework: overview.current.homework.map((item) =>
              item.id === selected.id && item.courseId === selected.courseId ? { ...item, submitted: true } : item) };
            setSnapshot((value) =>
              value
                ? {
                    ...value,
                    homework: value.homework.map((item) =>
                      item.id === selected.id && item.courseId === selected.courseId
                        ? { ...item, submitted: true }
                        : item,
                    ),
                  }
                : value,
            );
          }}
        />
  ) : null;

  if (selected && selectedCourseworkRole !== 'teacher' && lockToDestination) {
    return (
      <>
        {!submissionBusy && (
          <section className={styles.panel} aria-labelledby="tronclass-courses-heading">
            <div className={`${styles.heading} ${styles.courseHeading}`}>
              <div>
                <CourseHeading ref={courseHeading} id="tronclass-courses-heading" tabIndex={-1}>
                  {selectedCourse?.name ?? '課程內容'}
                </CourseHeading>
                {selectedCourse && (
                  <p className={styles.courseMeta}>
                    {tronClassCourseMeta(selectedCourse)}
                    {tronClassCourseMeta(selectedCourse) ? ' · ' : ''}
                    <span>{tronClassCourseRoleLabel(selectedCourse.courseRole)}</span>
                  </p>
                )}
                {snapshot && (
                  <p className={styles.sourceStamp}>
                    課務資料讀取於 {tronClassTime(snapshot.fetchedAt)}
                    {snapshot.partial ? ' · 部分資料待確認' : ''}
                  </p>
                )}
              </div>
              <div className={styles.directoryActions}>
                <details
                  ref={courseSwitcher}
                  className={styles.courseSwitcher}
                  onKeyDown={(event) => {
                    if (event.key !== 'Escape' || !event.currentTarget.open) return;
                    event.preventDefault();
                    event.stopPropagation();
                    event.currentTarget.open = false;
                    event.currentTarget.querySelector('summary')?.focus();
                  }}
                >
                  <summary>切換課程</summary>
                  <div className={`${styles.filters} ${styles.courseSwitcherControls}`}>
                    {courseSelector}
                    {refreshCourseIndexButton}
                  </div>
                </details>
                {readCourseworkButton}
              </div>
            </div>
            {syncError && (
              <p className={styles.error} role="alert">
                {syncError}
              </p>
            )}
            {landingError && <p className={styles.error} role="alert">{landingError}</p>}
            {landingRetry && currentLanding && <button className="btn"
              disabled={loading || submissionBusy}
              onClick={() => void sync(String(currentLanding.courseId), true, currentLanding)}>
              {currentLanding.homeworkId !== undefined ? '重新開啟作業' : '重新開啟課程'}
            </button>}
          </section>
        )}
        {assignmentPanel}
      </>
    );
  }

  const courseTabs = (campusOverview && course === 'all'
    ? (['homework', 'announcements', 'materials'] as const)
    : selectedCourse?.courseRole === 'student'
      ? (['homework', 'materials', 'exams', 'attendance', 'announcements', 'grades', 'school'] as const)
      : (['homework', 'materials', 'exams', 'attendance', 'announcements', 'school'] as const)
  );
  const tabHref = (value: (typeof courseTabs)[number]) => {
    const courseId = selectedCourse?.id ?? navigation.intent?.courseId ?? Number(course);
    const schoolTab = value === 'school' ? 'activities' : value;
    return schoolCourseHref(courseId, { tab: schoolTab });
  };
  const tabLabel = (value: (typeof courseTabs)[number]) =>
    value === 'homework' ? '作業'
      : value === 'announcements' ? '公告'
        : value === 'materials' ? '教材'
          : value === 'exams' ? '測驗'
            : value === 'attendance' ? '點名'
              : value === 'grades' ? '成績'
                : '成績與其他活動';

  const notesStudent = verifiedStudentKey(connection);
  const notesCourse = notesStudent && connection.revision === revision && !indexError &&
    (!selectedCampus || (!selectedCampus.loading && selectedCampus.catalogStatus === 'ready' &&
      (!selectedCampus.selectedSchoolId || selectedCampus.selectedSchoolId === connection.schoolId))) &&
    (expiresAt === null || expiresAt > now) && courseIndex?.revision === revision
      ? courseIndex.courses.find(item => String(item.id) === course) : undefined;
  if (notesCourse && notesCourseId === notesCourse.id && notesStudent) {
    return <CourseNotes scope={{ source: 'tronclass', ownerId: JSON.stringify([owner, notesStudent]),
      schoolId: connection.schoolId, courseId: String(notesCourse.id) }}
      courseName={notesCourse.name} onBack={() => setNotesCourseId(null)} />;
  }

  return (
    <>
      {campusOverview && courses.length > 0 && (
        <section className={styles.panel} aria-label="TronClass 課表">
          <h2>TronClass 課表</h2>
          <TronClassScheduleList courses={courses} />
        </section>
      )}
    <section
      className={`${styles.panel}${course !== 'all' && tab === 'homework' ? ` ${styles.courseHomework}` : ''}`}
      aria-labelledby="tronclass-courses-heading"
    >
      <div className={`${styles.heading} ${showingDirectory ? styles.directoryHeading : styles.courseHeading}`}>
        <div>
          <CourseHeading ref={courseHeading} id="tronclass-courses-heading" tabIndex={-1}>
            {course !== 'all'
              ? (selectedCourse?.name ?? '課程內容')
              : coursePeriod ? '歷年課程' : snapshot || loading
                ? '跨課程作業'
                : '我的課程'}
          </CourseHeading>
          {selectedCourse && !navigation.fixedDestination && (
            <p className={styles.courseMeta}>
              {tronClassCourseMeta(selectedCourse)}
              {tronClassCourseMeta(selectedCourse) ? ' · ' : ''}
              <span>{tronClassCourseRoleLabel(selectedCourse.courseRole)}</span>
            </p>
          )}
          {course === 'all' && !snapshot && (
            <p className={styles.muted}>
              {courseIndex || snapshot
                ? `清單更新於 ${tronClassTime(courseIndex?.fetchedAt ?? snapshot!.fetchedAt)}`
                : indexLoading
                  ? '正在讀取課程清單…'
                  : '尚未取得課程清單。'}
            </p>
          )}
          {usesSnapshot && snapshot && (
            <p className={styles.sourceStamp}>
              課務資料讀取於 {tronClassTime(snapshot.fetchedAt)}
              {snapshot.partial ? ' · 部分資料待確認' : ''}
            </p>
          )}
        </div>
        <div className={styles.directoryActions}>
          {notesCourse && <button type="button" className="btn" onClick={() => setNotesCourseId(notesCourse.id)}>課程筆記</button>}
          {!showingDirectory && !navigation.fixedDestination && (
            <>
              {course === 'all' && (
                <button className="btn" disabled={submissionBusy} onClick={() => selectCourse('all')}>
                  收起跨課程作業
                </button>
              )}
              <button className="btn" disabled={submissionBusy} onClick={() => selectCourse('all')}>
                返回課程清單
              </button>
            </>
          )}
          {showingDirectory || navigation.fixedDestination ? refreshCourseIndexButton : null}
        </div>
      </div>
      {usesSnapshot && syncError && (
        <p className={styles.error} role="alert">
          {syncError}
        </p>
      )}
      {draftError && (
        <p className={styles.error} role="alert">
          {draftError}
        </p>
      )}
      {landingError && <p className={styles.error} role="alert">{landingError}</p>}
      {landingRetry && currentLanding && (
        <button className="btn" disabled={loading || submissionBusy}
          onClick={() => void sync(String(currentLanding.courseId), true, currentLanding)}>
          {currentLanding.homeworkId !== undefined ? '重新開啟作業' : '重新開啟課程'}
        </button>
      )}
      {usesSnapshot && syncError && snapshot && (
        <p className={styles.notice} role="status">
          這次讀取未完成，以下保留上次取得的資料。請依上方讀取時間核對，或重新讀取。
        </p>
      )}
      {indexError && (
        <div className={styles.notice}>
          <p role="alert">課程清單：{indexError}</p>
        </div>
      )}
      {directoryNotice && (
        <p className={styles.notice} role="status">
          {directoryNotice}
        </p>
      )}
      {draftChoice && currentLanding && (
        <section className={styles.panel} aria-labelledby="tronclass-draft-choice-heading">
          <h2 id="tronclass-draft-choice-heading">選擇要接續的草稿</h2>
          <button type="button" className="btn" disabled={submissionBusy || loading}
            onClick={() => window.history.back()}>返回作業準備</button>
          <h3>這份作業已有草稿</h3>
          <p role="alert">{draftChoice.homework.title}已有不同的內容或附件。</p>
          <div className={styles.actions}>
            <button className="btn" disabled={loading || submissionBusy}
              onClick={() => restoreIncomingDraft(draftChoice, true)}>保留原草稿</button>
            <button className="btn primary" disabled={loading || submissionBusy}
              onClick={() => restoreIncomingDraft(draftChoice)}>使用帶入草稿</button>
          </div>
        </section>
      )}
      {courseIndex?.partial && (
        <p className={styles.notice} role="status">
          課程清單不完整，可重新讀取課程清單。
        </p>
      )}
      {loading && usesSnapshot && (
        <p role="status" className={styles.muted}>
          {course === 'all' ? '正在讀取跨課程作業…' : '正在讀取這門課的作業、公告與教材…'}
        </p>
      )}
      {!indexLoading && courseIndex && !courseIndex.partial && !courses.length && (
        <p className={styles.empty}>玩課雲目前沒有提供課程。</p>
      )}
      {usesSnapshot && snapshot?.partial && (
        <div className={styles.notice} role="status">
          <p>部分資料尚未更新，已取得的內容仍可查看。</p>
          <ul>
            {snapshot.errors.map((item, index) => (
              <li key={`${item.area}:${item.courseId}:${index}`}>{item.message}</li>
            ))}
          </ul>
        </div>
      )}
      {!coursePeriod && recoveryDrafts.length > 0 && (
        <div className={styles.notice}>
          <h3>本頁保留的作業草稿</h3>
          <p>離開或重新整理本頁會清除草稿。</p>
          {recoveryDrafts.map((draft) => {
            const recoveryHomework =
              snapshot?.revision === revision &&
              (course === 'all' || course === String(draft.courseId))
                ? snapshot.homework.find((item) =>
                    sameTronClassDraftScope(draft, item.courseId, item.id),
                  )
                : undefined;
            const draftCourse = courseIndex?.courses.find((item) => item.id === draft.courseId);
            const checkedCourse = snapshot && course === String(draft.courseId);
            const canLookUp = draftCourse && !checkedCourse;
            const draftLabel =
              recoveryHomework?.title ?? `${draftCourse?.name ?? '課程'}・作業 ${draft.homeworkId}`;
            return (
              <div key={`${draft.courseId}:${draft.homeworkId}`}>
                <p>
                  {recoveryHomework
                    ? `「${recoveryHomework.title}」的文字與附件已保留。`
                    : checkedCourse
                      ? '這次未取得原作業。你可以重新讀取這門課。'
                      : draftCourse
                        ? `繼續編輯時會向「${draftCourse.name}」確認這份作業。`
                        : '請重新讀取課程清單，取得原課程與作業後即可恢復草稿。'}
                </p>
                <div className={styles.actions}>
                  <span
                    onClick={() => {
                      if (recoveryHomework || loading) return;
                      if (canLookUp) selectCourse(String(draft.courseId), draft.homeworkId);
                    }}
                  >
                  <button
                    className="btn"
                    id={`tronclass-resume-${draft.courseId}-${draft.homeworkId}`}
                    disabled={
                      loading ||
                      !recoveryHomework ||
                      courseworkRoles.get(draft.courseId) === 'teacher' ||
                      draftCourse?.courseRole === 'teacher'
                    }
                    onClick={(event) => {
                      event.stopPropagation();
                      if (recoveryHomework)
                        openHomework(recoveryHomework, true, event.currentTarget.id);
                    }}
                  >
                    {recoveryDrafts.length === 1 ? '繼續編輯保留的草稿' : `繼續編輯 ${draftLabel}`}
                  </button>
                  </span>
                  <button
                    className={styles.textButton}
                    onClick={() => {
                      const target = pendingTarget.current;
                      if (
                        target?.courseId === draft.courseId &&
                        target.homeworkId === draft.homeworkId
                      ) {
                        pendingTarget.current = null;
                        navigation.replace({ courseId: draft.courseId });
                      }
                      onDiscardDraft(draft.courseId, draft.homeworkId);
                    }}
                  >
                    {recoveryDrafts.length === 1 ? '清除保留的草稿' : `清除 ${draftLabel} 的草稿`}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {courses.length > 0 && (
        <>
          {(course !== 'all' || (campusOverview && snapshot)) && (
            <div className={styles.tabs} role="group" aria-label="課程資料類型">
              {courseTabs.map((value) =>
                navigation.fixedDestination ? (
                  <Link
                    key={value}
                    className={tab === value ? styles.tabActive : ''}
                    href={tabHref(value)}
                    aria-current={tab === value ? 'page' : undefined}
                    aria-disabled={submissionBusy || undefined}
                    onClick={(event) => {
                      if (submissionBusy) event.preventDefault();
                    }}
                  >
                    {tabLabel(value)}
                  </Link>
                ) : (
                  <button
                    key={value}
                    className={tab === value ? styles.tabActive : ''}
                    aria-pressed={tab === value}
                    disabled={submissionBusy}
                    onClick={() => showTab(value)}
                  >
                    {tabLabel(value)}
                  </button>
                ),
              )}
            </div>
          )}
          {!showingDirectory && usesSnapshot && (
            <div className={`${styles.filters} ${styles.contentTools}`}>
              {snapshot && (
                <label htmlFor="tronclass-search">
                  <span className={styles.srOnly}>搜尋</span>
                  <input
                    id="tronclass-search"
                    type="search"
                    placeholder={
                      tab === 'homework'
                        ? '搜尋作業名稱'
                        : tab === 'announcements'
                          ? '搜尋公告名稱'
                          : '搜尋教材名稱'
                    }
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
              )}
              {readCourseworkButton}
            </div>
          )}
          {showCourseList && (
            <div className={styles.directory}>
              <div className={styles.filters}>
                <label htmlFor="tronclass-course-search">
                  尋找課程
                  <input
                    id="tronclass-course-search"
                    type="search"
                    placeholder="課名、課號或老師"
                    value={courseQuery}
                    onChange={(event) => setCourseQuery(event.target.value)}
                  />
                </label>
                {semesters.length > 1 && (
                  <label htmlFor="tronclass-semester">
                    學期
                    <select
                      id="tronclass-semester"
                      value={semester}
                      onChange={(event) => setSemester(event.target.value)}
                    >
                      <option value="all">所有已讀取學期</option>
                      {semesters.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {courseQuery.trim() && <p className={styles.resultCount} aria-live="polite">
                {directoryCourses.length} 門符合條件的課程
              </p>}
              {directoryCourses.length === 0 && (
                <div className={styles.empty}>
                  <p>沒有符合條件的課程。</p>
                  <button
                    className="btn"
                    onClick={() => {
                      setCourseQuery('');
                      setSemester('all');
                    }}
                  >
                    清除課程篩選
                  </button>
                </div>
              )}
              <ul className={styles.courseDirectory} aria-label="課程清單">
                {directoryCourses.map((item) => (
                  <li key={item.id}>
                    <button
                      className={styles.courseCard}
                      disabled={submissionBusy}
                      onClick={() => selectCourse(String(item.id))}
                      aria-label={tronClassCourseDirectoryAccessName(item)}
                    >
                      <span className={styles.courseCardTop}>
                        <strong>{item.name}</strong>
                        <span aria-hidden="true">→</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className={`${styles.filters} ${styles.directorySecondaryActions}`}>
                {!campusOverview && readCourseworkButton}
              </div>
            </div>
          )}
          {!navigation.fixedDestination && (
            <details
              ref={courseSwitcher}
              className={showingDirectory ? styles.quickCoursePicker : styles.courseSwitcher}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || !event.currentTarget.open) return;
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.open = false;
                event.currentTarget.querySelector('summary')?.focus();
              }}
            >
              <summary>{showingDirectory ? '快速切換課程' : '切換課程'}</summary>
              <div className={`${styles.filters} ${styles.courseSwitcherControls}`}>
                {courseSelector}
                {!showingDirectory && refreshCourseIndexButton}
              </div>
            </details>
          )}
        </>
      )}
      {tab === 'attendance' && selectedCourse && !coursePeriod && selectedCourse.courseRole !== 'teacher' && (
        <TronClassAttendancePanel
          key={`${revision}:${selectedCourse.id}`}
          client={client}
          revision={revision}
          courseId={selectedCourse.id}
          onConnectionChanged={onConnectionChanged}
        />
      )}
      {tab === 'attendance' && selectedCourse && (coursePeriod || selectedCourse.courseRole === 'teacher') && (
        <section aria-labelledby="tronclass-attendance-school-heading">
          <h3 id="tronclass-attendance-school-heading">{selectedCourse.courseRole === 'teacher' ? '教師點名' : '歷年點名紀錄'}</h3>
          <SourceLink href={selectedCourse.href}>
            {selectedCourse.courseRole === 'teacher' ? '到校方課程管理點名' : '查看校方點名紀錄'}
          </SourceLink>
        </section>
      )}
      {tab === 'exams' && selectedCourse && (
        <TronClassExams
          key={`${revision}:${selectedCourse.id}:${selectedCourse.courseRole ?? 'unknown'}`}
          client={client}
          revision={revision}
          courseId={selectedCourse.id}
          coursePeriod={coursePeriod}
          courseRole={selectedCourse.courseRole}
          query=""
          onConnectionChanged={onConnectionChanged}
        />
      )}
      {tab === 'grades' && selectedCourse && (
        <TronClassCourseGrades
          client={client}
          courseId={selectedCourse.id}
          revision={revision}
          coursePeriod={coursePeriod}
          courseRole={selectedCourse.courseRole}
          onConnectionChanged={onConnectionChanged}
        />
      )}
      {tab === 'school' && selectedCourse && (
        <TronClassCourseActivities
          client={client}
          courseId={selectedCourse.id}
          courseName={selectedCourse.name}
          courseHref={selectedCourse.href}
          coursePeriod={coursePeriod}
          courseRole={selectedCourse.courseRole}
          revision={revision}
          snapshot={snapshotReadScope === course ? snapshot : null}
          loading={loading}
          readError={syncError}
          onRefresh={() => { void sync(); }}
          onConnectionChanged={onConnectionChanged}
          onReturn={() => {
            void sync();
          }}
        />
      )}
      {usesSnapshot && snapshot && (
        <>
          {tab === 'homework' && (
            <div className={styles.homeworkFilters} role="group" aria-label="作業繳交狀態">
              {course !== 'all' && (
                <label className={styles.mobileHomeworkFilter} htmlFor="tronclass-homework-state">
                  <span className={styles.srOnly}>作業狀態</span>
                  <select
                    id="tronclass-homework-state"
                    value={homeworkFilter}
                    onChange={(event) => setHomeworkFilter(event.target.value as HomeworkFilter)}
                  >
                    {homeworkFilters.map(({ value, label }) => (
                      <option key={value} value={value}>{label} {homeworkCounts[value]}</option>
                    ))}
                  </select>
                </label>
              )}
              {homeworkFilters.map(({ value, label }) => (
                <button
                  key={value}
                  aria-pressed={homeworkFilter === value}
                  aria-label={`${label}，${homeworkCounts[value]} 份`}
                  onClick={() => setHomeworkFilter(value)}
                >
                  {label} <span aria-hidden="true">{homeworkCounts[value]}</span>
                </button>
              ))}
            </div>
          )}
          {course === 'all' && tab !== 'homework' && !campusOverview ? (
            <p className={styles.empty}>
              請先選擇一門課程，查看該課程的{tab === 'announcements' ? '公告' : '教材'}。
            </p>
          ) : (
            <>
              <div aria-live="polite" className={styles.resultCount}>
                {count} 筆{query ? '符合搜尋條件' : ''}
              </div>
              {count === 0 && !loading && (
                <p className={styles.empty}>
                  {snapshot.partial
                    ? '這次沒有取得符合條件的資料，可重新同步或到 TronClass 查看。'
                    : '目前沒有符合條件的資料。'}
                </p>
              )}
            </>
          )}
          {tab === 'homework' && (
            <>
              <p id="tronclass-homework-order" className={styles.srOnly}>
                修課待繳交優先；授課作業另外標示。課程身分或繳交狀態未確認時，請開啟作業核對。
              </p>
              <ul
                className={styles.list}
                aria-label={
                  selected
                  && !selected.submitted
                  && !snapshot?.homework.some((item) =>
                    item.id === selected.id && item.courseId === selected.courseId && item.submitted)
                    ? undefined
                    : '作業清單'
                }
                aria-describedby="tronclass-homework-order"
              >
                {homework.map((item) => (
                  <li className={styles.homeworkRow} key={`${item.courseId}:${item.id}`}>
                    <div className={styles.itemContent}>
                      <p className={styles.eyebrow}>{item.courseName}</p>
                      {selected ? <p className={styles.bodyText}>{item.title}</p> : <h3>{item.title}</h3>}
                      <p className={styles.muted}>
                        {item.deadline
                          ? `${tronClassTime(item.deadline)} 截止`
                          : item.deadlineLabel || '未提供截止時間'}
                      </p>
                    </div>
                    <div className={styles.rowActions}>
                      <span
                        className={
                          homeworkState(item) === 'submitted' ? styles.submitted : styles.state
                        }
                      >
                        {homeworkLabels[homeworkState(item)]}
                      </span>
                      {coursePeriod ? <SourceLink href={item.href}>查看原作業</SourceLink> : homeworkState(item) === 'teaching' ? (
                        <SourceLink href={tronClassActivityHref(item.courseId, item.id, courseSchoolOrigin(item.courseId))}>
                          前往校方查看授課作業
                        </SourceLink>
                      ) : (
                        <button
                          id={`tronclass-homework-${item.courseId}-${item.id}`}
                          className="btn"
                          disabled={submissionBusy || loading}
                          onClick={() => openHomework(item)}
                        >
                          {courseworkRoles.get(item.courseId) !== 'student' || item.submitted
                            ? '查看作業'
                            : '準備作業'}
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
          {(campusOverview || course !== 'all') && tab === 'announcements' && (
            <ul className={styles.list}>
              {announcements.map((item) => {
                const key = JSON.stringify([item.courseId, item.id]);
                return (
                  <li key={key}>
                    <CourseAnnouncement
                      item={item}
                      snapshot={coursePeriod || loading || syncError || snapshot?.revision !== revision ? null : snapshot}
                      read={reading.source === snapshot && reading.ids.has(key)}
                      mark={value => setReading(previous => {
                        const ids = new Set(previous.source === snapshot ? previous.ids : []);
                        if (value) ids.add(key);
                        else ids.delete(key);
                        return {source: snapshot, ids};
                      })}
                      disabled={submissionBusy || loading}
                      onHomework={target => {
                        setQuery('');
                        setHomeworkFilter('all');
                        openHomework(target);
                      }}
                      onMaterial={title => {
                        showTab('materials');
                        setQuery(title);
                      }}
                    />
                  </li>
                );
              })}
            </ul>
          )}
          {(campusOverview || course !== 'all') && tab === 'materials' && (
            <ul className={styles.list}>
              {materials.map((item) => (
                <li key={`${item.courseId}:${item.id}`}>
                  <article className={styles.contentRow}>
                    <p className={styles.eyebrow}>{item.courseName}</p>
                    <h3>{item.title}</h3>
                    {item.content && <p className={styles.bodyText}>{item.content}</p>}
                    {item.files.length > 0 && (
                      <ul className={styles.fileLinks}>
                        {item.files.map((file, index) => (
                          <li key={`${file.name}:${index}`}>
                            {!coursePeriod && file.allowDownload &&
                            tronClassUploadKey(file.downloadHref) &&
                            item.courseId &&
                            typeof item.id === 'number' ? (
                              <TronClassMaterialDownload
                                key={`${revision}:${item.courseId}:${item.id}:${tronClassUploadKey(file.downloadHref)}`}
                                client={client}
                                revision={revision}
                                courseId={item.courseId}
                                activityId={item.id}
                                uploadKey={tronClassUploadKey(file.downloadHref)!}
                                name={file.name}
                                onConnectionChanged={onConnectionChanged}
                              />
                            ) : file.allowDownload && safeTronClassHref(file.downloadHref) ? (
                              <SourceLink href={file.downloadHref}>
                                在 TronClass 下載 {file.name}
                              </SourceLink>
                            ) : (
                              <span>
                                {file.name}
                                {!file.allowDownload ? ' · 僅供線上閱覽' : ''}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    <SourceLink href={item.href}>開啟原始教材</SourceLink>
                  </article>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
    {assignmentPanel}
    </>
  );
}
