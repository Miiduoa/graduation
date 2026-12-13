import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { lectureWatchSchoolId } from '@campus/shared/src/lectureWatchWindow';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { changeAssignmentWatch, observeAssignmentWatch } from '../features/assignmentWatch';
import { AICard } from '../ui/aiFirst';
import { ActionButton, StatePanel, SummaryCard } from '../ui/kit';

export function AssignmentWatchEditor({ schoolId }: { schoolId: string }) {
  const { user, loading } = useAuth();
  const { selectionReady, selection } = useSchool();
  const school = lectureWatchSchoolId(schoolId);
  return (
    <AICard title="明天未繳作業提醒">
      {user &&
      !loading &&
      selectionReady &&
      school &&
      lectureWatchSchoolId(selection?.schoolId) === school ? (
        <AssignmentForm key={JSON.stringify([user.uid, school])} uid={user.uid} schoolId={school} />
      ) : (
        <StatePanel kind="unavailable" variant="plain" title="請先登入學校帳號並選擇校園" />
      )}
    </AICard>
  );
}
function AssignmentForm({ uid, schoolId }: { uid: string; schoolId: string }) {
  const [state, setState] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [stopped, setStopped] = useState(false);
  const live = useRef(false);
  const lock = useRef(false);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    let current = true;
    const scope = { uid, schoolId, isCurrent: () => current && live.current };
    let off = () => {};
    const receive = (value: boolean | null) => {
      if (!scope.isCurrent()) return;
      setState(value);
      setError(value === null ? '暫時無法核對作業提醒，請連線後重新讀取。' : '');
    };
    try {
      off = observeAssignmentWatch(scope, receive);
    } catch {
      receive(null);
    }
    return () => {
      current = false;
      off();
    };
  }, [uid, schoolId, retry]);
  const save = async () => {
    if (!live.current || lock.current || state === null) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await changeAssignmentWatch({ uid, schoolId, isCurrent: () => live.current }, state, !state);
      if (live.current) {
        setStopped(state);
        setState(!state);
      }
    } catch {
      if (live.current) {
        setState(null);
        setError('尚未確認作業提醒變更，請連線後重新讀取。');
      }
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  };
  const rows = [{ label: '提醒範圍', value: '明天截止且未繳交的課程作業' }];
  if (error)
    return (
      <StatePanel
        kind="error"
        variant="plain"
        title="作業提醒尚未更新"
        message={error}
        rows={rows}
        primaryAction={{ label: '重新讀取', onPress: () => setRetry((value) => value + 1) }}
        testID="assignment-watch-error"
      />
    );
  if (state === null) return <StatePanel kind="loading" variant="plain" title="正在核對作業提醒" />;
  if (state)
    return (
      <StatePanel
        kind="done"
        variant="plain"
        title="未繳作業提醒已啟用"
        rows={[...rows, { label: '留意明天未繳作業', value: '開啟' }]}
        primaryAction={{
          label: busy ? '正在確認變更…' : '停止提醒',
          onPress: () => void save(),
          accessibilityHint: '若希望關閉 App 後也收到推播，請在通知設定開啟通知總開關與作業通知',
        }}
        testID="assignment-watch-enabled"
      />
    );
  return (
    <View
      style={{ gap: 12 }}
      testID={stopped ? 'assignment-watch-stopped' : 'assignment-watch-off'}
    >
      <SummaryCard
        title={stopped ? '未繳作業提醒已停止' : undefined}
        rows={[...rows, { label: '留意明天未繳作業', value: '關閉' }]}
      />
      <ActionButton
        label={busy ? '正在確認變更…' : stopped ? '重新啟用' : '確認啟用'}
        disabled={busy}
        accessibilityHint="依台灣時間檢查明天截止的課程作業，本人尚未繳交時在通知匣提醒"
        onPress={() => void save()}
      />
    </View>
  );
}
