import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Text } from 'react-native';
import { NuniError } from '@campus/shared/src/nuni';
import type { TronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import type { TronClassCourseGrade, TronClassCourseGradesResult } from '@campus/shared/src/tronClassCourseGrades';
import { nativeTronClassError, tronClassConnectionLost, type NativeTronClassClient } from '../../services/tronClassIntegration';
import { AIButton, AICard, aiTokens } from '../../ui/aiFirst';

type Props = {
  client: NativeTronClassClient;
  courseId: number;
  courseRole?: TronClassCourseRole;
  revision: string;
  refreshKey: number;
  isBindingCurrent(): boolean;
  onConnectionChanged(error: unknown): void;
  onOpenSchoolGrades(): void;
};
type Scope = Pick<Props, 'client' | 'courseId' | 'courseRole' | 'revision' | 'refreshKey'>;
type ReadState =
  | { scope: Scope; status: 'loading' }
  | { scope: Scope; status: 'ready'; result: TronClassCourseGradesResult }
  | { scope: Scope; status: 'error'; message: string };

const copy = { color: aiTokens.text, lineHeight: 23, marginBottom: 10 };
function gradeText(value: TronClassCourseGrade): string {
  if (value.state === 'published') return String(value.score);
  return value.state === 'unpublished' ? '校方尚未公開' : '目前無法取得';
}

/** Two separately published course scores for the currently verified student. */
export function TronClassCourseGrades({ client, courseId, courseRole, revision, refreshKey,
  isBindingCurrent, onConnectionChanged, onOpenSchoolGrades }: Props) {
  const scope = useMemo(() => ({ client, courseId, courseRole, revision, refreshKey }),
    [client, courseId, courseRole, revision, refreshKey]);
  const latest = useRef({ scope, isBindingCurrent, onConnectionChanged, onOpenSchoolGrades });
  latest.current = { scope, isBindingCurrent, onConnectionChanged, onOpenSchoolGrades };
  const mounted = useRef(false);
  const pending = useRef<{ scope: Scope; controller: AbortController } | null>(null);
  const [state, setState] = useState<ReadState | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.controller.abort();
      pending.current = null;
    };
  }, []);

  const read = useCallback(async () => {
    const current = () => mounted.current && latest.current.scope === scope && scope.client.isCurrent();
    if (!current() || scope.courseRole !== 'student' || pending.current) return;
    if (!latest.current.isBindingCurrent()) {
      latest.current.onConnectionChanged(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
      return;
    }
    const controller = new AbortController();
    const active = { scope, controller };
    pending.current = active;
    const matches = () => current() && !controller.signal.aborted && pending.current === active;
    setState({ scope, status: 'loading' });
    try {
      const result = await scope.client.courseGrades({ courseId: scope.courseId, revision: scope.revision }, controller.signal);
      if (!matches()) return;
      if (!latest.current.isBindingCurrent()) {
        latest.current.onConnectionChanged(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
        return;
      }
      setState({ scope, status: 'ready', result });
    } catch (error) {
      if (!matches()) return;
      // Preserve authoritative revocation errors, even when the local expiry has elapsed.
      if (tronClassConnectionLost(error) || (error instanceof NuniError && error.code === 'TRONCLASS_COURSE_NOT_FOUND')) {
        setState({ scope, status: 'error', message: nativeTronClassError(error) });
        latest.current.onConnectionChanged(error);
        return;
      }
      if (!latest.current.isBindingCurrent()) {
        latest.current.onConnectionChanged(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
        return;
      }
      setState({ scope, status: 'error', message: nativeTronClassError(error) });
    } finally {
      if (pending.current === active) pending.current = null;
    }
  }, [scope]);

  useEffect(() => {
    if (scope.courseRole === 'student') void read();
    return () => {
      if (pending.current?.scope === scope) {
        pending.current.controller.abort();
        pending.current = null;
      }
    };
  }, [scope, read]);

  // Scope changes hide earlier scores during render, before passive cleanup.
  // This also prevents a teacher -> student transition from restoring old data.
  const connected = client.isCurrent() && isBindingCurrent();
  const visible = state?.scope === scope ? state : null;
  const student = courseRole === 'student';
  const loading = student && connected && (!visible || visible.status === 'loading');
  return (
    <AICard title="課程成績">
      {!connected ? (
        <Text accessibilityRole="alert" style={copy}>課務連線已變更，請返回重新確認。</Text>
      ) : !student ? (
        <Text style={copy}>{courseRole === 'teacher'
          ? '這門課是授課身分，請到校方課程查看成績管理。'
          : '尚未確認這門課的學生身分，請到校方課程查看。'}</Text>
      ) : loading ? (
        <>
          <ActivityIndicator accessibilityLabel="正在讀取本人成績" />
          <Text accessibilityLiveRegion="polite" style={copy}>正在讀取本人成績…</Text>
        </>
      ) : visible?.status === 'error' ? (
        <Text accessibilityRole="alert" style={copy}>{visible.message}</Text>
      ) : visible?.status === 'ready' ? (
        <>
          <Text selectable style={copy}>課程總成績：{gradeText(visible.result.totalScore)}</Text>
          <Text selectable style={copy}>原始成績：{gradeText(visible.result.rawScore)}</Text>
          <Text style={{ ...copy, color: aiTokens.muted }}>讀取時間：{new Date(visible.result.fetchedAt)
            .toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })}</Text>
        </>
      ) : null}
      {student && <AIButton label="重新讀取本人成績" variant="ghost" disabled={loading || !connected}
        onPress={() => void read()} />}
      <AIButton label="查看校方課程成績" variant="ghost" disabled={!connected}
        onPress={() => {
          if (!mounted.current || latest.current.scope !== scope || !client.isCurrent()) return;
          if (!latest.current.isBindingCurrent()) {
            latest.current.onConnectionChanged(new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'));
            return;
          }
          latest.current.onOpenSchoolGrades();
        }} />
    </AICard>
  );
}
