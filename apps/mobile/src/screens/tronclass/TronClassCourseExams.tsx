import {
  compareTronClassExams,
  tronClassExamKindLabel,
  tronClassExamResultLabel,
  tronClassExamWindowLabel,
  type TronClassCourseExams as SchoolExams,
  type TronClassExamItem,
} from '@campus/shared/src/tronClassCourseExams';
import type { TronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import { NuniError } from '@campus/shared/src/nuni';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import { tcBuildExamViewUrl } from '@campus/shared/src/tronClassCourseLinks';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { nativeTronClassError, tronClassConnectionLost, type NativeTronClassClient } from '../../services/tronClassIntegration';
import { TronClassSchoolForm } from './TronClassSchoolForm';
import { AIButton, AICard, aiTokens } from '../../ui/aiFirst';

type Props = {
  /** Read on first show; later shows reuse the list until the course or binding changes. */
  visible: boolean;
  client: NativeTronClassClient;
  courseId: number;
  revision: string;
  /** Display only: the server decides whether personal results are returned. */
  courseRole?: TronClassCourseRole;
  isBindingCurrent(): boolean;
  onAccessError: (failure: unknown) => void;
};

const body = { color: aiTokens.text, lineHeight: 23, marginBottom: 8 };
const hint = { ...body, fontSize: 12, color: aiTokens.muted };

function time(value: string) {
  return formatTaipeiDateTime(value, { seconds: false });
}

function period(item: TronClassExamItem): string {
  if (item.opensAt && item.closesAt) return `${time(item.opensAt)} 至 ${time(item.closesAt)}`;
  if (item.closesAt) return `${time(item.closesAt)} 截止`;
  if (item.opensAt) return `${time(item.opensAt)} 開始`;
  return '未提供作答時間';
}

/**
 * Read-only exam list for one course: windows, the student's own attempts and
 * published scores. Answering happens on the school's own page; nuni never
 * starts or submits an attempt.
 */
export function TronClassCourseExams({ visible, client, courseId, revision, courseRole, isBindingCurrent, onAccessError }: Props) {
  const [opened, setOpened] = useState(visible);
  const scope = useMemo(() => ({ client, courseId, revision, courseRole }), [client, courseId, revision, courseRole]);
  const [read, setRead] = useState<{ scope: typeof scope; value: SchoolExams | null; error: string; loading: boolean } | null>(null);
  const connected = client.isCurrent() && isBindingCurrent();
  const activeRead = connected && read?.scope === scope ? read : null;
  const value = activeRead?.value ?? null;
  const error = activeRead?.error ?? '';
  const loading = activeRead?.loading ?? visible;
  // A failed refresh can leave a useful read-only snapshot, but cannot
  // confirm that its school action links are still current.
  const schoolLinksDisabled = loading || Boolean(error);
  const [schoolPage, setVisit] = useState<{ scope: typeof scope; id: number; exam: TronClassExamItem } | null>(null);
  const visit = connected && visible && schoolPage?.scope === scope ? schoolPage : null;
  const liveExamRead = useRef<typeof activeRead>(null);
  const liveRetryRead = useRef<typeof activeRead>(null);
  // Native touch callbacks may be delivered after a refresh or scope change.
  // Authorize only the exact snapshot committed to the visible, usable list.
  useLayoutEffect(() => {
    liveExamRead.current = visible && !visit && !schoolLinksDisabled ? activeRead : null;
    return () => { liveExamRead.current = null; };
  }, [activeRead, visible, schoolLinksDisabled, visit]);
  useLayoutEffect(() => {
    liveRetryRead.current = visible && !loading ? activeRead : null;
    return () => { liveRetryRead.current = null; };
  }, [activeRead, visible, loading]);
  const canShowPersonalResults = !courseRole || courseRole === 'student';
  const [attempt, setAttempt] = useState(0);
  const schoolVisit = useRef(0);
  const onError = useRef(onAccessError);
  onError.current = onAccessError;
  const bindingLive = useRef(isBindingCurrent);
  bindingLive.current = isBindingCurrent;

  useEffect(() => {
    if (visible) {
      setOpened(true);
      return;
    }
    // A hidden tab never keeps a school page open behind the coursework.
    ++schoolVisit.current;
    setVisit(null);
  }, [visible]);

  // Retire the previous request at commit time, before it can notify a new binding.
  useLayoutEffect(() => {
    if (!opened) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && scope.client.isCurrent();
    // An expired binding retires the workspace instead of starting a private read.
    const expired = () => {
      if (bindingLive.current()) return false;
      onError.current(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
      return true;
    };
    // A new read retires any previously opened school page and its close callback.
    ++schoolVisit.current;
    setVisit(null);
    if (!scope.client.isCurrent()) {
      setRead(null);
      return;
    }
    if (expired()) {
      setRead({ scope, value: null, error: '', loading: false });
      return;
    }
    setRead(previous => ({ scope, value: previous?.scope === scope ? previous.value : null, error: '', loading: true }));
    void scope.client.exams(scope.revision, scope.courseId, controller.signal).then(
      (result) => {
        // The reply can arrive after expiry, before the next foreground or clock check.
        if (!current()) return;
        if (result.revision !== scope.revision) {
          setRead({ scope, value: null, error: '', loading: false });
          onError.current(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
          return;
        }
        if (expired()) return;
        if (result.courseId !== scope.courseId || result.exams.some(row => row.courseId !== scope.courseId)) {
          setRead({ scope, value: null, error: nativeTronClassError(new NuniError(502, 'TRONCLASS_EXAM_SCOPE_MISMATCH')), loading: false });
          return;
        }
        setRead({ scope, value: result, error: '', loading: false });
      },
      (failure) => {
        if (!current()) return;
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
        // An ordinary failure after expiry retires the workspace.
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
        setRead(previous => ({ scope, value: previous?.scope === scope ? previous.value : null, error: nativeTronClassError(failure), loading: false }));
        onError.current(failure);
      },
    ).finally(() => {
      if (current()) setRead(previous => previous?.scope === scope ? { ...previous, loading: false } : previous);
    });
    return () => {
      controller.abort();
    };
  }, [scope, attempt, opened, connected]);

  useLayoutEffect(() => () => {
    ++schoolVisit.current;
  }, [scope, connected, visible]);

  function canOpen() {
    if (!client.isCurrent()) return false;
    if (bindingLive.current()) return true;
    onError.current(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
    return false;
  }

  if (!visible) return null;
  if (!connected) return (
    <AICard title="校方測驗">
      <Text accessibilityRole="alert" style={body}>課務連線已變更，請返回重新確認。</Text>
    </AICard>
  );
  const exams = value?.courseId === courseId ? [...value.exams].sort(compareTronClassExams) : null;
  return (
    <AICard title="校方測驗">
      {courseRole && courseRole !== 'student' ? (
        <Text style={body}>玩課雲沒有確認你是這門課的學生，所以只列出測驗時間，不顯示作答紀錄與成績。</Text>
      ) : null}
      {loading ? <ActivityIndicator accessibilityLabel="正在讀取這門課的測驗" /> : null}
      {error ? <Text accessibilityRole="alert" style={{ ...body, color: aiTokens.danger }}>{error}</Text> : null}
      {exams && value ? (
        <>
          <Text style={hint}>測驗更新時間：{time(value.fetchedAt)}</Text>
          {error ? <Text style={body}>目前顯示上次讀取的測驗資料，重新讀取成功後才能開啟校方測驗。</Text> : null}
          {canShowPersonalResults && value.partial ? <Text style={body}>部分成績這次沒有讀到，請重新讀取或到玩課雲查看。</Text> : null}
          {exams.length === 0 && !loading ? <Text style={body}>這門課目前沒有測驗。</Text> : null}
          {exams.map((item) => (
            <View key={item.id} style={{ marginBottom: 14 }}>
              <Text style={{ ...body, fontWeight: '600', marginBottom: 4 }}>{item.title}</Text>
              <Text style={{ ...body, marginBottom: 4 }}>
                {tronClassExamKindLabel(item)} · {tronClassExamWindowLabel(item)} · {period(item)}
              </Text>
              {canShowPersonalResults ? <Text style={{ ...body, marginBottom: 4 }}>{tronClassExamResultLabel(item)}</Text> : null}
              {canShowPersonalResults && item.attempted === true && item.receipts !== undefined ? (item.receipts?.length ? (
                <View accessibilityLabel="校方交卷紀錄">
                  <Text style={{ ...body, fontWeight: '600', marginBottom: 4 }}>校方交卷紀錄</Text>
                  {item.receipts.map(receipt => (
                    <Text key={receipt.id} style={{ ...body, marginBottom: 4 }}>
                      {time(receipt.submittedAt)} · {receipt.method === 'time-limit' ? '時間到自動交卷' : '校方已確認交卷'}（編號 {receipt.id}）
                    </Text>
                  ))}
                </View>
              ) : <Text style={{ ...body, marginBottom: 4 }}>{item.receipts === null ? '交卷回條尚未核對' : '尚無已確認交卷回條'}</Text>) : null}
              <AIButton
                label={`${courseRole === 'student' && item.window === 'open' && item.attempted !== true
                  ? '到玩課雲作答' : '在玩課雲查看'}：${item.title}`}
                variant="ghost"
                disabled={schoolLinksDisabled || Boolean(visit)}
                onPress={() => {
                  // Cached rows may remain visible during a refresh, but their
                  // school links are not usable until the new scope is verified.
                  if (activeRead && liveExamRead.current === activeRead && canOpen()) {
                    // Consume the snapshot's open permission before React commits the modal.
                    liveExamRead.current = null;
                    setVisit({ scope, id: ++schoolVisit.current, exam: item });
                  }
                }}
              />
            </View>
          ))}
        </>
      ) : null}
      <AIButton label="重新讀取測驗" variant="ghost" disabled={loading}
        onPress={() => {
          // A queued or duplicate tap must not refresh a different account or
          // race a school action before the loading state is committed.
          if (!activeRead || liveRetryRead.current !== activeRead || !canOpen()) return;
          liveRetryRead.current = null;
          liveExamRead.current = null;
          ++schoolVisit.current;
          setVisit(null);
          setAttempt((count) => count + 1);
        }} />
      {visit ? (
        <TronClassSchoolForm key={visit.id} title={visit.exam.title}
          kind={courseRole === 'student' ? 'exam' : 'course'}
          url={tcBuildExamViewUrl(courseId, visit.exam.id)}
          // The native form may still receive navigation callbacks before unmount.
          // Require the exact live visit and account, not just a valid binding.
          isCurrent={() => schoolVisit.current === visit.id && scope.client.isCurrent() && bindingLive.current()}
          onClose={() => {
            if (schoolVisit.current !== visit.id) return;
            ++schoolVisit.current;
            setVisit(null);
            // A late close may dismiss the form, but cannot read under a retired binding.
            if (courseRole !== 'student' || !scope.client.isCurrent() || !bindingLive.current()) return;
            // Retire the old actions synchronously, before the refresh commits.
            liveRetryRead.current = null;
            liveExamRead.current = null;
            // A finished attempt is read back from the school list, never assumed.
            setAttempt((count) => count + 1);
          }} />
      ) : null}
    </AICard>
  );
}
