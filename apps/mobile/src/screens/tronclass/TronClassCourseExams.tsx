import type { TronClassCourseExams as SchoolExams } from '@campus/shared/src/tronClassCourseExams';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import { tcBuildExamViewUrl } from '@campus/shared/src/tronClassCourseLinks';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { nativeTronClassError, type NativeTronClassClient } from '../../services/tronClassIntegration';
import { webBrowserOpenWithPuTronClassGate } from '../../services/tronClassWebUiGate';
import { AIButton, AICard, aiTokens } from '../../ui/aiFirst';

type Props = {
  client: NativeTronClassClient;
  courseId: number;
  revision: string;
  onAccessError: (failure: unknown) => void;
};

const body = { color: aiTokens.text, lineHeight: 23, marginBottom: 8 };

function MyExamScore({ client, courseId, revision, exam, onAccessError }: Props & { exam: SchoolExams['exams'][number] }) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), [client, courseId, revision, exam.id]);

  async function readScore() {
    if (active.current || !client.isCurrent()) return;
    const controller = new AbortController();
    active.current = controller;
    const current = () => !controller.signal.aborted && client.isCurrent();
    setLoading(true);
    setError('');
    setMessage('');
    try {
      const result = await client.examScore({ courseId, examId: exam.id, revision }, controller.signal);
      if (!current()) return;
      setMessage(result.state === 'published' ? `我的測驗成績：${result.score}`
        : result.state === 'unpublished' ? '校方尚未公布這份測驗的成績。' : '目前無法確認這份測驗的成績。');
    } catch (failure) {
      if (!current()) return;
      setError(nativeTronClassError(failure));
      onAccessError(failure);
    } finally {
      active.current = null;
      if (current()) setLoading(false);
    }
  }

  return (
    <View>
      <AIButton
        label={`${error ? '重試讀取成績' : message ? '收起我的成績' : '查看我的成績'}：${exam.title}`}
        disabled={loading} variant="ghost" onPress={() => message ? setMessage('') : void readScore()}
      />
      {loading ? <ActivityIndicator accessibilityLabel="正在讀取我的成績" /> : null}
      {error ? <Text accessibilityRole="alert" style={body}>{error}</Text> : null}
      {message ? <Text accessibilityLiveRegion="polite" style={body}>{message}</Text> : null}
    </View>
  );
}

export function TronClassCourseExams({ client, courseId, revision, onAccessError }: Props) {
  const [exams, setExams] = useState<SchoolExams['exams'] | null>(null);
  const [error, setError] = useState('');
  const [openError, setOpenError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const active = useRef<AbortController | null>(null);
  const onError = useRef(onAccessError);
  onError.current = onAccessError;

  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    const current = () => !controller.signal.aborted && client.isCurrent();
    setExams(null);
    setError('');
    setOpenError('');
    void client.exams({ courseId, revision }, controller.signal).then(
      (value) => {
        if (current()) setExams(value.exams);
      },
      (failure) => {
        if (!current()) return;
        setError(nativeTronClassError(failure));
        onError.current(failure);
      },
    );
    return () => controller.abort();
  }, [client, courseId, revision, attempt]);

  async function openExam(id: number) {
    const request = active.current;
    if (!request || request.signal.aborted || !client.isCurrent()) return;
    setOpenError('');
    const opened = await webBrowserOpenWithPuTronClassGate(tcBuildExamViewUrl(courseId, id));
    if (!opened && !request.signal.aborted && client.isCurrent()) setOpenError('無法開啟校方測驗頁面，請再試一次。');
  }

  return (
    <AICard title="課程測驗">
      {error ? (
        <View>
          <Text accessibilityRole="alert" style={body}>{error}</Text>
          <AIButton label="重試讀取測驗" variant="ghost" onPress={() => setAttempt(value => value + 1)} />
        </View>
      ) : exams === null ? (
        <ActivityIndicator accessibilityLabel="正在讀取校方測驗" />
      ) : exams.length === 0 ? (
        <Text style={body}>這門課目前沒有可查看的測驗。</Text>
      ) : (
        <>
          <Text style={body}>作答在校方頁面進行，可能需要重新登入。關閉頁面可回到這門課。</Text>
          {exams.map(exam => (
            <View key={exam.id} style={{ marginBottom: 12 }}>
              <Text style={{ ...body, fontWeight: '600' }}>{exam.title}</Text>
              <Text style={body}>開始時間：{exam.startsAt ? formatTaipeiDateTime(exam.startsAt, { seconds: false }) : '未提供'}</Text>
              <Text style={body}>截止時間：{exam.endsAt ? formatTaipeiDateTime(exam.endsAt, { seconds: false }) : '未提供'}</Text>
              <MyExamScore client={client} courseId={courseId} exam={exam} revision={revision} onAccessError={onAccessError} />
              <AIButton label={`開啟校方測驗：${exam.title}`} variant="ghost" onPress={() => void openExam(exam.id)} />
            </View>
          ))}
          {openError ? <Text accessibilityRole="alert" style={body}>{openError}</Text> : null}
        </>
      )}
      {exams !== null && (
        <AIButton label="重新整理測驗" variant="ghost" onPress={() => setAttempt(value => value + 1)} />
      )}
    </AICard>
  );
}
