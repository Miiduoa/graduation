import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import { lectureWatchSchoolId } from '@campus/shared/src/lectureWatchWindow';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { changeAssignmentWatch, observeAssignmentWatch } from '../features/assignmentWatch';
import { AICard, AIButton, aiTokens } from '../ui/aiFirst';

export function AssignmentWatchEditor({ schoolId }: { schoolId: string }) {
  const { user, loading } = useAuth();
  const { selectionReady, selection } = useSchool();
  const school = lectureWatchSchoolId(schoolId);
  return (
    <AICard title="未繳作業提醒">
      {user &&
      !loading &&
      selectionReady &&
      school &&
      lectureWatchSchoolId(selection?.schoolId) === school ? (
        <AssignmentForm key={JSON.stringify([user.uid, school])} uid={user.uid} schoolId={school} />
      ) : (
        <Text style={{ color: aiTokens.muted }}>
          請先登入學校帳號並選擇校園，以使用課程作業提醒。
        </Text>
      )}
    </AICard>
  );
}
function AssignmentForm({ uid, schoolId }: { uid: string; schoolId: string }) {
  const [state, setState] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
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
      if (live.current) setState(!state);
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
  return (
    <>
      <Text style={{ color: aiTokens.muted }}>
        依台灣時間檢查明天截止的課程作業。本人尚未繳交時，nuni 會在通知匣提醒。
      </Text>
      <Text accessibilityLiveRegion="polite" style={{ color: aiTokens.text }}>
        {error ||
          (busy
            ? '正在確認變更…'
            : state === null
              ? '正在核對作業提醒…'
              : state
                ? '已啟用未繳作業提醒。'
                : '尚未啟用未繳作業提醒。')}
      </Text>
      {state !== null && (
        <AIButton
          disabled={busy}
          label={state ? '停止未繳作業提醒' : '確認啟用未繳作業提醒'}
          onPress={() => void save()}
        />
      )}
      {!!error && (
        <AIButton label="重新讀取作業提醒" onPress={() => setRetry((value) => value + 1)} />
      )}
      {state && (
        <Text style={{ color: aiTokens.muted }}>
          若希望關閉 App
          後也收到推播，請在「通知設定」開啟「通知總開關」和「作業通知」、儲存後點「啟用推播通知」。點擊推播可在通知匣開啟這份作業。
        </Text>
      )}
    </>
  );
}
