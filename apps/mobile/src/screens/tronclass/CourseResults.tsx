import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { NuniError } from '@campus/shared/src/nuni';
import {
  compareTronClassExams, tronClassExamResultLabel, tronClassExamWindowLabel, type TronClassCourseExams,
} from '@campus/shared/src/tronClassCourseExams';
import type { TronClassCourseGrade, TronClassCourseGradesResult } from '@campus/shared/src/tronClassCourseGrades';
import { nativeTronClassError, type NativeTronClassClient } from '../../services/tronClassIntegration';
import { AIButton, AICard, aiTokens } from '../../ui/aiFirst';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import { tcBuildScoreUrl } from '@campus/shared/src/tronClassCourseLinks';
import { isTronClassDataFetchEnabled } from '../../services/tronClassDataEnabled';
import { TronClassSchoolForm } from './TronClassSchoolForm';
import { tronClassNativeTime } from './TronClassAssignmentPanel';

type Props = {
  client: NativeTronClassClient;
  courseId: number;
  revision: string;
  expiresAt: string | null;
  tab: 'exams' | 'grades';
  student: boolean;
  coursePeriod?: 'ended';
  account?: string | null;
  onAccessError(error: unknown): void;
};

function gradeText(grade: TronClassCourseGrade) {
  if (grade.state === 'published') return `${grade.score} 分`;
  return grade.state === 'unpublished' ? '尚未公布' : '目前無法取得';
}

// The parent keys this view by course, binding, role and tab. Private results are
// discarded on blur, expiry and app background, including an in-flight response.
export function CourseResults({ client, revision, courseId, expiresAt, tab, student, coursePeriod, account, onAccessError }: Props) {
  useThemeVersion();
  const [result, setResult] = useState<TronClassCourseExams | TronClassCourseGradesResult | null>(null);
  const [error, setError] = useState('');
  const retry = useRef<(() => void) | null>(null);
  const activeResult = useRef<typeof result>(null);
  const activeVisit = useRef<object | null>(null);
  const [visit, setVisit] = useState<object | null>(null);
  const accessError = useRef(onAccessError);
  accessError.current = onAccessError;

  useFocusEffect(useCallback(() => {
    let pending: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clear = () => {
      pending?.abort();
      clearTimeout(timer);
      activeResult.current = null;
      activeVisit.current = null;
      setVisit(null);
      setResult(null);
      setError('');
    };
    const expire = () => {
      clear();
      accessError.current(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
    };
    async function read() {
      clear();
      const ttl = Date.parse(expiresAt ?? '') - Date.now();
      if (!(ttl > 0)) { expire(); return; }
      if (!client.isCurrent() || (tab === 'grades' && !student)) return;
      const controller = new AbortController();
      pending = controller;
      const schedule = () => {
        if (controller.signal.aborted) return;
        const remaining = Date.parse(expiresAt!) - Date.now();
        if (!(remaining > 0)) { expire(); return; }
        timer = setTimeout(schedule, Math.min(remaining, 2_147_483_647));
      };
      schedule();
      try {
        const value = tab === 'grades'
          ? await client.courseGrades({ courseId, revision, coursePeriod }, controller.signal)
          : await client.exams(revision, courseId, controller.signal, coursePeriod);
        if (controller.signal.aborted || !client.isCurrent()) return;
        if (Date.parse(expiresAt!) <= Date.now()) { expire(); return; }
        activeResult.current = value;
        setResult(value);
      } catch (reason) {
        if (controller.signal.aborted || !client.isCurrent()) return;
        setError(nativeTronClassError(reason));
        accessError.current(reason);
      }
    }
    retry.current = () => void read();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void read(); else clear();
    });
    if (AppState.currentState !== 'background' && AppState.currentState !== 'inactive') void read();
    return () => { retry.current = null; subscription.remove(); clear(); };
  }, [client, revision, courseId, expiresAt, tab, student, coursePeriod]));

  const current = () => result && activeResult.current === result && client.isCurrent() &&
    Date.parse(expiresAt ?? '') > Date.now();
  const canOpenGrades = () => Boolean(account && student && !coursePeriod && tab === 'grades' &&
    current() && isTronClassDataFetchEnabled('student-workspace'));
  const copy = { color: aiTokens.text, marginBottom: 8 };
  return <AICard title={tab === 'grades' ? '本人成績' : '校方測驗'}>
    {error ? <>
      <Text accessibilityRole="alert" style={copy}>{error}</Text>
      <AIButton label="重新整理" onPress={() => retry.current?.()} />
    </> : !result ? <ActivityIndicator accessibilityLabel="正在讀取校方資料" /> :
      'exams' in result ? <>
        {student && result.partial && <Text style={copy}>部分測驗成績尚未取得。</Text>}
        {!result.exams.length && <Text style={copy}>這門課目前沒有測驗。</Text>}
        {[...result.exams].sort(compareTronClassExams).map(exam => <View key={exam.id}>
          <Text style={copy}>{exam.title}</Text>
          <Text style={copy}>{tronClassExamWindowLabel(exam)}</Text>
          {exam.opensAt && <Text style={copy}>開始 {tronClassNativeTime(exam.opensAt)}</Text>}
          {exam.closesAt && <Text style={copy}>截止 {tronClassNativeTime(exam.closesAt)}</Text>}
          {student && <Text style={copy}>{tronClassExamResultLabel(exam)}</Text>}
        </View>)}
      </> : <>
        <Text style={copy}>課程總成績 {gradeText(result.totalScore)}</Text>
        <Text style={copy}>原始成績 {gradeText(result.rawScore)}</Text>
        <AIButton label="重新讀取本人成績" variant="ghost" onPress={() => {
          if (current() && !activeVisit.current) retry.current?.();
        }} />
        {canOpenGrades() && <AIButton label="查看校方課程成績" variant="ghost" onPress={() => {
          if (!canOpenGrades() || activeVisit.current) return;
          const next = {};
          activeVisit.current = next;
          setVisit(next);
        }} />}
        {visit && canOpenGrades() && <TronClassSchoolForm kind="course" title="校方課程成績"
          url={tcBuildScoreUrl(courseId)}
          isCurrent={() => activeVisit.current === visit && canOpenGrades()}
          onClose={() => {
            if (activeVisit.current !== visit) return;
            activeVisit.current = null;
            setVisit(null);
            if (canOpenGrades()) retry.current?.();
          }} />}
      </>}
  </AICard>;
}
