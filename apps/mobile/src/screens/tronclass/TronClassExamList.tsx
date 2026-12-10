import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { compareTronClassExams, tronClassExamKindLabel, tronClassExamWindowLabel, tronClassExamResultLabel, type TronClassCourseExams } from '@campus/shared/src/tronClassCourseExams';
import { NuniError } from '@campus/shared/src/nuni';
import { AIButton, AICard, aiTokens } from '../../ui/aiFirst';
import { nativeTronClassError, tronClassConnectionLost, type NativeTronClassClient } from '../../services/tronClassIntegration';
import { tronClassNativeTime } from './TronClassAssignmentPanel';

export function TronClassExamList({ client, courseId, revision, expiresAt, onAccessError }: {
  client: NativeTronClassClient; courseId: number; revision: string; expiresAt: string | null;
  onAccessError: (failure: unknown) => void;
}) {
  const scope = useMemo(() => ({ client, courseId, revision, expiresAt }), [client, courseId, revision, expiresAt]);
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
  // Native touch callbacks may be delivered after a refresh or scope change.
  // Authorize only the snapshot that is currently idle and visible.
  useLayoutEffect(() => {
    liveRetryRead.current = !loading ? activeRead : null;
    return () => { liveRetryRead.current = null; };
  }, [activeRead, loading]);

  useLayoutEffect(() => {
    const requestId = ++generation.current;
    const abort = new AbortController();
    const expiry = Date.parse(scope.expiresAt ?? '');
    const live = () => requestId === generation.current && !abort.signal.aborted && scope.client.isCurrent();
    const expired = () => !Number.isFinite(expiry) || expiry <= Date.now();
    setRead(previous => ({
      scope, value: previous?.scope === scope ? previous.value : null, loading: true, error: '',
    }));
    if (!live()) {
      setRead({ scope, value: null, loading: false, error: '' });
      return () => { abort.abort(); };
    }
    if (expired()) {
      setRead({ scope, value: null, loading: false, error: '' });
      onError.current(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
      return () => { abort.abort(); };
    }
    const timeout = setTimeout(() => {
      abort.abort();
      if (!live()) return;
      setRead({ scope, value: null, loading: false, error: '' });
      onError.current(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
    }, Math.min(expiry - Date.now(), 2_147_483_647));
    void scope.client.exams(scope.revision, scope.courseId, abort.signal).then(
      (result) => {
        if (!live()) return;
        if (result.revision !== scope.revision) {
          setRead({ scope, value: null, error: '', loading: false });
          onError.current(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
          return;
        }
        if (expired()) return;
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
        if (expired()) return;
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
  const copy = { color: aiTokens.text, lineHeight: 23, marginBottom: 8 };
  return <AICard title="校方測驗">
    <Text style={copy}>測驗時間、作答紀錄及已公布成績可在這裡查看。站內作答與交卷尚未開放。</Text>
    {loading ? <ActivityIndicator accessibilityLabel="正在讀取這門課的測驗" /> : null}
    {error ? <Text accessibilityRole="alert" style={copy}>{error}</Text> : null}
    {visible && error ? <Text style={copy}>目前顯示上次讀取的測驗資料，重新讀取成功後才能開啟校方測驗。</Text> : null}
    {visible?.partial ? <Text style={copy}>部分資料尚未讀取，請重新整理。</Text> : null}
    {visible && !visible.exams.length && !loading ? <Text style={copy}>這門課目前沒有測驗。</Text> : null}
    {visible ? [...visible.exams].sort(compareTronClassExams).map(item => <View key={item.id} style={{ marginBottom: 12 }}>
      <Text style={{ ...copy, fontWeight: '600' }}>{item.title}</Text>
      <Text style={copy}>{tronClassExamKindLabel(item)} · {tronClassExamWindowLabel(item)}</Text>
      {item.opensAt ? <Text style={copy}>開始：{tronClassNativeTime(item.opensAt)}</Text> : null}
      {item.closesAt ? <Text style={copy}>截止：{tronClassNativeTime(item.closesAt)}</Text> : null}
      <Text style={copy}>{tronClassExamResultLabel(item)}</Text>
      {item.attempted === true && item.receipts !== undefined ? (item.receipts?.length ? <View accessibilityLabel="校方交卷紀錄">
        <Text style={{ ...copy, fontWeight: '600' }}>校方交卷紀錄（{item.receipts.length} 筆）</Text>
        {item.receipts.map(receipt => <Text key={receipt.id} style={copy}>{tronClassNativeTime(receipt.submittedAt)} · {receipt.method === 'time-limit' ? '時間到自動交卷' : '校方已確認交卷'}（編號 {receipt.id}）</Text>)}
      </View> : <Text style={copy}>{item.receipts === null ? '交卷回條尚未核對' : '尚無已確認交卷回條'}</Text>) : null}
    </View>) : null}
    <AIButton label="重新讀取測驗" variant="ghost" disabled={loading}
      onPress={() => {
        // A queued or duplicate tap must not refresh a different account.
        if (!activeRead || liveRetryRead.current !== activeRead || !canRetry()) return;
        liveRetryRead.current = null;
        setAttempt(count => count + 1);
      }} />
  </AICard>;
}
