import React, { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, AppState, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { NuniError } from '@campus/shared/src/nuni';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { decodeTronClassCourseIndex, type TronClassCourseIndex } from '@campus/shared/src/tronClassCourseIndex';
import { createTronClassBindingConsent } from '@campus/shared/src/tronClassBindingConsent';
import type { TronClassConnection } from '../../services/tronClassIntegrationTypes';
import { parseNativeTronClassConnection, nativeTronClassError } from '../../services/tronClassIntegration';
import { readTronClassCoursework, subscribeTronClassCoursework } from '../../services/tronClassCourseworkStore';
import { isTronClassDataFetchEnabled } from '../../services/tronClassDataEnabled';
import { createNativeTronClassTimetableEntry } from '../../services/tronClassTimetableEntry';
import { useNuniSession } from '../../state/nuniSession';
import { AIButton, AICard, AIChip, aiTokens } from '../../ui/aiFirst';
import { ActionPressable } from '../../ui/interactive/ActionPressable';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import { safeNavigate } from '../../utils/safeNavigate';

type ReadState = {
  status: 'loading' | 'ready' | 'error' | 'expired' | 'hidden' | 'confirm-account' | 'disconnected';
  index: TronClassCourseIndex | null;
  expiresAt: number;
  error: string;
  pendingConnection?: TronClassConnection;
};

/** School-owned rows stay separate from personal imports, editing and gap planning. */
export function TronClassTimetableCourses({ schoolId }: { schoolId: string }) {
  const auth = useNuniSession(true);
  const latest = useRef({ auth, schoolId });
  latest.current = { auth, schoolId };
  const session = auth?.session;
  const owner = session ? 'platform:' + session.platformAccountId : null;
  const binding = useSyncExternalStore(
    subscribeTronClassCoursework,
    () => readTronClassCoursework(owner).connection,
    () => null,
  );
  if (!isProvidenceSchoolId(schoolId) || !isTronClassDataFetchEnabled('student-workspace') ||
    !session || auth?.loading || auth?.pendingLogout || auth?.error ||
    !(session.expiresAt > Date.now()) || !auth.isSessionCurrent(session.platformAccountId, session.context)) return null;
  const { platformAccountId: accountId, context, expiresAt } = session;
  const isCurrent = () => {
    const current = latest.current;
    return current.schoolId === schoolId && isProvidenceSchoolId(current.schoolId) && isTronClassDataFetchEnabled('student-workspace') &&
      !!current.auth && !current.auth.loading && !current.auth.pendingLogout && !current.auth.error &&
      current.auth.session?.platformAccountId === accountId && current.auth.session.context === context &&
      current.auth.session.expiresAt > Date.now() &&
      current.auth.isSessionCurrent(accountId, context);
  };
  return <VerifiedSchoolTimetable key={JSON.stringify([schoolId, accountId, context, expiresAt])}
    connectionKey={JSON.stringify([binding?.connected, binding?.revision])}
    accountId={accountId} context={context} sessionExpiry={expiresAt}
    request={(input, signal) => auth.bffRequest('tronclass', context, input, undefined, undefined, signal)}
    isCurrent={isCurrent} />;
}

function VerifiedSchoolTimetable({ accountId, context, sessionExpiry, request, isCurrent, connectionKey }: {
  connectionKey: string;
  accountId: string; context: string; sessionExpiry: number;
  request(input: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  isCurrent(): boolean;
}) {
  useThemeVersion();
  const navigation = useNavigation();
  const access = useRef({ request, isCurrent });
  access.current = { request, isCurrent };
  const [read, setRead] = useState<ReadState>({ status: 'loading', index: null, expiresAt: 0, error: '' });
  const [term, setTerm] = useState<string | null>(null);
  const [limit, setLimit] = useState(12);
  const [bindingConsent] = useState(createTronClassBindingConsent);
  const owner = `platform:${accountId}`;
  const refresh = useRef<(() => void) | null>(null);
  const lastConnection = useRef(connectionKey);
  const visibleRead = useRef<ReadState | null>(null);
  const retryRead = useRef<ReadState | null>(null);
  useLayoutEffect(() => {
    visibleRead.current = read.status === 'ready' && read.expiresAt > Date.now() && access.current.isCurrent() ? read : null;
    retryRead.current = read.status !== 'loading' && read.status !== 'hidden' ? read : null;
    return () => { visibleRead.current = null; retryRead.current = null; };
  }, [read]);

  useFocusEffect(useCallback(() => {
    lastConnection.current = connectionKey;
    let active = true;
    let appActive = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let generation = 0;
    const clear = () => {
      ++generation;
      controller?.abort(); controller = null;
      clearTimeout(timer); timer = undefined;
      visibleRead.current = null;
      retryRead.current = null;
    };
    async function verify() {
      if (!active || !appActive || controller || !access.current.isCurrent()) return;
      clear();
      const run = generation;
      const abort = new AbortController();
      controller = abort;
      const live = () => active && appActive && run === generation && !abort.signal.aborted && access.current.isCurrent();
      setRead({ status: 'loading', index: null, expiresAt: 0, error: '' });
      try {
        const connection = parseNativeTronClassConnection(await access.current.request({ action: 'status' }, abort.signal));
        if (!live()) return;
        if (!connection.connected) {
          setRead({ status: 'disconnected', index: null, expiresAt: 0, error: '' });
          return;
        }
        const expiresAt = connection.expiresAt === null ? sessionExpiry : Math.min(Date.parse(connection.expiresAt), sessionExpiry);
        if (!(expiresAt > Date.now())) throw new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED');
        const revision = connection.revision!;
        const expire = () => {
          if (!live()) return;
          if (expiresAt > Date.now()) { timer = setTimeout(expire, Math.min(expiresAt - Date.now(), 2_147_483_647)); return; }
          clear();
          setRead({ status: 'expired', index: null, expiresAt: 0, error: '校方連接已到期。' });
        };
        timer = setTimeout(expire, Math.min(expiresAt - Date.now(), 2_147_483_647));
        if (!bindingConsent.permits(owner, revision, connection.account)) {
          setRead({ status: 'confirm-account', index: null, expiresAt, error: '', pendingConnection: connection });
          return;
        }
        bindingConsent.accept(owner, revision, connection.account);
        const index = decodeTronClassCourseIndex(await access.current.request({ action: 'courses', revision, includeSchedule: true, courseContextVersion: 1 }, abort.signal));
        if (!live()) return;
        if (expiresAt <= Date.now()) { expire(); return; }
        if (!index) throw new NuniError(502, 'INVALID_RESPONSE');
        if (index.revision !== revision) throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
        setRead({ status: 'ready', index, expiresAt, error: '' });
      } catch (failure) {
        if (!live()) return;
        if (failure instanceof NuniError && failure.code === 'TRONCLASS_BINDING_CHANGED') bindingConsent.changed(owner, null);
        clearTimeout(timer); timer = undefined;
        visibleRead.current = null;
        setRead({ status: 'error', index: null, expiresAt: 0, error: nativeTronClassError(failure) });
      } finally {
        if (run === generation && controller === abort) controller = null;
      }
    }
    refresh.current = () => void verify();
    const subscription = AppState.addEventListener('change', state => {
      if (!active) return;
      appActive = state === 'active';
      clear();
      if (appActive) void verify();
      else setRead({ status: 'hidden', index: null, expiresAt: 0, error: '' });
    });
    if (appActive) void verify();
    else setRead({ status: 'hidden', index: null, expiresAt: 0, error: '' });
    return () => {
      active = false; clear(); refresh.current = null; subscription.remove();
      setRead({ status: 'hidden', index: null, expiresAt: 0, error: '' });
    };
  }, [accountId, context, sessionExpiry, bindingConsent, owner, connectionKey]));

  if (!isCurrent() || lastConnection.current !== connectionKey) return null;
  const index = read.status === 'ready' && read.expiresAt > Date.now() ? read.index : null;
  const semesters = Array.from(new Set(index?.courses.map(course => course.semester || '學期未提供') ?? []));
  const selectedTerm = term && semesters.includes(term) ? term : null;
  const courses = index?.courses.filter(course => !selectedTerm || (course.semester || '學期未提供') === selectedTerm) ?? [];
  const canOpen = (snapshot: ReadState) => visibleRead.current === snapshot && snapshot.expiresAt > Date.now() && isCurrent();
  const body = { color: aiTokens.text, fontSize: 16, lineHeight: 26 };
  const value = { color: aiTokens.text, fontSize: 15, lineHeight: 24, fontWeight: '500' as const, flex: 1 };
  return <View testID="school-timetable" style={{ gap: 16 }}>
    <AICard title="校方課表" style={{ marginBottom: 0 }}>
      {read.status === 'loading' ? <ActivityIndicator accessibilityLabel="正在讀取校方課表" /> : null}
      {read.status === 'hidden' ? <Text style={body}>回到此頁後重新核對校方課表。</Text> : null}
      {read.status === 'disconnected' ? <Text style={body}>尚未連接校方帳號。</Text> : null}
      {read.error ? <Text accessibilityRole="alert" style={body}>{read.error}</Text> : null}
      {read.status === 'confirm-account' && read.pendingConnection && read.expiresAt > Date.now() ? <View style={{ gap: 12 }}>
        <Text style={body}>校方連接已變更，請確認目前帳號。</Text>
        <Text style={body}>目前連線帳號：末三碼 {read.pendingConnection.account?.slice(-3)}</Text>
        <AIButton label="我已確認，讀取課表" onPress={() => {
          if (retryRead.current !== read || !read.pendingConnection || read.expiresAt <= Date.now() || !isCurrent()) return;
          bindingConsent.accept(owner, read.pendingConnection.revision, read.pendingConnection.account);
          retryRead.current = null;
          refresh.current?.();
        }} />
      </View> : null}
      {['disconnected', 'error', 'expired', 'confirm-account'].includes(read.status) ? <AIButton
        label={read.status === 'disconnected' ? '連接校方帳號' : '重新核對或切換帳號'} variant="ghost"
        onPress={() => { if (retryRead.current === read && isCurrent()) safeNavigate(navigation, 'TronClassWorkspace'); }} /> : null}
      {index && semesters.length > 1 ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <AIChip label="全部學期" active={!selectedTerm} onPress={() => { if (canOpen(read)) { setTerm(null); setLimit(12); } }} />
        {semesters.map(semester => <AIChip key={semester} label={semester} active={selectedTerm === semester}
          onPress={() => { if (canOpen(read)) { setTerm(semester); setLimit(12); } }} />)}
      </View> : null}
      {index && !courses.length ? <Text style={body}>{index.partial ? '校方課表尚未完整讀取。' : '目前沒有校方課程。'}</Text> : null}
      {index && !read.error ? <Text style={body}>來源：校方課表</Text> : null}
    </AICard>
    {courses.slice(0, limit).map(course => <AICard key={course.id} title={course.name} style={{ marginBottom: 0 }}>
      <View style={{ gap: 12 }}>
        {course.semester ? <View style={{ flexDirection: 'row', gap: 12 }}><Text style={body}>學期</Text><Text style={value}>{course.semester}</Text></View> : null}
        {course.teachers.length ? <View style={{ flexDirection: 'row', gap: 12 }}><Text style={body}>授課教師</Text><Text style={value}>{course.teachers.join('、')}</Text></View> : null}
        <View style={{ flexDirection: 'row', gap: 12 }}><Text style={body}>上課時間</Text><Text style={value}>{course.scheduleText?.trim() || course.schedule?.trim() || '校方未提供上課時間'}</Text></View>
        <ActionPressable accessibilityRole="button" accessibilityLabel={`開啟校方課程：${course.name}`}
          style={{ minHeight: 48, padding: 12, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 12 }}
          onPress={() => {
            if (!canOpen(read) || !read.index?.courses.includes(course)) return;
            const timetableEntry = createNativeTronClassTimetableEntry({ accountId, context, revision: read.index.revision, courseId: course.id, expiresAt: read.expiresAt });
            if (timetableEntry) safeNavigate(navigation, 'TronClassWorkspace', { timetableEntry });
          }}>
          <Ionicons name="grid-outline" size={22} color={aiTokens.ai} accessible={false} />
          <Text style={value}>開啟校方課程</Text>
          <Ionicons name="arrow-forward" size={20} color={aiTokens.ai} accessible={false} />
        </ActionPressable>
      </View>
    </AICard>)}
    {courses.length > limit ? <AIButton label="顯示更多校方課程" variant="ghost" onPress={() => { if (canOpen(read)) setLimit(count => count + 12); }} /> : null}
    <AICard title="資料狀態" style={{ marginBottom: 0 }}>
      <View style={{ gap: 12 }}>
        {index ? <Text style={{ ...body, fontSize: 13, lineHeight: 22 }}>更新時間：{new Date(index.fetchedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })}</Text> : null}
        {index?.partial ? <Warning>部分校方課表尚未取得</Warning> : null}
        {index?.courses.some(course => !course.scheduleText?.trim() && !course.schedule?.trim()) ? <Warning>部分排課時間尚未確認</Warning> : null}
        <AIButton label="重新讀取課表" variant="ghost" disabled={read.status === 'loading' || read.status === 'hidden'}
          onPress={() => {
            if (retryRead.current !== read || !isCurrent()) return;
            retryRead.current = null;
            refresh.current?.();
          }} />
      </View>
    </AICard>
  </View>;
}

function Warning({ children }: { children: string }) {
  return <View style={{ alignSelf: 'flex-start', borderRadius: 999, backgroundColor: aiTokens.warningSoft, paddingHorizontal: 12, paddingVertical: 4 }}>
    <Text style={{ color: aiTokens.warning, fontSize: 13, lineHeight: 22 }}>{children}</Text>
  </View>;
}
