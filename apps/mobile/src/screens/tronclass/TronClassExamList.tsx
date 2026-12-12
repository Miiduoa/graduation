import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { compareTronClassExams, tronClassExamKindLabel, tronClassExamWindowLabel, tronClassExamResultLabel, type TronClassCourseExams } from '@campus/shared/src/tronClassCourseExams';
import { NuniError } from '@campus/shared/src/nuni';
import { AIButton, AICard, aiTokens } from '../../ui/aiFirst';
import { nativeTronClassError, tronClassConnectionLost, type NativeTronClassClient } from '../../services/tronClassIntegration';
import { tronClassNativeTime } from './TronClassAssignmentPanel';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import { tcBuildExamViewUrl } from '@campus/shared/src/tronClassCourseLinks';
import type { TronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import { isTronClassDataFetchEnabled } from '../../services/tronClassDataEnabled';
import { TronClassExamForm } from './TronClassExamForm';

export function TronClassExamList({ client, courseId, revision, expiresAt, account = null, courseRole, onAccessError }: {
  client: NativeTronClassClient; courseId: number; revision: string; expiresAt: string | null;
  account?: string | null; courseRole?: TronClassCourseRole;
  onAccessError: (failure: unknown) => void;
}) {
  useThemeVersion();
  const scope = useMemo(() => ({ client, courseId, revision, expiresAt, account, courseRole }), [client, courseId, revision, expiresAt, account, courseRole]);
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{
    scope: typeof scope;
    value: TronClassCourseExams | null;
    loading: boolean;
    error: string;
  } | null>(null);
  const activeRead = read?.scope === scope ? read : null;
  const value = activeRead?.value ?? null;
  const error = activeRead?.error ?? '';
  const loading = activeRead?.loading ?? true;
  const generation = useRef(0);
  const onError = useRef(onAccessError);
  onError.current = onAccessError;
  const liveRetryRead = useRef<typeof activeRead>(null);
  type Visit = { scope: typeof scope; read: NonNullable<typeof activeRead>; item: TronClassCourseExams['exams'][number]; id: number };
  const visitSequence = useRef(0);
  const [visit, setVisit] = useState<Visit | null>(null);
  const liveVisit = useRef<Visit | null>(null);
  // Native touch callbacks may be delivered after a refresh or scope change.
  // Authorize only the snapshot that is currently idle and visible.
  useLayoutEffect(() => {
    liveRetryRead.current = !loading ? activeRead : null;
    return () => { liveRetryRead.current = null; liveVisit.current = null; };
  }, [activeRead, loading]);

  useLayoutEffect(() => {
    const requestId = ++generation.current;
    const abort = new AbortController();
    const expiry = Date.parse(scope.expiresAt ?? '');
    const ownsRead = () => requestId === generation.current && !abort.signal.aborted;
    const live = () => ownsRead() && scope.client.isCurrent();
    const expired = () => !Number.isFinite(expiry) || expiry <= Date.now();
    const retireExpiredRead = () => {
      // Check ownership before aborting: `live` deliberately rejects aborted
      // requests. Testing it after abort used to leave private rows mounted.
      if (!ownsRead()) return;
      const currentScope = scope.client.isCurrent();
      abort.abort();
      liveRetryRead.current = null;
      setRead({ scope, value: null, loading: false, error: '' });
      if (currentScope) onError.current(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
    };
    setRead(previous => ({
      scope, value: previous?.scope === scope ? previous.value : null, loading: true, error: '',
    }));
    if (!live()) {
      setRead({ scope, value: null, loading: false, error: '' });
      return () => { abort.abort(); };
    }
    if (expired()) {
      retireExpiredRead();
      return () => { abort.abort(); };
    }
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const scheduleExpiry = () => {
      if (!ownsRead()) return;
      if (expired()) { retireExpiredRead(); return; }
      // Long sessions re-arm at the platform timer bound rather than expiring
      // early. A suspended app also rechecks its actual clock when resumed.
      timeout = setTimeout(scheduleExpiry, Math.min(expiry - Date.now(), 2_147_483_647));
    };
    scheduleExpiry();
    void scope.client.exams(scope.revision, scope.courseId, abort.signal).then(
      (result) => {
        if (!live()) return;
        if (result.revision !== scope.revision) {
          setRead({ scope, value: null, error: '', loading: false });
          onError.current(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
          return;
        }
        if (expired()) { retireExpiredRead(); return; }
        if (result.courseId !== scope.courseId || result.exams.some(row => row.courseId !== scope.courseId)) {
          setRead({
            scope, value: null, loading: false,
            error: nativeTronClassError(new NuniError(502, 'TRONCLASS_EXAM_SCOPE_MISMATCH')),
          });
          return;
        }
        setRead({ scope, value: result, error: '', loading: false });
      },
      (failure) => {
        if (!live()) return;
        if (failure instanceof NuniError && failure.code === 'TRONCLASS_BINDING_CHANGED') {
          setRead({ scope, value: null, error: '', loading: false });
          onError.current(failure);
          return;
        }
        // Retire private rows locally before notifying the workspace. The parent
        // may still be refreshing the binding or the course list.
        if (tronClassConnectionLost(failure) ||
          (failure instanceof NuniError && failure.code === 'TRONCLASS_COURSE_NOT_FOUND')) {
          setRead({ scope, value: null, error: nativeTronClassError(failure), loading: false });
          onError.current(failure);
          return;
        }
        if (expired()) { retireExpiredRead(); return; }
        // Unverifiable scope, malformed responses or unclassified access denials
        // cannot establish that cached private rows remain readable. Do not
        // infer an account change or replay credentials.
        if (failure instanceof NuniError &&
          (failure.code === 'TRONCLASS_EXAM_SCOPE_MISMATCH' || failure.code === 'INVALID_RESPONSE' ||
            failure.status === 401 || failure.status === 403)) {
          setRead({ scope, value: null, error: nativeTronClassError(failure), loading: false });
          return;
        }
        // Keep the last list visible with its read time only for other failures.
        setRead(previous => ({
          scope, value: previous?.scope === scope ? previous.value : null,
          error: nativeTronClassError(failure), loading: false,
        }));
        onError.current(failure);
      },
    );
    return () => {
      clearTimeout(timeout);
      abort.abort();
      // This ref is an async request epoch, not a mounted view instance.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      ++generation.current;
    };
  }, [scope, attempt]);

  function canRetry() {
    if (!scope.client.isCurrent()) return false;
    if (Date.parse(scope.expiresAt ?? '') > Date.now()) return true;
    onError.current(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
    return false;
  }

  const visible = scope.client.isCurrent() && Date.parse(scope.expiresAt ?? '') > Date.now()
    && value?.revision === scope.revision && value.courseId === scope.courseId ? value : null;
  const canShowPersonalResults = !courseRole || courseRole === 'student';
  const canOpen = !!scope.account && !!scope.courseRole && scope.courseRole !== 'unknown' && !!visible && !loading && !error &&
    isTronClassDataFetchEnabled('student-workspace');
  const currentVisit = visit?.scope === scope && visit.read === activeRead && canOpen ? visit : null;
  const ownsVisit = (entry: Visit) => liveVisit.current === entry && liveRetryRead.current === entry.read &&
    entry.scope.client.isCurrent() && Date.parse(entry.scope.expiresAt ?? '') > Date.now() &&
    isTronClassDataFetchEnabled('student-workspace');
  const copy = { color: aiTokens.text, lineHeight: 23, marginBottom: 8 };
  return <><AICard title="校方測驗">
    {loading ? <ActivityIndicator accessibilityLabel="正在讀取這門課的測驗" /> : null}
    {error ? <Text accessibilityRole="alert" style={copy}>{error}</Text> : null}
    {visible ? <Text style={copy}>更新時間：{tronClassNativeTime(visible.fetchedAt)}</Text> : null}
    {visible && error ? <Text style={copy}>重新讀取失敗，顯示上次取得的測驗資料。</Text> : null}
    {canShowPersonalResults && visible?.partial ? <Text style={copy}>部分資料尚未讀取，請重新整理。</Text> : null}
    {visible && !visible.exams.length && !loading ? <Text style={copy}>這門課目前沒有測驗。</Text> : null}
    {visible ? [...visible.exams].sort(compareTronClassExams).map(item => <View key={item.id} style={{ marginBottom: 12 }}>
      <Text style={{ ...copy, fontWeight: '600' }}>{item.title}</Text>
      <Text style={copy}>{tronClassExamKindLabel(item)} · {tronClassExamWindowLabel(item)}</Text>
      {item.opensAt ? <Text style={copy}>開始：{tronClassNativeTime(item.opensAt)}</Text> : null}
      {item.closesAt ? <Text style={copy}>截止：{tronClassNativeTime(item.closesAt)}</Text> : null}
      {canShowPersonalResults && <Text style={copy}>{tronClassExamResultLabel(item)}</Text>}
      {canShowPersonalResults && item.attempted === true && item.receipts !== undefined ? (item.receipts?.length ? <View accessibilityLabel="校方交卷紀錄">
        <Text style={{ ...copy, fontWeight: '600' }}>校方交卷紀錄</Text>
        {item.receipts.map(receipt => <Text key={receipt.id} style={copy}>{tronClassNativeTime(receipt.submittedAt)} · {receipt.method === 'time-limit' ? '時間到自動交卷' : '校方已確認交卷'}（編號 {receipt.id}）</Text>)}
      </View> : <Text style={copy}>{item.receipts === null ? '交卷回條尚未核對' : '尚無已確認交卷回條'}</Text>) : null}
      {canOpen ? <AIButton label="開啟校方測驗" accessibilityLabel={`開啟校方測驗：${item.title}`} variant="ghost"
        style={{ minHeight: 48, borderRadius: 14 }} onPress={() => {
          if (!activeRead || liveRetryRead.current !== activeRead || liveVisit.current || !canRetry() ||
              !isTronClassDataFetchEnabled('student-workspace')) return;
          const next = { scope, read: activeRead, item, id: ++visitSequence.current };
          // Consume the visible snapshot synchronously, before a duplicate native tap.
          liveVisit.current = next;
          setVisit(next);
        }} /> : null}
    </View>) : null}
    <AIButton label="重新讀取測驗" variant="ghost" disabled={loading || !scope.client.isCurrent() || !(Date.parse(scope.expiresAt ?? '') > Date.now())}
      onPress={() => {
        // A queued or duplicate tap must not refresh a different account.
        if (!activeRead || liveRetryRead.current !== activeRead || !canRetry()) return;
        liveRetryRead.current = null;
        liveVisit.current = null;
        setVisit(null);
        setAttempt(count => count + 1);
      }} />
  </AICard>
    {currentVisit ? <TronClassExamForm key={currentVisit.id}
      url={tcBuildExamViewUrl(scope.courseId, currentVisit.item.id)} title={currentVisit.item.title}
      courseName={currentVisit.item.courseName} account={scope.account} expiresAt={scope.expiresAt}
      isCurrent={() => ownsVisit(currentVisit)} onClose={() => {
        // Closing is a read-back request, never evidence of a submitted exam.
        if (liveVisit.current !== currentVisit) return;
        const mayRead = ownsVisit(currentVisit);
        liveVisit.current = null;
        liveRetryRead.current = null;
        setVisit(null);
        if (mayRead) setAttempt(count => count + 1);
      }} /> : null}
  </>;
}
