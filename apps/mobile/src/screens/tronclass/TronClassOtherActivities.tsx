import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { decodeTronClassOtherActivities, type TronClassOtherActivityType } from '@campus/shared/src/tronClassOtherActivities';
import type { TronClassSnapshot } from '../../services/tronClassIntegrationTypes';
import { AIButton, AICard, AIRow, aiTokens } from '../../ui/aiFirst';
import { tronClassNativeTime } from './TronClassAssignmentPanel';

const labels: Record<TronClassOtherActivityType, string> = {
  attendance: '點名',
  survey: '問卷',
  forum: '討論區',
  discussion: '討論',
  classroom: '課堂活動',
  live: '直播',
};
const copy = { color: aiTokens.text, lineHeight: 23, marginBottom: 12 };

type Props = {
  courseId: number;
  courseName: string;
  revision: string;
  readKey: number;
  /** The explicit target of the successful sync, not the full course directory. */
  readCourseId: number | null | undefined;
  snapshot: TronClassSnapshot | null;
  loading: boolean;
  readFailed: boolean;
  isCurrent(): boolean;
  onOpen(url: string, title: string): void;
  onRetry(): void;
};

/** Activity discovery is read-only. Participation stays in the authenticated school form. */
export function TronClassOtherActivities(props: Props) {
  const { courseId, courseName, revision, readKey, readCourseId, snapshot, loading, readFailed, isCurrent } = props;
  const scope = useMemo(() => ({ courseId, revision, readKey, readCourseId, snapshot }),
    [courseId, revision, readKey, readCourseId, snapshot]);
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const latest = useRef(props);
  latest.current = props;
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const current = () => mounted.current && latestScope.current === scope && latest.current.isCurrent();
  const schoolHref = `https://tronclass.pu.edu.tw/course/${courseId}/content`;
  const scopedSnapshot = readCourseId === courseId && snapshot?.revision === revision &&
    snapshot.courses.some(course => course.id === courseId)
    ? snapshot : null;
  const activities = scopedSnapshot?.otherActivities === undefined ? undefined
    : decodeTronClassOtherActivities(scopedSnapshot.otherActivities, {
      courseIds: scopedSnapshot.courses.map(course => course.id), courseId,
    }) ?? undefined;
  const sourceErrors = activities === undefined ? scopedSnapshot?.errors.filter(issue =>
    issue.courseId === courseId && (issue.area === 'materials' || issue.area === 'announcements')) ?? [] : [];
  const open = (url: string, title: string, fromList = false) => {
    if (!current() || url !== schoolHref ||
      (fromList && (latest.current.loading || latest.current.readFailed))) return;
    latest.current.onOpen(url, title);
  };

  if (!isCurrent()) return null;
  return <AICard title="活動清單">
    {!loading && !readFailed && activities !== undefined && scopedSnapshot ? (
      <Text style={{ ...copy, color: aiTokens.muted, fontSize: 12 }}>
        活動清單讀取於 {tronClassNativeTime(scopedSnapshot.fetchedAt)}
      </Text>
    ) : null}
    {loading ? <View>
      <ActivityIndicator accessibilityLabel="正在讀取活動清單" />
      <Text style={copy}>正在讀取活動清單…</Text>
    </View> : readFailed ? <Text accessibilityRole="alert" style={copy}>
      活動清單讀取失敗，請重新讀取，或開啟校方課程活動確認。
    </Text> : activities === undefined ? <View>
      {sourceErrors.length ? <>
        <Text accessibilityRole="alert" style={copy}>部分課程來源未完整讀取，活動清單仍無法確認。</Text>
        {sourceErrors.map((issue, index) => <Text key={index} style={copy}>{issue.message}</Text>)}
      </> : null}
      <Text style={copy}>目前尚未取得這門課的其他活動清單，請開啟校方課程活動確認。</Text>
    </View> : activities.length === 0 ? <Text style={copy}>
      這次同步沒有列出其他活動。完整內容請到校方課程查看。
    </Text> : <View accessibilityLabel="其他活動清單" testID="tronclass-other-activities-list">
      <Text style={copy}>參與和完成狀態請在校方頁面確認。</Text>
      {activities.map(row => <AIRow key={`${row.courseId}:${row.id}`} title={row.title}
        subtitle={`${labels[row.type]} · 開啟校方課程活動`}
        onPress={() => open(row.href, `${courseName} · ${row.title}`, true)} />)}
    </View>}
    <AIButton label="重新讀取活動清單" variant="ghost" disabled={loading}
      onPress={() => { if (current() && !latest.current.loading) latest.current.onRetry(); }} />
    <AIButton label="開啟校方課程活動" variant="ghost"
      onPress={() => open(schoolHref, `${courseName} · 課程活動`)} />
  </AICard>;
}
