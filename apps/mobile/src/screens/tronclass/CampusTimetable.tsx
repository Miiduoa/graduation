import React, { useCallback, useRef, useState } from 'react';
import { AppState, Text } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { NuniError } from '@campus/shared/src/nuni';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { decodeTronClassCourseIndex, type TronClassCourseIndex } from '@campus/shared/src/tronClassCourseIndex';
import { parseNativeTronClassConnection, parseNativeTronClassSnapshot, tronClassConnectionLost } from '../../services/tronClassIntegration';
import type { TronClassSnapshot } from '../../services/tronClassIntegrationTypes';
import { isTronClassDataFetchEnabled } from '../../services/tronClassDataEnabled';
import { useNuniSession } from '../../state/nuniSession';
import { AIButton, AICard, aiTokens } from '../../ui/aiFirst';

type CampusView = 'timetable' | 'coursework';

export function CampusTimetable({ schoolId, view = 'timetable' }: { schoolId?: string | null; view?: CampusView }) {
  const auth = useNuniSession(true);
  const session = auth?.session;
  if ((schoolId && !isProvidenceSchoolId(schoolId)) || !isTronClassDataFetchEnabled('student-workspace') ||
    !session?.courseworkRevision || auth?.loading || auth?.pendingLogout || auth?.error) return null;
  return <VerifiedCoursework key={JSON.stringify([session.platformAccountId, session.context, session.courseworkRevision, view])}
    context={session.context} account={session.platformAccountId} revision={session.courseworkRevision} sessionExpiry={session.expiresAt} view={view} />;
}

function VerifiedCoursework({ context, account, revision, sessionExpiry, view }: {
  context: string; account: string; revision: string; sessionExpiry: number; view: CampusView;
}) {
  const { bffRequest, isSessionCurrent } = useNuniSession();
  const [index, setIndex] = useState<TronClassCourseIndex | null>(null);
  const [snapshot, setSnapshot] = useState<TronClassSnapshot | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'expired' | 'error'>('loading');
  const retry = useRef<(() => void) | null>(null);
  useFocusEffect(useCallback(() => {
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clear = () => { controller?.abort(); clearTimeout(timer); setIndex(null); setSnapshot(null); };
    async function verify() {
      clear();
      if (!isSessionCurrent(account, context)) return;
      const current = new AbortController();
      controller = current;
      const active = () => !current.signal.aborted && isSessionCurrent(account, context);
      setStatus('loading');
      try {
        const read = (action: Record<string, unknown>) =>
          bffRequest('tronclass', context, action, undefined, undefined, current.signal);
        const connection = parseNativeTronClassConnection(await read({ action: 'status' }));
        if (!active()) return;
        const expires = Math.min(Date.parse(connection.expiresAt ?? ''), sessionExpiry);
        if (!connection.connected || connection.revision !== revision || !(expires > Date.now())) throw new Error();
        timer = setTimeout(() => { clear(); setStatus('expired'); }, Math.min(expires - Date.now(), 2_147_483_647));
        const checkRevision = (data: { revision: string } | null) => {
          if (data?.revision !== revision || expires <= Date.now()) throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
        };
        const readIndex = async () => {
          const data = decodeTronClassCourseIndex(await read({ action: 'courses', revision, courseContextVersion: 1 }));
          if (!active()) return;
          checkRevision(data);
          setIndex(data);
        };
        const readOverview = async () => {
          const data = parseNativeTronClassSnapshot(await read({ action: 'sync', revision, overviewContents: true, courseContextVersion: 1 }));
          if (!active()) return;
          checkRevision(data);
          setSnapshot(data);
        };
        // The schedule can render while the school is still gathering coursework across courses.
        const indexRead = readIndex().catch(failure => {
          if (view === 'timetable' || tronClassConnectionLost(failure) ||
            (failure instanceof NuniError && [401, 403, 409].includes(failure.status))) throw failure;
        });
        await Promise.all([indexRead, view === 'coursework' && readOverview()]);
        if (active()) setStatus('ready');
      } catch (failure) {
        if (!active()) return;
        if (tronClassConnectionLost(failure) || (failure instanceof NuniError && [401, 403, 409].includes(failure.status))) clear();
        setStatus('error');
      }
    }
    retry.current = () => void verify();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void verify(); else clear();
    });
    if (AppState.currentState !== 'background' && AppState.currentState !== 'inactive') void verify();
    return () => { retry.current = null; subscription.remove(); clear(); };
  }, [account, context, revision, sessionExpiry, view, bffRequest, isSessionCurrent]));

  const label = view === 'coursework' ? '課務' : '課表';
  const courses = index?.courses ?? snapshot?.courses;
  const partial = !!(index?.partial || snapshot?.partial);
  return <>
    <AICard title="TronClass 課表">
      {status === 'loading' && <Text style={{ color: aiTokens.text }}>正在讀取校方{label}…</Text>}
      {status === 'expired' && <Text style={{ color: aiTokens.text }}>校方連接已到期。</Text>}
      {status === 'error' && <>
        <Text accessibilityRole="alert" style={{ color: aiTokens.text }}>目前無法確認校方{label}。</Text>
        <AIButton label={`重新讀取${label}`} onPress={() => retry.current?.()} />
      </>}
      {partial && <Text style={{ color: aiTokens.text }}>部分校方{label}尚未取得。</Text>}
      {courses && !partial && !courses.length &&
        <Text style={{ color: aiTokens.text }}>目前沒有校方課程。</Text>}
      {courses?.map(course => <Text key={course.id} style={{ color: aiTokens.text }}>
        {course.name} · {course.schedule || '校方未提供上課時間'}
      </Text>)}
    </AICard>
    {snapshot && <>
      <CourseworkSection title="作業" rows={snapshot.homework} partial={snapshot.partial} />
      <CourseworkSection title="公告" rows={snapshot.announcements} partial={snapshot.partial} />
      <CourseworkSection title="教材" rows={snapshot.materials} partial={snapshot.partial} />
      <CourseworkSection title="其他活動" rows={snapshot.otherActivities} partial={snapshot.partial} />
    </>}
  </>;
}

type CourseworkRow = { id: string | number; courseId: number | null; title: string; courseName?: string };

function CourseworkSection({ title, rows, partial }: { title: string; rows?: CourseworkRow[]; partial: boolean }) {
  const [limit, setLimit] = useState(12);
  return <AICard title={title}>
    {rows?.slice(0, limit).map(row => <Text key={JSON.stringify([row.courseId, row.id])} style={{ color: aiTokens.text }}>
      {row.title}{row.courseName ? ` · ${row.courseName}` : ''}
    </Text>)}
    {!rows?.length && <Text style={{ color: aiTokens.text }}>
      {partial || !rows ? `這次未取得${title}。` : `目前沒有${title}。`}
    </Text>}
    {rows && rows.length > limit &&
      <AIButton label={`顯示更多${title}`} variant="ghost" onPress={() => setLimit(count => count + 12)} />}
  </AICard>;
}
