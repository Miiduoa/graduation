import React, { useCallback, useState } from 'react';
import { AppState, Text } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { decodeTronClassCourseIndex, type TronClassCourseIndex } from '@campus/shared/src/tronClassCourseIndex';
import { parseNativeTronClassConnection } from '../../services/tronClassIntegration';
import { useNuniSession } from '../../state/nuniSession';
import { AIButton, AICard, aiTokens } from '../../ui/aiFirst';

export function CampusTimetable() {
  const auth = useNuniSession(true);
  const session = auth?.session;
  if (!session?.courseworkRevision || auth?.loading || auth?.pendingLogout || auth?.error) return null;
  return <VerifiedSchedule key={JSON.stringify([session.context, session.courseworkRevision])}
    context={session.context} account={session.platformAccountId} revision={session.courseworkRevision} />;
}

function VerifiedSchedule({ context, account, revision }: { context: string; account: string; revision: string }) {
  const { bffRequest, isSessionCurrent } = useNuniSession();
  const [index, setIndex] = useState<TronClassCourseIndex | null>(null);
  const [message, setMessage] = useState('正在讀取校方課表…');
  const retry = React.useRef<(() => void) | null>(null);
  useFocusEffect(useCallback(() => {
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clear = () => { controller?.abort(); clearTimeout(timer); setIndex(null); };
    async function verify() {
      clear();
      const current = new AbortController();
      controller = current;
      setMessage('正在讀取校方課表…');
      try {
        const read = (action: Record<string, unknown>) =>
          bffRequest('tronclass', context, action, undefined, undefined, current.signal);
        const connection = parseNativeTronClassConnection(await read({ action: 'status' }));
        const expires = Date.parse(connection.expiresAt ?? '');
        if (!connection.connected || connection.revision !== revision || !(expires > Date.now()))
          throw new Error();
        const courses = decodeTronClassCourseIndex(await read({ action: 'courses', revision }));
        if (current.signal.aborted || !isSessionCurrent(account, context)) return;
        if (!courses || courses.revision !== revision || expires <= Date.now()) throw new Error();
        setIndex(courses);
        setMessage(courses.partial ? '部分校方課程尚未取得。' : courses.courses.length ? '' : '目前沒有校方課程。');
        timer = setTimeout(() => { setIndex(null); setMessage('校方連接已到期。'); },
          Math.min(expires - Date.now(), 2_147_483_647));
      } catch {
        if (!current.signal.aborted) setMessage('目前無法確認校方課表。');
      }
    }
    retry.current = () => void verify();
    const subscription = AppState.addEventListener('change', status => {
      if (status === 'active') void verify(); else clear();
    });
    if (AppState.currentState !== 'background' && AppState.currentState !== 'inactive') void verify();
    return () => { retry.current = null; subscription.remove(); clear(); };
  }, [account, context, revision, bffRequest, isSessionCurrent]));
  return <AICard title="TronClass 課表">
    {!!message && <Text style={{ color: aiTokens.text }}>{message}</Text>}
    {index?.courses.map(course => <Text key={course.id} style={{ color: aiTokens.text }}>
      {course.name} · {course.schedule ?? '校方未提供上課時間'}
    </Text>)}
    {message === '目前無法確認校方課表。' && <AIButton label="重新讀取課表" onPress={() => retry.current?.()} />}
  </AICard>;
}
