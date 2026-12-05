import type { TronClassCourseExams as SchoolExams, TronClassExamScore } from '@campus/shared/src/tronClassCourseExams';
import { NuniError } from '@campus/shared/src/nuni';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import { tcBuildExamViewUrl } from '@campus/shared/src/tronClassCourseLinks';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { nativeTronClassError, type NativeTronClassClient } from '../../services/tronClassIntegration';
import { TronClassSchoolForm } from './TronClassSchoolForm';
import { AIButton, AICard, aiTokens } from '../../ui/aiFirst';

type Props = {
  client: NativeTronClassClient;
  courseId: number;
  revision: string;
  isBindingCurrent(): boolean;
  onAccessError: (failure: unknown) => void;
};

const body = { color: aiTokens.text, lineHeight: 23, marginBottom: 8 };

function ExamRow({ client, courseId, revision, exam, isBindingCurrent, onAccessError }: Props & { exam: SchoolExams['exams'][number] }) {
  const [result, setResult] = useState<TronClassExamScore | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), [client, courseId, revision, exam.id]);

  function canUseExam() {
    if (!client.isCurrent()) return false;
    if (isBindingCurrent()) return true;
    onAccessError(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
    return false;
  }

  async function readScore() {
    if (active.current || !canUseExam()) return;
    const controller = new AbortController();
    active.current = controller;
    const current = () => !controller.signal.aborted && client.isCurrent();
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const record = await client.examScore({ courseId, examId: exam.id, revision }, controller.signal);
      if (current() && canUseExam()) setResult(record);
    } catch (failure) {
      if (!current()) return;
      setError(nativeTronClassError(failure));
      onAccessError(failure);
    } finally {
      if (active.current === controller) active.current = null;
      if (current()) setLoading(false);
    }
  }

  const kind = exam.kind === 'practice' ? '練習' : exam.kind === 'exam' ? '正式測驗' : '';
  const availability = { upcoming: '尚未開始', started: '已開始', closed: '已結束', unknown: '開放狀態待確認' }[exam.availability ?? 'unknown'];
  const review = exam.availability === 'closed' || exam.availability === 'upcoming';
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={{ ...body, fontWeight: '600' }}>{exam.title}</Text>
      <Text style={body}>{[kind, availability].filter(Boolean).join(' · ')}</Text>
      <Text style={body}>開始時間：{exam.startsAt ? formatTaipeiDateTime(exam.startsAt, { seconds: false }) : '未提供'}</Text>
      <Text style={body}>截止時間：{exam.endsAt ? formatTaipeiDateTime(exam.endsAt, { seconds: false }) : '未提供'}</Text>
      <AIButton
        label={`${review ? '查看' : '開啟'}校方${exam.kind === 'practice' ? '練習' : '測驗'}：${exam.title}`}
        disabled={loading}
        onPress={() => { if (canUseExam()) setFormOpen(true); }}
      />
      <AIButton
        label={`${error ? '重試讀取紀錄與成績' : result ? '收起紀錄與成績' : '查看紀錄與成績'}：${exam.title}`}
        disabled={loading} variant="ghost" onPress={() => result ? setResult(null) : void readScore()}
      />
      {loading ? <ActivityIndicator accessibilityLabel="正在讀取紀錄與成績" /> : null}
      {error ? <Text accessibilityRole="alert" style={body}>{error}</Text> : null}
      {result ? (
        <View accessibilityLiveRegion="polite">
          <Text style={body}>{result.submission?.state === 'submitted'
            ? `校方已記錄交卷${result.submission.submittedAt ? ` · ${formatTaipeiDateTime(result.submission.submittedAt, { seconds: false })}` : ''}`
            : '交卷狀態待校方確認。'}</Text>
          <Text style={body}>{result.state === 'published' ? `我的測驗成績：${result.score}`
            : result.state === 'unpublished' ? '校方尚未公布這份測驗的成績。' : '目前無法確認這份測驗的成績。'}</Text>
        </View>
      ) : null}
      {formOpen && (
        <TronClassSchoolForm title={exam.title} kind="exam" url={tcBuildExamViewUrl(courseId, exam.id)}
          isCurrent={isBindingCurrent} onClose={() => {
            setFormOpen(false);
            void readScore();
          }} />
      )}
    </View>
  );
}

export function TronClassCourseExams({ client, courseId, revision, isBindingCurrent, onAccessError }: Props) {
  const [exams, setExams] = useState<SchoolExams['exams'] | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const onError = useRef(onAccessError);
  onError.current = onAccessError;

  useEffect(() => {
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && client.isCurrent();
    setExams(null);
    setError('');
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
        exams.map(exam => (
          <ExamRow key={exam.id} client={client} courseId={courseId} exam={exam} revision={revision}
            isBindingCurrent={isBindingCurrent} onAccessError={onAccessError} />
        ))
      )}
      {exams !== null && (
        <AIButton label="重新整理測驗" variant="ghost" onPress={() => setAttempt(value => value + 1)} />
      )}
    </AICard>
  );
}
