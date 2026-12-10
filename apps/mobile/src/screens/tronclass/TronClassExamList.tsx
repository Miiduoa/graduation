import React, { useLayoutEffect, useRef, useState } from 'react';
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
  const [request, setRequest] = useState(0);
  const [result, setResult] = useState<TronClassCourseExams | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const onError = useRef(onAccessError);
  onError.current = onAccessError;
  useLayoutEffect(() => {
    const abort = new AbortController();
    const expiry = Date.parse(expiresAt ?? '');
    const current = () => !abort.signal.aborted && client.isCurrent() && expiry > Date.now();
    setResult(null); setError(''); setLoading(true);
    if (!current()) { setLoading(false); return; }
    const timeout = setTimeout(() => {
      abort.abort(); setResult(null); setLoading(false);
      if (client.isCurrent()) onError.current(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
    }, Math.min(expiry - Date.now(), 2_147_483_647));
    void client.exams(revision, courseId, abort.signal).then(value => {
      if (!current()) return;
      if (value.revision !== revision || value.courseId !== courseId || value.exams.some(row => row.courseId !== courseId)) {
        setResult(null); setLoading(false); setError('測驗資料與目前課程或連線不一致，請重新讀取。'); return;
      }
      setResult(value); setLoading(false);
    }, failure => {
      if (!current()) return;
      setResult(null); setLoading(false); setError(nativeTronClassError(failure));
      if (tronClassConnectionLost(failure) || (failure instanceof NuniError && ['TRONCLASS_COURSE_NOT_FOUND', 'TRONCLASS_BINDING_CHANGED'].includes(failure.code))) onError.current(failure);
    });
    return () => { clearTimeout(timeout); abort.abort(); };
  }, [client, courseId, revision, expiresAt, request]);
  const visible = client.isCurrent() && Date.parse(expiresAt ?? '') > Date.now() && result?.revision === revision && result.courseId === courseId ? result : null;
  const copy = { color: aiTokens.text, lineHeight: 23, marginBottom: 8 };
  return <AICard title="校方測驗">
    <Text style={copy}>測驗時間、作答紀錄及已公布成績可在這裡查看。站內作答與交卷尚未開放。</Text>
    {loading ? <ActivityIndicator accessibilityLabel="正在讀取這門課的測驗" /> : null}
    {error ? <Text accessibilityRole="alert" style={copy}>{error}</Text> : null}
    {visible?.partial ? <Text style={copy}>部分資料尚未讀取，請重新整理。</Text> : null}
    {visible && !visible.exams.length ? <Text style={copy}>這門課目前沒有測驗。</Text> : null}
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
    <AIButton label="重新讀取測驗" variant="ghost" disabled={loading} onPress={() => setRequest(value => value + 1)} />
  </AICard>;
}
