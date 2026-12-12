import { canPreviewNativeTronClassMaterial, createNativeTronClassMaterialPreview, type NativeTronClassMaterialPreview } from '../services/tronClassNativeMaterialPreview';
import { createTronClassBindingConsent, type TronClassBindingConsent } from '@campus/shared/src/tronClassBindingConsent';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Image, Linking, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { NuniError } from '@campus/shared/src/nuni';
import {
  compareTronClassHomework,
  tronClassCourseLabel,
  tronClassCourseMeta,
  tronClassCourseStatusLabel,
  tronClassHomeworkState,
  type TronClassHomeworkState,
} from '@campus/shared/src/tronClassWorkspacePresentation';
import { useAuth } from '../state/auth';
import { useNuniSession } from '../state/nuniSession';
import { AIButton, AICard, AIHero, AIRow, AIScreen, aiTokens } from '../ui/aiFirst';
import {
  createNativeTronClassClient,
  nativeTronClassError,
  nativeTronClassDownloadTarget,
  safeTronClassSourceHref,
  tronClassConnectionLost,
  type NativeTronClassClient,
} from '../services/tronClassIntegration';
import {
  isNativeTronClassFirebaseOwner,
  nativeTronClassFirebaseRequest,
  nativeTronClassFirebaseDownload,
  nativeTronClassFirebaseSubmissionDownload,
  tronClassUploadQuery,
} from '../services/tronClassNativeTransport';
import type {
  TronClassConnection,
  TronClassCourseIndex,
  TronClassHomework,
  TronClassLocalDraft,
  TronClassSnapshot,
} from '../services/tronClassIntegrationTypes';
import {
  TronClassAssignmentPanel,
  tronClassNativeTime,
} from './tronclass/TronClassAssignmentPanel';
import { TronClassSchoolAccount, TronClassSchoolForm } from './tronclass/TronClassSchoolForm';
import { TronClassCourseExams } from './tronclass/TronClassCourseExams';
import { TronClassCourseGrades } from './tronclass/TronClassCourseGrades';
import { TronClassOtherActivities } from './tronclass/TronClassOtherActivities';
import { webBrowserOpenWithPuTronClassGate } from '../services/tronClassWebUiGate';
import { TronClassAttendancePanel } from './tronclass/TronClassAttendancePanel';
import { rememberNativeTronClassAttendanceAttempts, retainNativeTronClassAttendanceRevision } from '../services/tronClassAttendanceAttempts';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { CourseResults } from './tronclass/CourseResults';
import { CampusSignIn, CampusGoogleLink } from './tronclass/CampusAccountEntry';
import { TronClassSchoolAccount, TronClassSchoolForm } from './tronclass/TronClassSchoolForm';
import { TronClassOtherActivities } from './tronclass/TronClassOtherActivities';
import {
  readNativeTronClassTimetableEntry,
  consumeNativeTronClassTimetableEntry,
  type NativeTronClassTimetableEntry,
} from '../services/tronClassTimetableEntry';
import { safeNavigate } from '../utils/safeNavigate';
import { tronClassWorkspaceEntry, type TronClassWorkspaceEntry, type TronClassWorkspaceEntryProps } from '../utils/tronClassWorkspaceEntry';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import type { PreAuthStackParamList } from './preAuthTypes';
import {
  NativeTronClassFileCache,
  purgeAbandonedNativeTronClassFiles,
} from '../services/tronClassNativeFileCache';

const copy = { color: aiTokens.text, lineHeight: 23, marginBottom: 12 };
const field = {
  borderWidth: 1,
  borderColor: aiTokens.border,
  borderRadius: 10,
  minHeight: 48,
  padding: 12,
  color: aiTokens.text,
  marginBottom: 12,
};

const MAX_LOCAL_DRAFTS = 5;
const schoolPortal = getSchoolTronClassEntry('pu');
type HomeworkFilter = 'all' | TronClassCourseworkState;
type CourseTab = 'homework' | 'announcements' | 'materials' | 'exams' | 'attendance' | 'school';
type WorkspaceEntry = { tab: ReturnType<typeof tronClassWorkspaceEntryTab> };
const courseTabs: { value: CourseTab; label: string }[] = [
  { value: 'homework', label: '作業' },
  { value: 'announcements', label: '公告' },
  { value: 'materials', label: '教材' },
  { value: 'exams', label: '測驗' },
  { value: 'attendance', label: '點名' },
  { value: 'school', label: '成績與其他活動' },
];
const homeworkFilters: { value: HomeworkFilter; label: string }[] = [
  { value: 'all', label: '全部作業' },
  { value: 'pending', label: '待繳交' },
  { value: 'overdue', label: '已過截止' },
  { value: 'unknown', label: '狀態待確認' },
  { value: 'submitted', label: '已繳交' },
];
const homeworkLabels: Record<TronClassHomeworkState, string> = {
  pending: '待繳交', overdue: '已過截止・未繳交', unknown: '狀態待確認', submitted: '已繳交',
};
function isCourseAccessFailure(error: unknown): boolean {
  return error instanceof NuniError && error.code === 'TRONCLASS_COURSE_NOT_FOUND';
}

type EntryProps = { initialCourse?: number | null; initialHomework?: number; initialTab?: CourseTab };
type WorkspaceProps = EntryProps & { route?: { params?: Record<string, unknown> } };

function courseRouteId(raw: unknown): number | undefined {
  const id = typeof raw === 'string' && /^[1-9]\d{0,15}$/.test(raw) ? Number(raw) : raw;
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function workspaceEntry(params: Record<string, unknown> | undefined, fallback: EntryProps): EntryProps | null {
  const { courseId, homeworkId, view, campus, schoolId, school } = params ?? {};
  if ([campus, schoolId, school].some(id =>
    id !== undefined && (typeof id !== 'string' || !isProvidenceSchoolId(id.toLowerCase())))) return null;
  if (courseId === undefined && homeworkId === undefined && view === undefined) return fallback;
  const course = courseRouteId(courseId);
  const homework = courseRouteId(homeworkId);
  if (course === undefined || (homeworkId !== undefined && homework === undefined)) return null;
  if (view === undefined) return { initialCourse: course, initialHomework: homework };
  if (homework !== undefined || (view !== 'announcements' && view !== 'materials' && view !== 'exams' && view !== 'school')) return null;
  return { initialCourse: course, initialTab: view };
}

export function TronClassWorkspaceScreen({ route, ...fallback }: WorkspaceProps) {
  const navigation = React.useContext(NavigationContext);
  const enabled = isTronClassDataFetchEnabled('student-workspace');
  const entryProps = workspaceEntry(route?.params, fallback);
  // React Navigation replaces params for a new explicit entry, including a
  // repeated attendance entry into a route already kept in its tab stack.
  const entry = useMemo<WorkspaceEntry>(() => ({ tab: tronClassWorkspaceEntryTab(route?.params) }), [route?.params]);
  if (enabled && entryProps) {
    return <EnabledTronClassWorkspace key={`${entryProps.initialCourse}:${entryProps.initialHomework}:${entryProps.initialTab}`}
      {...entryProps} entry={entry} />;
  }

  return (
    <AIScreen>
      <AICard>
        <Text accessibilityRole="alert" style={copy}>{enabled ? '這個連結的校園、課程或作業資料無法辨識。請返回重新選擇。' : '此功能目前未開放'}</Text>
        <AIButton label="返回" onPress={() => {
          if (!navigation) return;
          if (navigation.canGoBack()) {
            navigation.goBack();
            return;
          }
          const home = navigation.getState().routeNames.includes('LoginLanding') ? 'LoginLanding' : 'LearnHome';
          safeNavigate(navigation, home);
        }} />
      </AICard>
    </AIScreen>
  );
}

/** One independently verified BFF owner, with platform-session precedence over Firebase. */
function EnabledTronClassWorkspace({ initialCourse, initialHomework, initialTab, entry }: EntryProps & { entry: WorkspaceEntry }) {
  const [bindingConsent] = useState(createTronClassBindingConsent);
  const platform = useNuniSession();
  const school = useAuth();
  const navigation = React.useContext(NavigationContext);
  const latest = useRef({ platform, school });
  latest.current = { platform, school };
  const platformBlocked = platform.loading || !!platform.error || platform.pendingLogout;
  const platformSession = !platformBlocked ? platform.session : null;
  // A course handoff for a Firebase-only user must come from a current Providence profile.
  const scopedProfile = entry.course !== undefined && !!school.user && !platform.session;
  const currentProfile = (auth: typeof school) => !auth.profileLoading &&
    auth.profile?.uid === auth.user?.uid && isProvidenceSchoolId(auth.profile?.schoolId);
  const correctProfile = !scopedProfile || currentProfile(school);
  const schoolUid =
    !platformBlocked &&
    !platform.session &&
    !school.loading &&
    !school.tokenExpired && correctProfile &&
    school.user &&
    !school.user.uid.startsWith('demo_')
      ? school.user.uid
      : null;
  const owner = platformSession ? `platform:${platformSession.platformAccountId}` : `firebase:${schoolUid}`;
  const scope = platformSession
    ? `platform:${platformSession.platformAccountId}:${platformSession.context}`
    : schoolUid
      ? `firebase:${schoolUid}`
      : '';
  const platformAccountId = platformSession?.platformAccountId;
  const platformContext = platformSession?.context;
  const verifiedEntry = useMemo<WorkspaceEntry>(() => ({
    ...entry,
    timetable: entry.timetableToken && platformAccountId && platformContext
      ? readNativeTronClassTimetableEntry(entry.timetableToken, platformAccountId, platformContext)
      : null,
  }), [entry, platformAccountId, platformContext]);
  const access = useMemo(() => {
    if (!scope) return null;
    const controller = new AbortController();
    if (platformSession) {
      const { platformAccountId, context } = platformSession;
      const isCurrent = () => {
        const auth = latest.current.platform;
        return (
          !controller.signal.aborted &&
          !auth.loading &&
          !auth.error &&
          !auth.pendingLogout &&
          auth.session?.platformAccountId === platformAccountId &&
          auth.session.context === context &&
          auth.isSessionCurrent(platformAccountId, context)
        );
      };
      return {
        controller,
        client: createNativeTronClassClient({
          owner: `platform:${platformAccountId}`,
          isCurrent,
          request: (input, signal) => latest.current.platform.bffRequest(
            'tronclass', context, input, undefined, undefined, signal ?? controller.signal,
          ),
          download: (input) => latest.current.platform.tronClassDownload(input, context),
          downloadSubmissionAttachment: typeof platform.tronClassSubmissionDownload === 'function'
            ? (input, signal) => latest.current.platform.tronClassSubmissionDownload(input, context, signal)
            : undefined,
          upload: (target, bytes, contentType) =>
            latest.current.platform.upload(
              'tronclass',
              context,
              bytes,
              contentType,
              tronClassUploadQuery(target),
            ),
        }),
      };
    }
    const uid = schoolUid!;
    const isCurrent = () => {
      const auth = latest.current;
      return (
        !controller.signal.aborted &&
        !auth.platform.loading &&
        !auth.platform.pendingLogout &&
        !auth.platform.error &&
        !auth.platform.session &&
        !auth.school.loading &&
        !auth.school.tokenExpired &&
        auth.school.user?.uid === uid &&
        (!scopedProfile || currentProfile(auth.school)) &&
        isNativeTronClassFirebaseOwner(uid)
      );
    };
    return {
      controller,
      client: createNativeTronClassClient({
        owner: `firebase:${uid}`,
        isCurrent,
        request: (input, signal) =>
          nativeTronClassFirebaseRequest(uid, isCurrent, input, signal ?? controller.signal),
        download: (input) =>
          nativeTronClassFirebaseDownload(uid, isCurrent, input, controller.signal),
        downloadSubmissionAttachment: (input, signal) =>
          nativeTronClassFirebaseSubmissionDownload(uid, isCurrent, input, signal),
        upload: (target, bytes, contentType) =>
          nativeTronClassFirebaseRequest(
            uid,
            isCurrent,
            { scope: target, bytes, contentType },
            controller.signal,
          ),
      }),
    };
    // A fresh object from either auth provider must not replace a live screen's owner.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);
  useEffect(() => () => access?.controller.abort(), [access]);
  if (platform.loading || (!platform.session && (school.loading || (scopedProfile && school.profileLoading))))
    return (
      <AIScreen>
        <AICard>
          <ActivityIndicator accessibilityLabel="正在確認登入帳號" />
        </AICard>
      </AIScreen>
    );
  if (platformBlocked)
    return (
      <AIScreen>
        <AICard title="請先確認 nuni 登入">
          <Text accessibilityRole="alert" style={copy}>
            {platform.pendingLogout
              ? 'nuni 登出尚未完成，請先完成登出。'
              : '目前無法確認 nuni 帳號。'}
          </Text>
          <AIButton
            label={platform.pendingLogout ? '完成登出' : '重新確認登入'}
            onPress={() => void (platform.pendingLogout ? platform.logout() : platform.refresh())}
          />
        </AICard>
      </AIScreen>
    );
  if (!correctProfile && !platform.session) {
    return <AIScreen><AICard title="請確認校園帳號">
      <Text accessibilityRole="alert" style={copy}>目前無法確認你的靜宜校園身分。請重新登入，或使用 nuni 平台帳號連接玩課雲。</Text>
      <AIButton label="返回" onPress={() => navigation?.goBack()} />
    </AICard></AIScreen>;
  }
  if (!access)
    return (
      <AIScreen>
        <CampusSignIn />
        <AICard>
          <AIButton
            label="前往 nuni 登入"
            onPress={() => safeNavigate(navigation, 'NuniWorkspace', {
              returnTo: 'TronClassWorkspace', ...(entry.tab === 'attendance' && { tronClassTab: 'attendance' }),
            })}
          />
        </AICard>
      </AIScreen>
    );
  return <NativeTronClassWorkspace key={scope} client={access.client} owner={owner} bindingConsent={bindingConsent} initialCourse={initialCourse} initialHomework={initialHomework} initialTab={initialTab} entry={entry} />;
}

function NativeTronClassWorkspace({ client, owner, bindingConsent, initialCourse, initialHomework, initialTab, entry }: EntryProps & {
  client: NativeTronClassClient;
  owner: string;
  bindingConsent: TronClassBindingConsent;
  entry: WorkspaceEntry;
}) {
  const navigation = React.useContext(NavigationContext);
  const notesSchool = useOptionalSchool();
  const [openedNotes, setOpenedNotes] = useState('');
  const session = useNuniSession().session;
  const loginRevision = session?.courseworkRevision;
  const [connection, setConnection] = useState<TronClassConnection | null>(null);
  const [snapshot, setSnapshot] = useState<TronClassSnapshot | null>(null);
  const [courseIndex, setCourseIndex] = useState<TronClassCourseIndex | null>(null);
  const [indexError, setIndexError] = useState('');
  const [indexLoading, setIndexLoading] = useState(false);
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState('正在讀取連接狀態…');
  const [error, setError] = useState('');
  const [awaitingBindingConsent, setAwaitingBindingConsent] = useState(false);
  const [statusKnown, setStatusKnown] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [disconnectRevision, setDisconnectRevision] = useState<string | null>(null);
  // Undefined until a read is requested. Null selects the cross-course homework overview.
  const [courseId, setCourseId] = useState<number | null>();
  const [coursePeriod, setCoursePeriod] = useState<'ended'>();
  const [homeworkFilter, setHomeworkFilter] = useState<HomeworkFilter>('all');
  const [query, setQuery] = useState('');
  const [courseQuery, setCourseQuery] = useState('');
  const [tab, setTab] = useState<CourseTab>(initialTab ?? entry.tab);
  const appliedEntry = useRef(entry);
  // A linked course or assignment opens only after the bound directory and sync confirm it.
  const pendingEntry = useRef(entry.course);
  const pendingTimetable = useRef(entry.timetable);
  const pendingHomework = useRef(entry.homework);
  // An activity opens in the school's own authenticated form; nuni never participates for the student.
  const [schoolPage, setSchoolPage] = useState<{
    url: string; title: string; revision: string; courseId: number; returnScope: number | null;
    readSequence: number; visit: number;
  } | null>(null);
  const schoolPageVisit = useRef(0);
  // The Android account check is remembered only for this exact binding.
  const reviewedSchoolBinding = useRef<string | null>(null);
  const shownSnapshot = useRef(snapshot);
  shownSnapshot.current = snapshot;
  const [now, setNow] = useState(Date.now);
  const [selected, setSelected] = useState<TronClassHomework | null>(null);
  const [assignmentBusy, setAssignmentBusy] = useState(false);
  const [attendanceBusy, setAttendanceBusy] = useState(false);
  const attendanceWriteBusy = useRef(false);
  const writeBusy = assignmentBusy || attendanceBusy;
  const [drafts, setDrafts] = useState<TronClassLocalDraft[]>([]);
  const retainedDrafts = useRef<TronClassLocalDraft[]>([]);
  const [courseLoading, setCourseLoading] = useState(false);
  const [fileCache] = useState(() => new NativeTronClassFileCache());
  const [materialPreview, setMaterialPreview] = useState<{
    material: TronClassSnapshot['materials'][number];
    file: TronClassSnapshot['materials'][number]['files'][number];
    revision: string;
    generation: number;
    value: NativeTronClassMaterialPreview;
  } | null>(null);
  const previewEpoch = useRef(0);
  const clearMaterialPreview = React.useCallback(() => {
    ++previewEpoch.current;
    setMaterialPreview(null);
  }, []);
  useEffect(() => {
    if (!materialPreview) return;
    const expiry = Date.parse(connection?.expiresAt ?? '');
    if (!connection?.connected || connection.revision !== materialPreview.revision || !Number.isFinite(expiry) || expiry <= Date.now()) {
      clearMaterialPreview();
      return;
    }
    const timeout = setTimeout(clearMaterialPreview, Math.min(expiry - Date.now(), 2_147_483_647));
    return () => clearTimeout(timeout);
  }, [connection, materialPreview, clearMaterialPreview]);
  const courseRequest = useRef(0);
  const indexRequest = useRef(0);
  const directorySequence = useRef(0);
  const acceptedDirectorySequence = useRef(0);
  const acceptedDirectoryTime = useRef<{ revision: string; fetchedAt: number } | null>(null);
  const acceptedDirectory = useRef<TronClassCourseIndex | null>(null);
  const latestConnection = useRef(connection);
  latestConnection.current = connection;
  const draftIdentity = useRef<string | null>(null);
  const rememberedKey = useRef<string | null>(null);
  const mounted = useRef(false);
  const lock = useRef(false);
  const connectController = useRef<AbortController | null>(null);
  const refreshAfterInterruptedLogin = useRef(false);
  const current = () => mounted.current && client.isCurrent();
  function invalidateCourseRead() {
    ++courseRequest.current;
    courseController.current?.abort();
    courseController.current = null;
    clearMaterialPreview();
  }
  const reportAttendanceWriteBusy = React.useCallback((value: boolean) => {
    attendanceWriteBusy.current = value;
    if (mounted.current) setAttendanceBusy(value);
  }, []);
  const clearDrafts = () => {
    retainedDrafts.current = [];
    fileCache.clear();
    setDrafts([]);
    draftIdentity.current = null;
  };
  function rememberDraft(value: TronClassLocalDraft | null, course: number, homeworkId: number) {
    if (!current()) return;
    const key = rememberedKey.current;
    if (!key) { clearDrafts(); return; }
    const otherDrafts = retainedDrafts.current.filter((item) => item.courseId !== course || item.homeworkId !== homeworkId);
    // Opening a sixth new editor is blocked; never silently replace prior work.
    if (value && otherDrafts.length >= MAX_LOCAL_DRAFTS) return;
    const next = value ? [...otherDrafts, value] : otherDrafts;
    retainedDrafts.current = next;
    draftIdentity.current = next.length ? key : null;
    fileCache.retain(next.flatMap((item) => item.files));
    setDrafts(next);
  }
  function acceptConnection(value: TronClassConnection) {
    retainNativeTronClassAttendanceRevision(owner, value.connected ? value.revision : null);
    const key =
      value.connected && /^[a-f0-9]{64}$/.test(value.studentKey ?? '') ? value.studentKey! : null;
    if (key !== rememberedKey.current || value.revision !== latestConnection.current?.revision) setCourseQuery('');
    if (value.connected && (!key || (draftIdentity.current && draftIdentity.current !== key)))
      clearDrafts();
    if (!value.connected && value.revision === null) clearDrafts();
    rememberedKey.current = key;
    latestConnection.current = value;
    setConnection(value);
    publishTronClassConnection(owner, value);
    setStatusKnown(true);
    setAwaitingBindingConsent(false);
    if (value.connected) bindingConsent.accept(owner, value.revision, value.account);
    setAccount(value.account || '');
    setReconnecting(!value.connected);
  }
  function hasLiveExpiry(value: TronClassConnection, timestamp = Date.now()): boolean {
    const expiresAt = value.expiresAt;
    if (typeof expiresAt !== 'string') return false;
    const expiry = Date.parse(expiresAt);
    return Number.isFinite(expiry) && new Date(expiry).toISOString() === expiresAt && expiry > timestamp;
  }
  /** Retires private coursework once the binding has expired; never replays a login or write. */
  function permitsCourseRead(revision: string): boolean {
    const binding = latestConnection.current;
    if (!current() || !binding?.connected || binding.revision !== revision) return false;
    if (!hasLiveExpiry(binding)) {
      lost(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
      return false;
    }
    return true;
  }
  function acceptCourseIndex(value: TronClassCourseIndex, order: number): boolean {
    const fetchedAt = Date.parse(value.fetchedAt);
    const previous = acceptedDirectoryTime.current;
    if (order < acceptedDirectorySequence.current ||
      (previous?.revision === value.revision && fetchedAt < previous.fetchedAt)) return false;
    acceptedDirectorySequence.current = order;
    acceptedDirectoryTime.current = { revision: value.revision, fetchedAt };
    const known = acceptedDirectory.current;
    const next = (value.partial || value.errors.length > 0) && known?.revision === value.revision
      ? { ...value, courses: [...value.courses, ...known.courses.filter((course) =>
        !value.courses.some((updated) => updated.id === course.id))] }
      : value;
    acceptedDirectory.current = next;
    setCourseIndex(next);
    setIndexError('');
    return true;
  }
  function clearAcceptedDirectory() {
    acceptedDirectory.current = null;
    acceptedDirectoryTime.current = null;
  }
  function hasLiveExpiry(value: TronClassConnection, timestamp = Date.now()): boolean {
    const expiresAt = value.expiresAt;
    if (typeof expiresAt !== 'string') return false;
    const expiry = Date.parse(expiresAt);
    return Number.isFinite(expiry) && new Date(expiry).toISOString() === expiresAt && expiry > timestamp;
  }
  function permitsCourseRead(revision: string): boolean {
    const binding = latestConnection.current;
    if (!current() || !binding?.connected || binding.revision !== revision) return false;
    if (!hasLiveExpiry(binding)) {
      lost(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
      return false;
    }
    return true;
  }
  async function loadCourseIndex(value: TronClassConnection, period?: 'ended') {
    if (!value.connected || !value.revision || !permitsCourseRead(value.revision)) return;
    const run = ++indexRequest.current;
    const directoryOrder = ++directorySequence.current;
    const matches = () => current() && run === indexRequest.current && latestConnection.current?.revision === value.revision;
    setIndexLoading(true);
    setIndexError('');
    try {
      const data = await client.courses(value.revision);
      // The reply can arrive after expiry, before the next foreground or clock check.
      if (!matches() || !permitsCourseRead(value.revision)) return;
      const retained = latestSnapshot.current;
      // Returning to the directory clears coursework, but must keep the
      // newer course choices and roles established by that read.
      if ([retained, latestCourseIndex.current].some(entry =>
        entry && Date.parse(entry.fetchedAt) > Date.parse(data.fetchedAt))) return;
      if (!acceptCourseIndex(data, directoryOrder)) return;
      if (retained && !data.partial && data.errors.length === 0) {
        const roles = new Map(data.courses.map(course => [course.id, course.courseRole ?? 'unknown']));
        if (retained.courses.some(course => !roles.has(course.id) ||
          roles.get(course.id) !== (course.courseRole ?? 'unknown'))) {
          invalidateCourseRead();
          setSnapshot(null);
          setSelected(null);
          setCourseId(undefined);
          setSchoolPage(null);
          setCourseLoading(false);
          setQuery('');
          setHomeworkFilter('all');
          setTab('homework');
        }
      }
      const target = pendingEntry.current;
      if (target !== undefined) {
        if (target === null || data.courses.some((course) => course.id === target)) {
          pendingEntry.current = undefined;
          void readCourseData(value, target, initialTab);
        } else {
          setIndexError('目前的校方課程清單中找不到這門課，請重新整理或選擇其他課程。');
        }
      }
    } catch (failure) {
      if (!matches() || !permitsCourseRead(value.revision)) return;
      if (recoverReadConflict(failure)) return;
      if (tronClassConnectionLost(failure)) lost(failure);
      else if (isCourseAccessFailure(failure)) revokeCourseAccess();
      else if (directoryOrder >= acceptedDirectorySequence.current) setIndexError(nativeTronClassError(failure));
    } finally { if (matches()) setIndexLoading(false); }
  }
  async function readCourseData(connectionValue: TronClassConnection, target: number | null, targetTab?: CourseTab) {
    if (!connectionValue.connected || !connectionValue.revision) return;
    const expectedRevision = connectionValue.revision;
    clearMaterialPreview();
    const run = ++courseRequest.current;
    const directoryOrder = ++directorySequence.current;
    if (target !== courseId) {
      setQuery('');
      setHomeworkFilter('all');
      if (targetTab) setTab(targetTab);
      setSelected(null);
      setSnapshot(null);
    }
    setCourseId(target);
    setCourseLoading(true);
    setError('');
    const matches = () => current() && courseRequest.current === run &&
      latestConnection.current?.revision === expectedRevision;
    try {
      const value = await client.sync(expectedRevision, target ?? undefined, target === null && loginRevision === expectedRevision, period);
      if (matches() && permitsCourseRead(expectedRevision)) {
        setNow(Date.now());
        setSnapshot(value);
        if (pendingHomework.current !== undefined && target !== null && target === appliedEntry.current.course) {
          // Never substitute another visible task for the requested assignment.
          const row = value.homework.find((item) => item.courseId === target && item.id === pendingHomework.current);
          pendingHomework.current = undefined;
          if (row) setSelected(row);
          else setError('目前的課務資料找不到這份作業。你可以重新讀取這門課，或選擇其他作業。');
        }
        if (!period) {
          const errors = value.errors.filter((issue) => issue.area === 'courses' && issue.courseId === null)
            .map((issue) => ({ courseId: null, area: 'courses' as const, message: issue.message }));
          const known = acceptedDirectory.current;
          const schedules = new Map(known?.revision === value.revision
            ? known.courses.map(course => [course.id, course.scheduleText] as const) : []);
          acceptCourseIndex({ kind: 'course-index', revision: value.revision, fetchedAt: value.fetchedAt,
            courses: value.courses.map(course => ({ ...course, scheduleText: schedules.get(course.id) })),
            errors, partial: errors.length > 0 }, directoryOrder);
        }
      }
    } catch (failure) {
      if (!matches() || !permitsCourseRead(expectedRevision)) return;
      if (recoverReadConflict(failure)) return;
      if (tronClassConnectionLost(failure)) lost(failure);
      else if (isCourseAccessFailure(failure)) revokeCourseAccess();
      else setError(nativeTronClassError(failure));
    } finally { if (matches()) setCourseLoading(false); }
  }
  function recoverReadConflict(failure: unknown): boolean {
    if (!(failure instanceof NuniError) || failure.code !== 'TRONCLASS_BINDING_CHANGED') return false;
    // Invalidate pending private reads and require explicit consent for the observed binding.
    // Refresh status only; never replay the rejected course request.
    lost(failure);
    void load(true);
    return true;
  }
  function lost(failure: unknown) {
    setDisconnectRevision(null);
    if (failure instanceof NuniError && failure.code === 'TRONCLASS_BINDING_CHANGED')
      bindingConsent.changed(owner, latestConnection.current?.revision ?? null, latestConnection.current?.account);
    clearMaterialPreview();
    ++courseRequest.current;
    ++indexRequest.current;
    setCoursePeriod(undefined);
    clearAcceptedDirectory();
    setCourseIndex(null);
    setIndexError('');
    setIndexLoading(false);
    setCourseLoading(false);
    setPassword('');
    setSelected(null);
    setSnapshot(null);
    setCourseId(undefined);
    setAssignmentBusy(false);
    setStatusKnown(false);
    setReconnecting(true);
    setError(nativeTronClassError(failure));
    if (!rememberedKey.current && !draftIdentity.current) clearDrafts();
    // Keep only local text and URI handles. Revisions, preparations and confirmations are discarded.
    rememberedKey.current = null;
    latestConnection.current = null;
    setConnection(null);
  }
  async function load(afterConflict = false, period?: 'ended') {
    if (lock.current || assignmentBusy || attendanceWriteBusy.current || !current()) return;
    lock.current = true;
    refreshAfterInterruptedLogin.current = false;
    // A fresh status lookup invalidates any earlier unlink confirmation.
    setDisconnectRevision(null);
    clearMaterialPreview();
    ++courseRequest.current;
    ++indexRequest.current;
    setCoursePeriod(period);
    clearAcceptedDirectory();
    setCourseIndex(null);
    setIndexError('');
    setIndexLoading(false);
    setCourseLoading(false);
    if (!rememberedKey.current && !draftIdentity.current) clearDrafts();
    setBusy('正在讀取連接狀態…');
    setError('');
    setStatusKnown(false);
    setAwaitingBindingConsent(false);
    setSelected(null);
    setSnapshot(null);
    setCourseId(undefined);
    setPassword('');
    try {
      const value = await client.status();
      if (!current()) return;
      if (value.connected && !hasLiveExpiry(value)) {
        lost(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
        return;
      }
      if (value.connected && !bindingConsent.permits(owner, value.revision, value.account)) {
        setConnection(value);
        latestConnection.current = value;
        setAccount(value.account ?? '');
        setCoursePeriod(undefined);
        setAwaitingBindingConsent(true);
        setStatusKnown(true);
        setReconnecting(false);
        setError('TronClass 連接已變更。請確認目前的學校帳號，再繼續讀取課程。');
        return;
      }
      acceptConnection(value);
      void loadCourseIndex(value, period);
      if (!period && !appliedEntry.current.timetableToken && loginRevision && loginRevision === value.revision) {
        // The login overview already is the cross-course entry; never read it twice.
        if (pendingEntry.current === null) pendingEntry.current = undefined;
        void readCourseData(value, null);
      }
    } catch (failure) {
      if (current()) {
        if (tronClassConnectionLost(failure)) lost(failure);
        else setError(afterConflict
          ? `${nativeTronClassError(failure)} 請重新讀取連接狀態，不需再次輸入密碼。`
          : nativeTronClassError(failure));
      }
    } finally {
      lock.current = false;
      if (current()) setBusy('');
    }
  }
  useEffect(() => {
    mounted.current = true;
    purgeAbandonedNativeTronClassFiles();
    void load();
    let appActive = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
    const resumeInterruptedLogin = () => {
      // A cancelled login may already have committed. Reconcile status only when
      // both the application and route are visible; load consumes the pending flag.
      if (appActive && refreshAfterInterruptedLogin.current && navigation?.isFocused?.() !== false) void load();
    };
    const interruptLogin = () => {
      clearMaterialPreview();
      // A hidden route must not retain an unsent school password or unlink confirmation.
      setPassword('');
      setDisconnectRevision(null);
      if (connectController.current) refreshAfterInterruptedLogin.current = true;
      cancelConnect(false);
    };
    const refreshClock = () => {
      if (!current()) return;
      const timestamp = Date.now();
      setNow(timestamp);
      const binding = latestConnection.current;
      // A resumed or expired session must never replay login or an in-flight write.
      if (!lock.current && !attendanceWriteBusy.current && binding?.connected && !hasLiveExpiry(binding, timestamp)) {
        lost(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
      }
    };
    const subscription = AppState.addEventListener('change', (state) => {
      appActive = state === 'active';
      if (appActive) {
        refreshClock();
        resumeInterruptedLogin();
      } else {
        interruptLogin();
      }
    });
    const clock = setInterval(refreshClock, 60_000);
    const unsubscribeBlur = navigation?.addListener('blur', interruptLogin);
    const unsubscribeFocus = navigation?.addListener('focus', () => {
      if (appActive) refreshClock();
      resumeInterruptedLogin();
    });
    return () => {
      mounted.current = false;
      if (connectController.current) {
        // A context refresh can remount this workspace for the same nuni owner.
        // The cancelled request may already have committed on the server.
        bindingConsent.changed(owner, latestConnection.current?.revision ?? null, latestConnection.current?.account);
        connectController.current.abort();
        connectController.current = null;
      }
      rememberedKey.current = null;
      draftIdentity.current = null;
      fileCache.dispose();
      clearInterval(clock);
      subscription.remove();
      unsubscribeBlur?.();
      unsubscribeFocus?.();
    };
    // The enclosing route remounts this workspace synchronously on owner/context changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, navigation]);
  async function connect() {
    if (
      lock.current ||
      assignmentBusy ||
      attendanceWriteBusy.current ||
      !current() ||
      !statusKnown ||
      awaitingBindingConsent ||
      !account.trim() ||
      !password
    )
      return;
    const secret = password;
    setDisconnectRevision(null);
    setPassword('');
    lock.current = true;
    const controller = new AbortController();
    connectController.current = controller;
    const matches = () => current() && connectController.current === controller && !controller.signal.aborted;
    clearMaterialPreview();
    ++courseRequest.current;
    ++indexRequest.current;
    setCoursePeriod(undefined);
    clearAcceptedDirectory();
    setCourseIndex(null);
    setIndexError('');
    setIndexLoading(false);
    setCourseLoading(false);
    setBusy('正在驗證校方帳號…');
    setError('');
    setSelected(null);
    setSnapshot(null);
    setCourseId(undefined);
    let refreshConflict = false;
    try {
      const value = await client.connect(account, secret, connection?.revision ?? null, controller.signal);
      if (!matches()) return;
      if (!hasLiveExpiry(value)) {
        bindingConsent.changed(owner, latestConnection.current?.revision ?? null, account);
        lost(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
        return;
      }
      acceptConnection(value);
      setReconnecting(false);
      void loadCourseIndex(value);
      if (session?.campusLogin && !appliedEntry.current.timetableToken) {
        if (pendingEntry.current === null) pendingEntry.current = undefined;
        void readCourseData(value, null);
      }
    } catch (failure) {
      if (!matches()) return;
      if (failure instanceof NuniError && failure.code === 'TRONCLASS_BINDING_CHANGED') {
        // Refresh authoritative status only after releasing the login lock.
        // A replacement school account still requires explicit confirmation.
        lost(failure);
        refreshConflict = true;
        return;
      }
      // An ambiguous login outcome may include a first binding on another device.
      // Do not resume private reads until the observed school account is confirmed.
      bindingConsent.changed(owner, latestConnection.current?.revision ?? null, account);
      latestConnection.current = null;
      setConnection(null);
      rememberedKey.current = null;
      setStatusKnown(false);
      setReconnecting(true);
      setError(nativeTronClassError(failure));
    } finally {
      if (connectController.current === controller) {
        connectController.current = null;
        lock.current = false;
        if (current()) {
          setBusy('');
          if (refreshConflict) void load(true);
        }
      }
    }
  }
  function cancelConnect(refreshStatus = true) {
    const controller = connectController.current;
    if (!controller) return;
    connectController.current = null;
    controller.abort();
    lock.current = false;
    if (!current()) return;
    setBusy('');
    setPassword('');
    setConnection(null);
    latestConnection.current = null;
    rememberedKey.current = null;
    setStatusKnown(false);
    setReconnecting(true);
    // Cancellation cannot prove which school account won the server CAS.
    bindingConsent.changed(owner, connection?.revision ?? null, account);
    // Never replay credentials; first fetch authoritative connection status.
    if (refreshStatus) void load();
  }
  async function disconnect() {
    if (lock.current || assignmentBusy || attendanceWriteBusy.current || !current() || !statusKnown || !connection?.revision ||
      disconnectRevision !== connection.revision || latestConnection.current?.revision !== disconnectRevision) return;
    lock.current = true;
    clearMaterialPreview();
    ++courseRequest.current;
    ++indexRequest.current;
    setCoursePeriod(undefined);
    clearAcceptedDirectory();
    setCourseIndex(null);
    setIndexError('');
    setIndexLoading(false);
    setCourseLoading(false);
    setBusy('正在解除連接…');
    setError('');
    clearDrafts();
    setSelected(null);
    setSnapshot(null);
    setCourseId(undefined);
    setPassword('');
    rememberedKey.current = null;
    setDisconnectRevision(null);
    // Record revocation intent before the request: a context remount may occur
    // before the server reply, and the old screen cannot update consent then.
    bindingConsent.changed(owner, connection.revision, connection.account);
    let refreshConflict = false;
    try {
      const value = await client.disconnect(connection.revision);
      if (current()) {
        bindingConsent.accept(owner, value.revision, value.account);
        acceptConnection(value);
      }
    } catch (failure) {
      if (current()) {
        if (failure instanceof NuniError && failure.code === 'TRONCLASS_BINDING_CHANGED') {
          // Refresh status only after releasing the write lock. Never replay unlink.
          lost(failure);
          refreshConflict = true;
          return;
        }
        // Respect explicit revocation even if the same binding survives a lost reply.
        bindingConsent.changed(owner, latestConnection.current?.revision ?? connection.revision, connection.account);
        latestConnection.current = null;
        setConnection(null);
        setStatusKnown(false);
        setError(`${nativeTronClassError(failure)} 請讀取狀態，確認是否已解除。`);
      }
    } finally {
      lock.current = false;
      if (current()) {
        setBusy('');
        if (refreshConflict) void load(true);
      }
    }
  }
  async function selectCourse(target: number | null, origin?: 'directory') {
    if (!current() || lock.current || assignmentBusy || attendanceWriteBusy.current || !statusKnown || awaitingBindingConsent || !connection?.connected || !connection.revision) return;
    const directory = courseIndex?.courses ?? snapshot?.courses;
    if (target !== null && !directory?.some((course) => course.id === target)) return;
    // Only an explicit directory selection dismisses the optional settings.
    // Refreshes and recovery must retain their existing account-confirmation flow.
    if (origin === 'directory') {
      setManagingConnection(false);
      setDisconnectRevision(null);
    }
    pendingEntry.current = undefined;
    if (target !== initialCourse) pendingHomework.current = undefined;
    if (target !== null && tab === 'attendance') {
      // Attendance has its own verified read. Homework synchronization must
      // not delay a student's check-in or reintroduce an earlier course.
      clearMaterialPreview();
      ++courseRequest.current;
      setCourseId(target);
      setSelected(null);
      setSnapshot(null);
      setCourseLoading(false);
      setQuery('');
      setHomeworkFilter('all');
      setError('');
      return;
    }
    if (target === null) setTab('homework');
    await readCourseData(connection, target);
  }
  function selectTab(value: CourseTab) {
    if (!current() || lock.current || assignmentBusy || attendanceWriteBusy.current) return;
    if (!connection?.revision || !permitsCourseRead(connection.revision)) return;
    if (tab !== value) clearMaterialPreview();
    setTab(value);
    if (value === 'attendance' && tab !== value) {
      ++courseRequest.current;
      setCourseLoading(false);
      setError('');
    }
    if (value !== 'attendance' && value !== 'exams' && value !== 'grades' && courseId != null && !snapshot && !courseLoading && connection)
      void readCourseData(connection, courseId, coursePeriod);
  }
  function showCourseDirectory() {
    if (!current() || lock.current || assignmentBusy || attendanceWriteBusy.current) return;
    // Returning to the directory can reveal cached private course names.
    if (!connection?.revision || !permitsCourseRead(connection.revision)) return;
    pendingHomework.current = undefined;
    // A late course response must not reopen private content after returning.
    clearMaterialPreview();
    ++courseRequest.current;
    setCourseId(undefined);
    setSelected(null);
    setSnapshot(null);
    setCourseLoading(false);
    setError('');
    setQuery('');
    setHomeworkFilter('all');
  }
  const revokeCourseAccess = React.useCallback(() => {
    if (courseId != null && latestConnection.current?.revision)
      rememberNativeTronClassAttendanceAttempts({ owner, revision: latestConnection.current.revision, courseId }, {});
    invalidateCourseRead();
    ++indexRequest.current;
    acceptedDirectory.current = null;
    acceptedDirectoryTime.current = null;
    setSnapshot(null);
    setSelected(null);
    setCourseIndex(null);
    setCourseId(undefined);
    setCourseLoading(false);
    setIndexLoading(false);
    setAssignmentBusy(false);
    setQuery('');
    setHomeworkFilter('all');
    setError('目前無法確認課程讀取權限，已收起先前的課務內容。請重新整理課程清單。');
  }, [clearMaterialPreview, courseId, owner]);
  function openSource(href: string) {
    const url = safeTronClassSourceHref(href);
    if (!url || !current()) return;
    void Linking.openURL(url).catch(() => { if (current()) setError('無法開啟校方原頁。'); });
  }
  const courseAccessRevoked = courseId != null && !!courseIndex && !courseIndex.partial && !courseIndex.errors.length &&
    !courseIndex.courses.some((course) => course.id === courseId);
  useEffect(() => {
    if (courseAccessRevoked) revokeCourseAccess();
  }, [courseAccessRevoked, revokeCourseAccess]);
  // Keep the latest read handlers without replaying a consumed route when course data changes.
  const entryActions = useRef({ loadCourseIndex, openPendingCourse });
  entryActions.current = { loadCourseIndex, openPendingCourse };
  useEffect(() => {
    if (appliedEntry.current === entry || busy || assignmentBusy || attendanceWriteBusy.current || lock.current || !client.isCurrent()) return;
    // A new entry asks for a fresh course choice. Wait for explicit writes to
    // settle and retain local drafts; never remount an in-flight editor.
    appliedEntry.current = entry;
    pendingEntry.current = entry.course;
    pendingTimetable.current = entry.timetable;
    pendingHomework.current = entry.homework;
    clearMaterialPreview();
    ++courseRequest.current;
    setCourseId(undefined);
    setSelected(null);
    setSnapshot(null);
    setCourseLoading(false);
    setError('');
    setQuery('');
    setHomeworkFilter('all');
    setTab(entry.tab);
    const binding = latestConnection.current;
    if (binding?.connected && entry.timetable && !awaitingBindingConsent && statusKnown) {
      clearAcceptedDirectory();
      setCourseIndex(null);
      setCoursePeriod(undefined);
      void entryActions.current.loadCourseIndex(binding);
      return;
    }
    const directory = acceptedDirectory.current;
    if (binding?.connected && directory && directory.revision === binding.revision && !coursePeriod)
      entryActions.current.openPendingCourse(binding, directory);
  }, [entry, busy, assignmentBusy, attendanceBusy, client, clearMaterialPreview, awaitingBindingConsent, statusKnown, coursePeriod]);
  async function downloadMaterial(
    material: TronClassSnapshot['materials'][number],
    file: TronClassSnapshot['materials'][number]['files'][number],
    action: 'share' | 'preview' = 'share',
  ) {
    if (coursePeriod || !current() || lock.current || assignmentBusy || attendanceWriteBusy.current || courseLoading || !connection?.revision)
      return;
    const target = nativeTronClassDownloadTarget(material, file, connection.revision);
    if (!target) return;
    if (action === 'preview' && (!canPreviewNativeTronClassMaterial(file.name) || tab !== 'materials' ||
      courseId !== material.courseId || !snapshot?.materials.includes(material) || !material.files.includes(file))) return;
    clearMaterialPreview();
    const epoch = previewEpoch.current;
    const generation = courseRequest.current;
    const live = () => {
      const binding = latestConnection.current;
      return (
        binding?.connected === true &&
        binding.revision === target.revision &&
        typeof binding.expiresAt === 'string' &&
        Number.isFinite(Date.parse(binding.expiresAt)) &&
        new Date(binding.expiresAt).toISOString() === binding.expiresAt &&
        Date.parse(binding.expiresAt) > Date.now()
      );
    };
    const expired = () => {
      if (current() && latestConnection.current?.revision === target.revision && !live())
        lost(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
    };
    if (!live()) {
      expired();
      return;
    }
    const matches = () => current() && courseRequest.current === generation && live() &&
      (action !== 'preview' || previewEpoch.current === epoch);
    lock.current = true;
    setBusy(action === 'preview' ? `正在讀取 ${file.name}…` : `正在下載 ${file.name}…`);
    setError('');
    let refreshConflict = false;
    try {
      const downloaded = await client.download(target);
      if (!matches()) {
        expired();
        return;
      }
      if (action === 'preview') {
        const value = createNativeTronClassMaterialPreview(file.name, downloaded);
        if (!matches()) return;
        if (value) setMaterialPreview({ material, file, revision: target.revision, generation, value });
        else setError('這份檔案無法安全預覽，可使用原有的下載功能。');
        return;
      }
      await fileCache.share(downloaded, matches);
      expired();
    } catch (failure) {
      if (!matches()) {
        expired();
        return;
      }
      if (failure instanceof NuniError && failure.code === 'TRONCLASS_BINDING_CHANGED') {
        // Refresh only status after releasing the download lock; never replay the attachment.
        lost(failure);
        refreshConflict = true;
      } else if (tronClassConnectionLost(failure)) lost(failure);
      else if (isCourseAccessFailure(failure)) revokeCourseAccess();
      else setError(nativeTronClassError(failure));
    } finally {
      lock.current = false;
      if (current()) {
        setBusy('');
        if (refreshConflict) void load(true);
      }
    }
  }
  const canReadCourses = !!connection?.connected && statusKnown && !awaitingBindingConsent && !reconnecting && !busy && !courseAccessRevoked;
  const catalogReady = canReadCourses && !!snapshot;
  const ready = catalogReady && !courseLoading;
  const courses = courseIndex?.courses ?? snapshot?.courses ?? [];
  const selectedCourse = courses.find((course) => course.id === courseId);
  const courseSearch = courseQuery.trim().toLocaleLowerCase();
  const visibleCourses = courses.filter((course) =>
    `${tronClassCourseLabel(course)} ${tronClassCourseMeta(course)}`.toLocaleLowerCase().includes(courseSearch));
  const matchingHomework = snapshot?.homework.filter((row) =>
    (courseId === null || row.courseId === courseId) &&
    `${row.title} ${row.courseName}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  ) ?? [];
  const homeworkCounts: Record<HomeworkFilter, number> = { all: matchingHomework.length, pending: 0, overdue: 0, unknown: 0, submitted: 0 };
  for (const row of matchingHomework) homeworkCounts[tronClassHomeworkState(row, now)]++;
  const homework = matchingHomework
    .filter((row) => homeworkFilter === 'all' || tronClassHomeworkState(row, now) === homeworkFilter)
    .sort((left, right) => compareTronClassHomework(left, right, now));
  const overviewContents = !!loginRevision && connection?.revision === loginRevision && courseId === null;
  const announcements = snapshot?.announcements.filter((row) => overviewContents || row.courseId === courseId) ?? [];
  const materials = snapshot?.materials.filter((row) => overviewContents || row.courseId === courseId) ?? [];
  const chooseAssignment = (row: TronClassHomework) => {
    if (!ready || assignmentBusy || attendanceWriteBusy.current || !current() || !connection?.revision || courseworkRoles.get(row.courseId) === 'teacher') return;
    // A tap can land after expiry but before the next clock tick. Never mount an
    // assignment panel, or restore its private draft, for an expired binding.
    if (!permitsCourseRead(connection.revision)) return;
    const draft = drafts.find((item) => item.courseId === row.courseId && item.homeworkId === row.id);
    if (!draft && drafts.length >= MAX_LOCAL_DRAFTS) {
      setError(`本頁已保留 ${MAX_LOCAL_DRAFTS} 份草稿。請先繼續或丟棄其中一份，再開啟其他作業。`);
      return;
    }
    setError('');
    pendingHomework.current = undefined;
    setSelected(row);
  };
  const reviewScope = connection?.connected && connection.studentKey && connection.revision
    ? JSON.stringify([owner, connection.studentKey, connection.revision]) : null;
  function isBindingCurrent() {
    const binding = latestConnection.current;
    const expiry = Date.parse(binding?.expiresAt ?? '');
    return current() && connection?.connected === true && binding?.connected === true &&
      binding.revision === connection.revision && binding.studentKey === connection.studentKey &&
      Number.isFinite(expiry) && expiry > Date.now();
  }
  function openSchoolCoursePage(url: string, title: string, targetCourseId: number) {
    if (!isBindingCurrent() || !connection?.revision || coursePeriod || !safeTronClassSourceHref(url) ||
      !courses.some(course => course.id === targetCourseId) || courseId === undefined) return;
    setSchoolPage({ url, title, revision: connection.revision, courseId: targetCourseId, returnScope: courseId,
      readSequence: courseRequest.current, visit: ++schoolPageVisit.current });
  }
  function closeSchoolCoursePage() {
    const page = schoolPage;
    if (!page || !current() || schoolPageVisit.current !== page.visit) return;
    ++schoolPageVisit.current;
    setSchoolPage(null);
    const binding = latestConnection.current;
    if (!binding || !isBindingCurrent() || binding.revision !== page.revision ||
      courseRequest.current !== page.readSequence || courseId !== page.returnScope ||
      !courses.some(course => course.id === page.courseId)) return;
    // A school page can contain any course action. Refresh the original nuni view;
    // closing the form alone is never evidence that a school action succeeded.
    void readCourseData(binding, page.returnScope);
  }
  const noteSchoolId = notesSchool?.selectionReady && isProvidenceSchoolId(notesSchool.schoolId)
    ? notesSchool.schoolId : null;
  const studentKey = connection?.studentKey;
  // The selected course and student identity must belong to the same live school binding.
  const directoryRevision = (courseIndex ?? snapshot)?.revision;
  const notesScope = canReadCourses && selectedCourse && noteSchoolId && studentKey &&
    /^[a-f0-9]{64}$/.test(studentKey) && directoryRevision === connection?.revision && isBindingCurrent()
    ? {
        source: 'tronclass' as const,
        ownerId: JSON.stringify([owner, studentKey]),
        schoolId: noteSchoolId,
        courseId: String(selectedCourse.id),
      }
    : null;
  const notesVisit = notesScope ? JSON.stringify([courseNotesStorageKey(notesScope), connection?.revision]) : '';
  if (notesScope && openedNotes === notesVisit && selectedCourse) {
    return (
      <VerifiedCourseNotes
        key={notesVisit}
        scope={notesScope}
        courseName={selectedCourse.name}
        navigation={navigation ?? undefined}
        onClose={() => setOpenedNotes('')}
        isCurrent={isBindingCurrent}
      />
    );
  }
  const usesCourseSnapshot = tab !== 'exams' && tab !== 'school' && tab !== 'attendance';
  const showConnectionSummary = connection?.connected && statusKnown && !awaitingBindingConsent && !reconnecting;
  const openTeachingAssignment = (row: TronClassHomework) => {
    if (!ready || assignmentBusy || !current()) return;
    openSchoolCoursePage(tronClassActivityHref(row.courseId, row.id), row.title, row.courseId);
  };
  return (
    <TronClassSchoolAccount.Provider value={{
      account: connection?.account ?? null,
      reviewed: () => !!reviewScope && reviewScope === reviewedSchoolBinding.current && isBindingCurrent(),
      confirm: () => { if (isBindingCurrent()) reviewedSchoolBinding.current = reviewScope; },
      clear: () => { reviewedSchoolBinding.current = null; },
    }}>
    <AIScreen keyboardShouldPersistTaps="handled">
      <AIHero
        title="TronClass 課務"
        subtitle="獨立連接靜宜大學帳號，在 App 查看課程、整理與核對作業。"
      />
      {schoolPage && connection?.connected && connection.revision === schoolPage.revision ? (
        <TronClassSchoolForm url={schoolPage.url} title={schoolPage.title} kind="course"
          isCurrent={isBindingCurrent} onClose={closeSchoolCoursePage} />
      ) : null}
      {showConnectionSummary ? (
        <Pressable accessibilityRole="button" accessibilityLabel="管理校方連線"
          accessibilityValue={{ text: `已連接 ${connection.userName || connection.account}` }}
          accessibilityState={{ expanded: managingConnection, disabled: !!busy || writeBusy }}
          disabled={!!busy || writeBusy}
          onPress={() => { setManagingConnection(!managingConnection); setDisconnectRevision(null); }}
          style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
            flexWrap: 'wrap', gap: 6, paddingHorizontal: 8 }}>
          <Text style={{ color: aiTokens.muted }}>已連接 {connection.userName || connection.account}</Text>
          <Text style={{ color: aiTokens.ai }}>{managingConnection ? '收起連線設定' : '管理連線'}</Text>
        </Pressable>
      ) : null}
      {!showConnectionSummary || managingConnection ? (
        <AICard title={!statusKnown
          ? '連接狀態待確認'
          : awaitingBindingConsent
            ? '校方帳號待確認'
            : connection?.connected
              ? '校方連線設定'
              : '連接靜宜玩課雲'}>
          {statusKnown && connection?.connected ? (
            <Text style={copy}>
              帳號：{connection.account} · 有效至 {tronClassNativeTime(connection.expiresAt)}
            </Text>
          ) : null}
          <Text style={copy}>
            校方密碼僅用於這次驗證；文字草稿留在本頁，附件會暫存於 App
            並在離頁時清除。連接不會改變你的 nuni 身分。
          </Text>
          {(reconnecting || !connection?.connected) && statusKnown && !awaitingBindingConsent ? (
            <>
              <Text style={copy}>用靜宜大學帳號連接課程、作業、公告與教材。校方密碼僅用於這次驗證。</Text>
              <Text style={copy}>
                {owner.startsWith('platform:')
                  ? '這筆連接會儲存在目前的 nuni 平台帳號。下次請用同一個平台帳號登入。'
                  : '這筆連接會儲存在目前登入 App 的帳號。下次請用同一個帳號和登入方式。'}
              </Text>
              <Text style={copy}>{initialCourse === undefined ? '連接後先讀取你的課程清單，再由你選擇要查看的課務。'
                : initialCourse === null ? '連接後會開啟你的跨課程作業清單。' : '連接後將從你的課程清單核對並開啟所選課務。'}</Text>
              <TextInput
                accessibilityLabel="TronClass 帳號"
                value={account}
                onChangeText={setAccount}
                editable={!busy && !writeBusy}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={200}
                placeholder="學校帳號"
                placeholderTextColor={aiTokens.muted}
                style={field}
              />
              <TextInput
                accessibilityLabel="TronClass 密碼"
                value={password}
                onChangeText={setPassword}
                editable={!busy && !writeBusy}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                textContentType="none"
                maxLength={1000}
                placeholder="校方密碼"
                placeholderTextColor={aiTokens.muted}
                style={field}
              />
              <AIButton
                label="驗證並連接 TronClass"
                disabled={!!busy || assignmentBusy || !account.trim() || !password}
                onPress={() => void connect()}
              />
              {connection?.connected ? <AIButton label="取消切換帳號" variant="ghost" disabled={!!busy}
                onPress={() => {
                  setPassword('');
                  setAccount(connection.account || '');
                  setReconnecting(false);
                  setManagingConnection(false);
                }} /> : null}
              {schoolPortal && !connection?.connected ? (
                <AIButton label="只登入校方網站" variant="ghost" disabled={!!busy}
                  onPress={() => {
                    if (!current()) return;
                    void webBrowserOpenWithPuTronClassGate(schoolPortal.url, 'student-workspace').then((opened) => {
                      if (!opened && current()) setError('無法開啟校方登入頁面。');
                    });
                  }} />
              ) : null}
            </>
          ) : null}
          {statusKnown && connection?.connected && !reconnecting && !awaitingBindingConsent ? (
            <AIButton
              label="重新連接或切換校方帳號"
              variant="ghost"
              disabled={!!busy || writeBusy}
              onPress={() => {
                if (!current() || attendanceWriteBusy.current) return;
                setReconnecting(true);
                setPassword('');
                setSelected(null);
                setDisconnectRevision(null);
              }}
            />
          ) : null}
          {connection?.revision && statusKnown ? (
            <AIButton
              label="解除 TronClass 連接"
              variant="ghost"
              disabled={!!busy || writeBusy}
              onPress={() => {
                if (current() && !lock.current && !attendanceWriteBusy.current) setDisconnectRevision(connection.revision);
              }}
            />
          ) : null}
          {statusKnown && disconnectRevision && disconnectRevision === connection?.revision ? (
            <View>
              <Text style={copy}>解除後會清除本頁課務與草稿；已發出的作業不會撤回。</Text>
              <AIButton
                label="確認解除連接並清除草稿"
                variant="danger"
                disabled={!!busy || writeBusy}
                onPress={() => void disconnect()}
              />
              <AIButton
                label="取消解除"
                variant="ghost"
                disabled={!!busy}
                onPress={() => setDisconnectRevision(null)}
              />
            </View>
          ) : null}
          <AIButton
            label={statusKnown && awaitingBindingConsent ? '繼續讀取目前帳號的課程' : connection?.connected && statusKnown ? '重新整理課程清單' : '重新讀取連接狀態'}
            variant="ghost"
            disabled={!!busy || writeBusy}
            onPress={() => {
              if (attendanceWriteBusy.current) return;
              if (statusKnown && awaitingBindingConsent && connection?.connected && current() && !lock.current) {
                // Consent may have been shown before expiry; never accept a stale revision.
                if (!connection.revision || !permitsCourseRead(connection.revision)) return;
                acceptConnection(connection);
                setError('');
                void loadCourseIndex(connection);
              } else void load();
            }}
          />
        </AICard>
      ) : null}
      {busy ? (
        <AICard>
          <ActivityIndicator accessibilityLabel={busy} />
          <Text accessibilityLiveRegion="polite" style={copy}>
            {busy}
          </Text>
          {connectController.current && (
            <AIButton label="取消連接" variant="ghost" onPress={() => cancelConnect()} />
          )}
        </AICard>
      ) : null}
      {error ? (
        <AICard>
          <Text accessibilityRole="alert" style={{ ...copy, color: aiTokens.danger }}>
            {error}
          </Text>
          {canReadCourses && !snapshot && !courseLoading && courseId !== undefined && (
            <AIButton label="重試讀取課務" variant="ghost" onPress={() => void selectCourse(courseId)} />
          )}
        </AICard>
      ) : null}
      {!coursePeriod && drafts.length > 0 && !ready ? (
        <AICard title="本頁草稿等待恢復">
          <Text style={copy}>
            {canReadCourses
              ? '選擇草稿所屬課程，重新取得原作業後即可恢復文字與附件。'
              : '重新連接經校方驗證的同一帳號後，可在同一份作業恢復文字與附件。'}
          </Text>
          <AIButton label="丟棄保留的草稿" variant="ghost" disabled={!!busy} onPress={clearDrafts} />
        </AICard>
      ) : null}
      {ready && selected ? (
        <TronClassAssignmentPanel
          key={`${connection.revision}:${connection.studentKey ?? ''}:${selected.courseId}:${selected.id}`}
          client={client}
          fileCache={fileCache}
          revision={connection.revision!}
          studentKey={rememberedKey.current}
          homework={selected}
          initialDraft={draftIdentity.current === connection.studentKey
            ? drafts.find((item) => item.courseId === selected.courseId && item.homeworkId === selected.id)
            : undefined}
          onDraftChange={(value) => rememberDraft(value, selected.courseId, selected.id)}
          onBusy={setAssignmentBusy}
          isBindingCurrent={() => {
            const binding = latestConnection.current;
            return current() && binding?.connected === true && binding.revision === connection.revision &&
              binding.studentKey === connection.studentKey &&
              typeof binding.expiresAt === 'string' && Number.isFinite(Date.parse(binding.expiresAt)) &&
              new Date(binding.expiresAt).toISOString() === binding.expiresAt && Date.parse(binding.expiresAt) > Date.now();
          }}
          onConnectionLost={(failure) => {
            if (latestConnection.current?.revision === connection.revision) lost(failure);
          }}
          onSubmitted={() => {
            if (!current() || latestConnection.current?.revision !== connection.revision) return;
            // A read already in flight may still contain the pre-submission
            // status. Later explicit refreshes remain authoritative.
            clearMaterialPreview();
            ++courseRequest.current;
            setCourseLoading(false);
            setSnapshot((value) => value?.revision === connection.revision ? {
              ...value,
              homework: value.homework.map((row) => row.courseId === selected.courseId && row.id === selected.id
                ? { ...row, submitted: true } : row),
            } : value);
            setSelected((value) => value?.courseId === selected.courseId && value.id === selected.id
              ? { ...value, submitted: true } : value);
          }}
          onClose={() => {
            if (connection.revision && permitsCourseRead(connection.revision)) setSelected(null);
          }}
        />
      ) : null}
      {canReadCourses && !selected && <AIButton
        label={coursePeriod === 'ended' ? '當期課程' : '歷年課程'}
        variant="ghost" disabled={writeBusy} onPress={switchCoursePeriod} />}
      {indexError && !selected ? <AICard title="課程清單尚未讀取完成">
        <Text accessibilityRole="alert" style={copy}>{indexError}</Text>
        <AIButton label="重新讀取課程清單" disabled={indexLoading || !!busy || writeBusy}
          onPress={() => { if (connection && !attendanceWriteBusy.current) void loadCourseIndex(connection, coursePeriod); }} />
      </AICard> : null}
      {canReadCourses && !selected && courseId === undefined ? (
          <AICard title={coursePeriod ? '歷年課程' : '我的校方課程'}>
            {courseIndex || snapshot ? (
              <Text style={copy}>清單更新時間：{tronClassNativeTime(courseIndex?.fetchedAt ?? snapshot!.fetchedAt)}</Text>
            ) : indexLoading ? <ActivityIndicator accessibilityLabel="正在讀取課程清單" /> : null}
            <Text style={copy}>來源：靜宜玩課雲。依學期與課號選課，再查看作業、公告與教材。</Text>
            {courseIndex?.partial ? <Text style={copy}>部分課程清單尚未取得，可先選擇已顯示的課程。</Text> : null}
            {courses.length > 0 ? <TextInput accessibilityLabel="搜尋課程"
              placeholder="課名、學期、課號或老師" placeholderTextColor={aiTokens.muted}
              value={courseQuery} onChangeText={setCourseQuery} autoCorrect={false} style={field} /> : null}
            {!coursePeriod && <AIButton
              label="顯示全部課程作業"
              variant="ghost"
              onPress={() => void selectCourse(null)}
            />}
            {visibleCourses.map((course) => (
              <AIRow
                key={course.id}
                title={tronClassCourseLabel(course)}
                subtitle={[course.scheduleText ?? course.schedule, tronClassCourseMeta(course),
                  tronClassCourseStatusLabel(course.status)].filter(Boolean).join(' · ')}
                onPress={() => void selectCourse(course.id)}
              />
            ))}
            {courses.length > 0 && !visibleCourses.length ? <Text style={copy}>
              沒有符合搜尋條件的課程，試試課名、學期或老師姓名。
            </Text> : null}
            {(courseIndex || snapshot) && !courses.length ? (
              <Text style={copy}>
                目前沒有取得課程。若預期應有資料，請重新整理或到校方確認修課名單。
              </Text>
            ) : null}
          </AICard>
      ) : null}
      {canReadCourses && !selected && courseId !== undefined ? (
        <AICard title={courseId === null ? '跨課程作業總覽' : selectedCourse?.name || '所選課程'}>
          {notesScope && <AIButton label="課程筆記" onPress={() => setOpenedNotes(notesVisit)} />}
          <Text style={copy}>
            {selectedCourse
              ? [tronClassCourseMeta(selectedCourse), tronClassCourseStatusLabel(selectedCourse.status)].filter(Boolean).join(' · ')
              : overviewContents ? '各課程的作業、公告與教材' : '涵蓋校方回傳的課程，可能包含不同學期。個別課程的公告與教材請回到課程清單選課。'}
          </Text>
          {!coursePeriod && (courseIndex || snapshot) && courses.some(course => course.schedule) && <View>
            <Text style={copy}>TronClass 課表</Text>
            {courses.filter(course => course.schedule).map(course => (
              <Text key={course.id} style={copy}>{course.name} · {course.schedule}</Text>
            ))}
          </View>}
          {snapshot ? <Text style={{ ...copy, color: aiTokens.muted, fontSize: 12 }}>
            課務更新時間：{tronClassNativeTime(snapshot.fetchedAt)}
          </Text> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <AIButton label="返回課程清單" variant="ghost" style={{ flex: 1 }} disabled={writeBusy} onPress={showCourseDirectory} />
            {usesCourseSnapshot ? (
              <AIButton label={courseId === null ? '重新讀取跨課程作業' : '重新讀取這門課'}
                variant="ghost" style={{ flex: 1 }} disabled={courseLoading}
                onPress={() => void selectCourse(courseId)} />
            ) : null}
          </View>
          {courseId !== null ? <ScrollView horizontal testID="tronclass-course-tabs"
            showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, marginTop: 12 }}
            contentContainerStyle={{ flexDirection: 'row', gap: 8 }}>
            {courseTabs.map(({ value, label }) => (
              <Pressable key={value} accessibilityRole="button"
                accessibilityLabel={courseTabLabels[value]}
                accessibilityState={{ selected: tab === value, disabled: writeBusy }} disabled={writeBusy} onPress={() => selectTab(value)}
                style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 16,
                  borderRadius: 8, borderWidth: 1, borderColor: tab === value ? aiTokens.ai : aiTokens.border,
                  backgroundColor: tab === value ? aiTokens.aiSoft : aiTokens.surface }}>
                <Text style={{ color: aiTokens.text }}>{label}</Text>
              </Pressable>
            ))}
          </View> : null}
        </AICard>
      ) : null}
      {canReadCourses && !selected && selectedCourse && connection.revision && tab === 'school' ? (
        <TronClassCourseGrades
          key={`${connection.revision}:${selectedCourse.id}:${selectedCourse.courseRole ?? 'unknown'}`}
          client={client} courseId={selectedCourse.id} courseRole={selectedCourse.courseRole}
          revision={connection.revision} refreshKey={courseGradeRefreshKey}
          isBindingCurrent={isBindingCurrent}
          onConnectionChanged={(failure) => {
            if (latestConnection.current?.revision !== connection.revision) return;
            if (recoverReadConflict(failure)) return;
            if (tronClassConnectionLost(failure)) lost(failure);
            else if (isCourseAccessFailure(failure)) revokeCourseAccess();
          }}
          onOpenSchoolGrades={() => openSchoolCoursePage(tcBuildScoreUrl(selectedCourse.id), selectedCourse.name + ' · 課程成績', selectedCourse.id)}
        />
      ) : null}
      {canReadCourses && !selected && selectedCourse && connection?.revision && tab === 'exams' && coursePeriod ? (
        <CourseResults key={JSON.stringify([selectedCourse.id, connection.revision, selectedCourse.courseRole, coursePeriod, 'exams'])}
          client={client} courseId={selectedCourse.id} revision={connection.revision} expiresAt={connection.expiresAt}
          coursePeriod={coursePeriod} student={selectedCourse.courseRole === 'student'} tab="exams" onAccessError={reason => {
            if (!current() || latestConnection.current?.revision !== connection.revision || recoverReadConflict(reason)) return;
            if (tronClassConnectionLost(reason)) lost(reason);
            else if (isCourseAccessFailure(reason)) revokeCourseAccess();
          }} />
      ) : null}
      {canReadCourses && selectedCourse && connection.revision ? (
        // Stays mounted for the course so returning to the tab reuses the list it read.
        <TronClassCourseExams
          key={`exams:${connection.revision}:${selectedCourse.id}:${selectedCourse.courseRole ?? 'unknown'}`}
          visible={!selected && tab === 'exams'}
          client={client}
          courseId={selectedCourse.id}
          courseRole={selectedCourse.courseRole}
          revision={connection.revision}
          isBindingCurrent={isBindingCurrent}
          onAccessError={(failure) => {
            if (latestConnection.current?.revision !== connection.revision) return;
            // Same recovery as course reads: refresh status only, then wait for consent.
            if (recoverReadConflict(failure)) return;
            if (tronClassConnectionLost(failure)) lost(failure);
            else if (isCourseAccessFailure(failure)) revokeCourseAccess();
          }}
        />
      ) : null}
      {courseLoading && !selected && usesCourseSnapshot ? <AICard>
        <ActivityIndicator accessibilityLabel={courseId === null ? '正在讀取各課程作業' : '正在讀取所選課程'} />
        <Text style={copy}>{courseId === null ? '正在讀取各課程的作業…' : '正在讀取這門課的作業、公告與教材…'}</Text>
      </AICard> : null}
      {canReadCourses && !selected && courseId != null && connection?.revision && tab === 'attendance' ? (
        selectedCourse?.courseRole === 'teacher' ? <AICard title="教師點名">
          <AIButton label="到校方課程管理點名" variant="ghost" onPress={() => {
            const href = safeTronClassSourceHref(selectedCourse.href);
            if (href) void Linking.openURL(href).catch(() => setError('無法開啟校方點名管理，請稍後再試。'));
          }} />
        </AICard> : <TronClassAttendancePanel client={client} revision={connection.revision} courseId={courseId}
          onWriteBusy={reportAttendanceWriteBusy}
          onConnectionChanged={(failure) => {
            if (latestConnection.current?.revision !== connection.revision) return;
            if (recoverReadConflict(failure)) return;
            if (isCourseAccessFailure(failure) ||
              (failure instanceof NuniError && failure.code === 'TRONCLASS_COURSE_ACCESS_DENIED')) {
              revokeCourseAccess();
            } else lost(failure);
          }} />
      ) : null}
      {catalogReady && !selected && snapshot && tab !== 'attendance' ? (
        <>
          {snapshot.partial ? (
            <AICard title="部分資料尚未讀取完成">
              <Text accessibilityRole="alert" style={copy}>
                以下清單可能不完整。未讀到的項目不代表沒有作業。
              </Text>
              {snapshot.errors.map((issue, index) => (
                <Text key={index} style={copy}>
                  {issue.courseId ? `課程 ${issue.courseId}：` : ''}
                  {issue.message}
                </Text>
              ))}
              <AIButton
                label="重試讀取課務"
                variant="ghost"
                onPress={() => void selectCourse(courseId ?? null)}
              />
            </AICard>
          ) : null}
          {tab === 'activities' && courseId != null && !coursePeriod && connection?.revision ? (() => {
            const shown = snapshot;
            const course = courses.find((item) => item.id === courseId);
            return <TronClassOtherActivities
              key={`activities:${connection.revision}:${courseId}`}
              courseId={courseId} courseName={course?.name || '課程'} revision={connection.revision}
              readKey={courseRequest.current} readCourseId={courseId} snapshot={shown}
              loading={courseLoading} readFailed={false}
              isCurrent={() => isBindingCurrent() && shownSnapshot.current === shown}
              onRetry={() => void selectCourse(courseId)}
              onOpen={(url, title) => openSchoolCoursePage(url, title, courseId)}
            />;
          })() : tab === 'activities' && <AICard title="其他活動">
            {snapshot.otherActivities?.length ? snapshot.otherActivities.map(row =>
              <Text key={`${row.courseId}:${row.id}`} style={copy}>{row.title}</Text>
            ) : <Text style={copy}>{snapshot.otherActivities ? '目前沒有其他活動。' : '目前無法取得其他活動。'}</Text>}
          </AICard>}
          {tab === 'homework' ? <AICard
            title={
              courseId
                ? `${courses.find((course) => course.id === courseId)?.name || '課程'}的作業`
                : '跨課程作業'
            }
          >
            <TextInput accessibilityLabel="搜尋作業" placeholder="搜尋作業或課程名稱"
              placeholderTextColor={aiTokens.muted} value={query} onChangeText={setQuery}
              autoCorrect={false} style={field} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              {homeworkFilters.map(({ value, label }) => (
                <Pressable key={value} accessibilityRole="button"
                  accessibilityLabel={`${label}，${homeworkCounts[value]} 份`}
                  accessibilityState={{ selected: homeworkFilter === value }}
                  onPress={() => setHomeworkFilter(value)}
                  style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12,
                    borderRadius: 8, borderWidth: 1,
                    borderColor: homeworkFilter === value ? aiTokens.ai : aiTokens.border,
                    backgroundColor: homeworkFilter === value ? aiTokens.aiSoft : aiTokens.surface }}>
                  <Text style={{ color: aiTokens.text, fontSize: 14 }}>{label} {homeworkCounts[value]}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={{ ...copy, fontSize: 12, color: aiTokens.muted }}>
              待繳交與狀態待確認優先；已過截止另列，能否補交請開啟作業確認。
            </Text>
            {homework.map((row) => coursePeriod ? (
              <View key={`${row.courseId}:${row.id}`}>
                <Text style={copy}>{row.title}</Text>
                {!!row.deadlineLabel && <Text style={copy}>{row.deadlineLabel}</Text>}
                {safeTronClassSourceHref(row.href) && <AIButton label={`查看作業原頁：${row.title}`}
                  variant="ghost" onPress={() => openSource(row.href)} />}
              </View>
            ) : (
              <AIRow
                key={`${row.courseId}:${row.id}`}
                title={row.title}
                subtitle={`${row.courseName} · ${row.deadlineLabel || tronClassNativeTime(row.deadline)} · ${homeworkLabels[tronClassHomeworkState(row, now)]}`}
                onPress={() => chooseAssignment(row)}
              />
            ))}
            {!homework.length && !courseLoading ? (
              <Text style={copy}>
                {snapshot.partial
                  ? '目前已讀到的資料中沒有符合條件的作業；仍有資料未完成。'
                  : '目前沒有符合條件的作業。'}
              </Text>
            ) : null}
            {!coursePeriod && drafts.length > 0 ? <View>
              <Text style={copy}>本頁保留 {drafts.length} 份作業草稿；繳交結果請開啟作業查證。最多保留 {MAX_LOCAL_DRAFTS} 份。</Text>
              {drafts.map((draft) => {
                const target = snapshot.homework.find((row) => row.courseId === draft.courseId && row.id === draft.homeworkId);
                return <View key={`${draft.courseId}:${draft.homeworkId}`}>
                  <Text style={copy}>{target?.title ?? '待重新確認的作業'}</Text>
                  <AIButton
                    label={drafts.length === 1 ? '恢復本頁作業草稿' : `繼續編輯 ${target?.title ?? '待確認的作業'}`}
                    disabled={!target || !ready}
                    onPress={() => { if (target) chooseAssignment(target); }}
                  />
                  <AIButton
                    label={drafts.length === 1 ? '丟棄保留的草稿' : `丟棄 ${target?.title ?? '待確認的作業'} 的草稿`}
                    variant="ghost"
                    onPress={() => rememberDraft(null, draft.courseId, draft.homeworkId)}
                  />
                </View>;
              })}
            </View> : null}
          </AICard> : null}
          {courseId != null && tab === 'announcements' ? (
            <AICard title="校方公告">
              {!announcements.length ? <Text style={copy}>{snapshot.partial
                ? '這次未取得公告，請重試讀取或到校方確認。' : '這門課目前沒有公告。'}</Text> : null}
              {announcements
                .map((row) => (
                  <View key={`${row.courseId}:${row.id}`} style={{ marginBottom: 12 }}>
                    <Text style={{ ...copy, fontWeight: '600' }}>{row.title}</Text>
                    <Text style={copy}>
                      {row.courseName} · {tronClassNativeTime(row.publishedAt)}
                    </Text>
                    <Text selectable style={copy}>
                      {row.content}
                    </Text>
                  </View>
                ))}
            </AICard>
          ) : null}
          {(courseId != null || overviewContents) && tab === 'materials' ? (
            <AICard title="校方教材">
              {!materials.length ? <Text style={copy}>{snapshot.partial
                ? '這次未取得教材，請重試讀取或到校方確認。' : '這門課目前沒有教材。'}</Text> : null}
              {materials
                .map((row) => (
                  <View key={`${row.courseId}:${row.id}`} style={{ marginBottom: 12 }}>
                    <Text style={copy}>
                      {row.title} · {row.courseName}
                    </Text>
                    {row.content && <Text selectable style={copy}>{row.content}</Text>}
                    {row.files.map((file, index) => (
                      <View key={index}>
                        <Text style={copy}>
                          {file.name}
                          {file.allowDownload ? '' : '（校方未開放下載）'}
                        </Text>
                        {!coursePeriod && nativeTronClassDownloadTarget(row, file, connection.revision!) ? (
                          <>
                            {canPreviewNativeTronClassMaterial(file.name) ? (
                              <AIButton label={`站內預覽：${file.name}`} variant="ghost"
                                onPress={() => void downloadMaterial(row, file, 'preview')} />
                            ) : null}
                            <AIButton
                              label={`下載並分享：${file.name}`}
                              variant="ghost"
                              onPress={() => void downloadMaterial(row, file)}
                            />
                          </>
                        ) : null}
                        {materialPreview?.material === row && materialPreview.file === file &&
                          materialPreview.revision === connection.revision &&
                          materialPreview.generation === courseRequest.current &&
                          Date.parse(connection.expiresAt ?? '') > Date.now() && current() ? (
                          <View accessibilityLabel={`${file.name} 站內預覽`}>
                            {materialPreview.value.kind === 'text' ? (
                              <Text selectable style={copy}>{materialPreview.value.text}</Text>
                            ) : (
                              <Image source={{ uri: materialPreview.value.uri }} resizeMode="contain"
                                accessibilityLabel={file.name} style={{ width: '100%', height: 240 }}
                                onError={() => {
                                  if (current()) { clearMaterialPreview(); setError('無法顯示圖片，可使用下載功能。'); }
                                }} />
                            )}
                            <AIButton label="關閉教材預覽" variant="ghost" onPress={clearMaterialPreview} />
                          </View>
                        ) : null}
                      </View>
                    ))}
                    {safeTronClassSourceHref(row.href) ? (
                      <AIButton
                        label={`查看教材原頁：${row.title}`}
                        variant="ghost"
                        onPress={() => openSource(row.href)}
                      />
                    ) : null}
                  </View>
                ))}
            </AICard>
          ) : null}
        </>
      ) : null}
    </AIScreen>
    </TronClassSchoolAccount.Provider>
  );
}
