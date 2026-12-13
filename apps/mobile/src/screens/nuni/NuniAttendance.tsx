import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { NuniError, type NuniWorkspace } from '@campus/shared/src/nuni';
import {
  type createNuniClassroom,
  type NuniClassroomSession,
  type NuniWorkspaceMember,
} from '@campus/shared/src/nuniClassroom';
import { courseRoleLabels } from '@campus/shared/src/nuniCourseTasks';
import {
  CLASSROOM_RECORD_SCOPE,
  CLASSROOM_STATE_TITLES,
  classroomSessionPill,
  classroomStudentState,
} from '@campus/shared/src/classroomCheckInState';
import { useTheme } from '../../state/theme';
import { isTronClassDataFetchEnabled } from '../../services/tronClassDataEnabled';
import { safeNavigate } from '../../utils/safeNavigate';
import { ActionButton, ButtonPair, StatePanel, StatusPill, SummaryCard } from '../../ui/kit';

type Classroom = ReturnType<typeof createNuniClassroom>;
type Roster = Awaited<ReturnType<Classroom['roster']>>;
export function createAttendanceStore() {
  const states = new Map<string, { busy: boolean; pending: string | null }>();
  const listeners = new Set<() => void>();
  const empty = { busy: false, pending: null };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get(key: string) {
      return states.get(key) ?? empty;
    },
    set(key: string, value: typeof empty) {
      states.set(key, value);
      listeners.forEach((listener) => listener());
    },
  };
}

type Props = {
  attendanceStore: ReturnType<typeof createAttendanceStore>;
  classroom: Classroom;
  course: NuniWorkspace;
  mode: 'attendance' | 'members';
  onAccessDenied(): void;
};

const attendanceLabels = { present: '出席', absent: '缺席', late: '遲到' };

function accessDenied(error: unknown): boolean {
  return (
    error instanceof NuniError &&
    ([401, 403, 404].includes(error.status) || error.code === 'SESSION_CHANGED')
  );
}

function Action({
  label,
  disabled,
  onPress,
}: {
  label: string;
  disabled?: boolean;
  onPress(): void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.border,
        padding: 14,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ color: theme.colors.accent, fontSize: 15, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

export function NuniAttendance(props: Props) {
  if (props.mode === 'members' && props.course.memberRole === 'student') return null;
  return (
    <AttendanceScope
      key={`${props.course.id}:${props.course.memberRole}:${props.course.state}:${props.mode}`}
      {...props}
    />
  );
}

function AttendanceScope({ classroom, course, mode, onAccessDenied, attendanceStore }: Props) {
  const theme = useTheme();
  const navigation = React.useContext(NavigationContext);
  const [sessions, setSessions] = useState<NuniClassroomSession[]>([]);
  const [roster, setRoster] = useState<Roster | null>(null);
  const [members, setMembers] = useState<NuniWorkspaceMember[] | null>(null);
  const [loading, setLoading] = useState(true);
  const state = useSyncExternalStore(attendanceStore.subscribe, () =>
    attendanceStore.get(course.id),
  );
  const busy = state.busy;
  const pendingConfirmation = state.pending;
  const setBusy = (value: boolean) =>
    attendanceStore.set(course.id, { ...attendanceStore.get(course.id), busy: value });
  const setPendingConfirmation = (value: string | null) =>
    attendanceStore.set(course.id, { ...attendanceStore.get(course.id), pending: value });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [code, setCode] = useState('');
  const [listFailed, setListFailed] = useState(false);
  const [checkInFailed, setCheckInFailed] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [makeupStep, setMakeupStep] = useState<MakeupStep>('idle');
  // Session whose makeup POST may have reached the server but has no confirming read yet.
  const [makeupUnconfirmed, setMakeupUnconfirmed] = useState<string | null>(null);
  const mounted = useRef(false);
  const blocked = useRef(false);
  const generation = useRef(0);
  const deniedCallback = useRef(onAccessDenied);
  deniedCallback.current = onAccessDenied;
  const teacher = course.memberRole !== 'student';
  const current = useCallback(
    (run: number) => mounted.current && !blocked.current && generation.current === run,
    [],
  );
  const deny = useCallback(() => {
    blocked.current = true;
    ++generation.current;
    setSessions([]);
    setRoster(null);
    setMembers(null);
    setCode('');
    setNotice('');
    setLoading(false);
    setBusy(false);
    setError('目前無法存取這門課程，請更新內容後確認權限。');
    deniedCallback.current();
  }, []);

  const reload = useCallback(
    async (confirmationId?: string, makeupId?: string): Promise<void> => {
      const run = ++generation.current;
      setLoading(true);
      setListFailed(false);
      setError('');
      setNotice('');
      setSessions([]);
      setRoster(null);
      setMembers(null);
      try {
        if (mode === 'members') {
          const next = await classroom.members(course.id);
          if (current(run)) setMembers(next);
        } else {
          const next = await classroom.sessions(course.id);
          if (!current(run)) return;
          setSessions(next);
          if (confirmationId) {
            setPendingConfirmation(null);
            setNotice(
              next.some((session) => session.id === confirmationId && session.checkedInByMe)
                ? '簽到完成。'
                : '尚未查到簽到紀錄，請確認簽到碼後重試。',
            );
          }
          if (makeupId) {
            setMakeupUnconfirmed(null);
            const sent = next.find((session) => session.id === makeupId);
            if (sent && sent.makeupRequestState) setMakeupStep('idle');
            else {
              setMakeupStep('failed');
              setNotice('尚未查到補簽請求，請更新狀態。');
            }
          }
          const review =
            next.find((session) => session.state === 'open') ??
            next.find((session) => session.state === 'closed');
          if (teacher && review) {
            const nextRoster = await classroom.roster(course.id, review.id);
            if (current(run)) setRoster(nextRoster);
          }
        }
      } catch (failure) {
        if (!current(run)) return;
        if (accessDenied(failure)) deny();
        else {
          if (mode === 'attendance') setListFailed(true);
          if (makeupId) {
            setMakeupUnconfirmed(makeupId);
            setMakeupStep('unconfirmed');
          }
          setError(
            makeupId
              ? '補簽已送出，但目前無法確認結果。請更新狀態。'
              : confirmationId
              ? '簽到已送出，但目前無法確認結果。請更新簽到狀態。'
              : mode === 'members'
                ? '目前讀不到名冊，請重試。'
                : '目前讀不到點名資料，請重試。',
          );
        }
      } finally {
        if (current(run)) setLoading(false);
      }
    },
    [classroom, course.id, current, deny, mode, teacher],
  );

  useEffect(() => {
    mounted.current = true;
    void reload();
    return () => {
      mounted.current = false;
      ++generation.current;
    };
  }, [reload]);

  const live = sessions.find((session) => session.state === 'open');
  const review = live ?? sessions.find((session) => session.state === 'closed');
  async function checkIn(target: NuniClassroomSession | undefined = live) {
    if (
      !target ||
      target.state !== 'open' ||
      teacher ||
      course.state !== 'active' ||
      loading ||
      attendanceStore.get(course.id).busy ||
      pendingConfirmation ||
      blocked.current
    )
      return;
    const run = generation.current;
    setPendingConfirmation(target.id);
    setBusy(true);
    setCheckInFailed(false);
    setError('');
    setNotice('');
    try {
      await classroom.checkIn(course.id, target.id, code.trim() || undefined);
      setPendingConfirmation(target.id);
      if (!current(run)) return;
      setCode('');
      setPendingConfirmation(target.id);
      await reload(target.id);
    } catch (failure) {
      if (failure instanceof NuniError && failure.status > 0 && failure.status < 500) setPendingConfirmation(null);
      if (!(failure instanceof NuniError) || failure.status === 0 || failure.status >= 500)
        setPendingConfirmation(target.id);
      if (!current(run)) return;
      if (accessDenied(failure)) deny();
      else if (!(failure instanceof NuniError) || failure.status === 0 || failure.status >= 500) {
        setPendingConfirmation(target.id);
        setError('尚未確認簽到結果，請更新簽到狀態。');
      } else {
        setCheckInFailed(true);
        setError(
          failure instanceof NuniError && [400, 422].includes(failure.status)
            ? '簽到未完成，請確認老師提供的簽到碼。'
            : failure instanceof NuniError && failure.status === 409
              ? '課堂狀態已變更，請更新簽到狀態。'
              : '簽到未完成，請確認網路後重試。',
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function requestMakeup(sessionId: string) {
    if (teacher || course.state !== 'active' || loading || busy || blocked.current) return;
    const run = generation.current;
    setBusy(true);
    setMakeupStep('sending');
    setError('');
    setNotice('');
    try {
      await classroom.requestMakeup(course.id, sessionId);
      if (!current(run)) return;
      await reload(undefined, sessionId);
    } catch (failure) {
      if (!current(run)) return;
      if (accessDenied(failure)) deny();
      else if (!(failure instanceof NuniError) || failure.status === 0 || failure.status >= 500) {
        // The request may have reached the server; only a read can tell.
        setMakeupUnconfirmed(sessionId);
        setMakeupStep('unconfirmed');
        setError('尚未確認補簽結果，請更新狀態。');
      } else setMakeupStep('failed');
    } finally {
      setBusy(false);
    }
  }

  const textStyle = { color: theme.colors.text, fontSize: 15, lineHeight: 24 };
  const studentView = mode === 'attendance' && !teacher;
  const courseActive = course.state === 'active';
  const focus = sessions.find((session) => session.id === focusId) ?? review;
  return (
    <View style={{ gap: 12 }}>
      <Text accessibilityRole="header" style={{ ...textStyle, fontSize: 20, fontWeight: '600' }}>
        {mode === 'members' ? '課程名冊' : studentView ? '課堂簽到' : '課堂點名'}
      </Text>
      {mode === 'attendance' && isTronClassDataFetchEnabled('student-workspace') ? (
        <Action label="TronClass 點名"
          onPress={() => safeNavigate(navigation, 'TronClassWorkspace', { tab: 'attendance' })} />
      ) : null}
      {error && !(studentView && listFailed) ? (
        <Text accessibilityRole="alert" style={{ ...textStyle, color: theme.colors.danger }}>
          {error}
        </Text>
      ) : null}
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={textStyle}>
          {notice}
        </Text>
      ) : null}
      {pendingConfirmation ? <Text style={textStyle}>簽到待確認，請更新簽到狀態。</Text> : null}
      {!blocked.current ? (
        <>
          <Action
            label={mode === 'members' ? '更新名冊' : '更新簽到狀態'}
            disabled={loading || busy}
            onPress={() => void reload(pendingConfirmation ?? undefined, makeupUnconfirmed ?? undefined)}
          />
          {loading ? (
            <Text style={textStyle}>正在讀取{mode === 'members' ? '名冊' : '點名資料'}…</Text>
          ) : null}
          {mode === 'members' && members ? (
            members.length === 0 ? (
              <Text style={textStyle}>這門課程目前沒有成員。</Text>
            ) : (
              members.map((member) => (
                <View key={member.platformAccountId} style={{ gap: 2 }}>
                  <Text style={textStyle}>{member.displayName}</Text>
                  <Text style={{ ...textStyle, color: theme.colors.muted }}>
                    {courseRoleLabels[member.memberRole]}
                  </Text>
                </View>
              ))
            )
          ) : null}
          {studentView && !loading ? (
            listFailed ? (
              pendingConfirmation || makeupUnconfirmed ? (
                <StatePanel
                  kind="pending"
                  title={pendingConfirmation ? '簽到結果待確認' : '補簽結果待確認'}
                  message={error || undefined}
                  primaryAction={{
                    label: '更新狀態',
                    onPress: () =>
                      void reload(pendingConfirmation ?? undefined, makeupUnconfirmed ?? undefined),
                  }}
                />
              ) : (
                <StatePanel
                  kind="error"
                  title="目前無法讀取課堂簽到"
                  message={error || undefined}
                  rows={[{ label: '狀態', value: '課程存取或簽到來源無法核對' }]}
                  primaryAction={{ label: '重新讀取', onPress: () => void reload() }}
                />
              )
            ) : !focus ? (
              <StatePanel kind="empty" title="目前沒有進行中的課堂" />
            ) : (
              <>
                {courseActive ? (
                  <StudentSessionCard
                    session={focus}
                    courseActive={courseActive}
                    live={live?.id === focus.id}
                    code={code}
                    onCode={(value) => {
                      setCode(value);
                      setCheckInFailed(false);
                    }}
                    busy={busy}
                    pendingConfirmation={!!pendingConfirmation}
                    checkInFailed={checkInFailed}
                    makeupStep={makeupStep}
                    onCheckIn={() => void checkIn(focus)}
                    onRetype={() => {
                      setCode('');
                      setCheckInFailed(false);
                      setError('');
                    }}
                    onMakeupReview={() => setMakeupStep('review')}
                    onMakeupCancel={() => setMakeupStep('idle')}
                    onMakeupSend={() => void requestMakeup(focus.id)}
                    onRefresh={() =>
                      void reload(pendingConfirmation ?? undefined, makeupUnconfirmed ?? undefined)
                    }
                  />
                ) : null}
                {!courseActive || sessions.length > 1 ? (
                  <View style={{ gap: 8 }}>
                    <Text accessibilityRole="header" style={{ ...textStyle, fontWeight: '600' }}>
                      {courseActive ? '全部課堂' : CLASSROOM_STATE_TITLES['read-only']}
                    </Text>
                    {sessions.map((session) => {
                      const pill = classroomSessionPill(session, courseActive);
                      const selected = courseActive && session.id === focus.id;
                      return (
                        <Pressable
                          key={session.id}
                          accessibilityRole={courseActive ? 'button' : undefined}
                          accessibilityLabel={`${session.title}，${pill.label}`}
                          accessibilityState={courseActive ? { selected } : undefined}
                          disabled={!courseActive}
                          onPress={() => {
                            setFocusId(session.id);
                            setMakeupStep('idle');
                            setCheckInFailed(false);
                          }}
                          style={{
                            minHeight: 60,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 12,
                            paddingHorizontal: 16,
                            borderRadius: 16,
                            borderWidth: 1,
                            borderColor: selected ? theme.colors.accent : theme.colors.border,
                            backgroundColor: selected ? theme.colors.accentSoft : theme.colors.surface,
                          }}
                        >
                          <Text style={{ ...textStyle, flex: 1 }} numberOfLines={2}>
                            {session.title}
                          </Text>
                          <StatusPill label={pill.label} tone={pill.tone} />
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </>
            )
          ) : null}
          {mode === 'attendance' && teacher && !loading ? (
            <>
              {review ? (
                <>
                  <Text style={textStyle}>
                    {review.state === 'open' ? '進行中' : '最近一堂已結束'}：{review.title}
                  </Text>
                  {review.checkInCount !== undefined ? (
                    <Text style={textStyle}>已簽到 {review.checkInCount} 人</Text>
                  ) : null}
                  {live?.shortCode ? (
                    <Text accessibilityLabel={`課堂短碼 ${live.shortCode}`} style={textStyle}>
                      課堂短碼：{live.shortCode}
                    </Text>
                  ) : null}
                  {roster
                    ? (Object.keys(attendanceLabels) as Array<keyof Roster>).map((group) => (
                        <View key={group} style={{ gap: 6 }}>
                          <Text accessibilityRole="header" style={textStyle}>
                            {attendanceLabels[group]} {roster[group].length}
                          </Text>
                          {roster[group].map((person) => (
                            <Text key={person.platformAccountId} style={textStyle}>
                              {person.displayName}
                              {person.punctuality === 'makeup' ? ' · 補簽' : ''}
                              {person.makeupRequestState === 'pending' ? ' · 待補簽' : ''}
                            </Text>
                          ))}
                        </View>
                      ))
                    : null}
                </>
              ) : !error ? (
                <Text style={textStyle}>目前沒有課堂點名紀錄。</Text>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

type MakeupStep = 'idle' | 'review' | 'sending' | 'unconfirmed' | 'failed';

type StudentSessionCardProps = {
  session: NuniClassroomSession;
  courseActive: boolean;
  live: boolean;
  code: string;
  onCode(value: string): void;
  busy: boolean;
  pendingConfirmation: boolean;
  checkInFailed: boolean;
  makeupStep: MakeupStep;
  onCheckIn(): void;
  onRetype(): void;
  onMakeupReview(): void;
  onMakeupCancel(): void;
  onMakeupSend(): void;
  onRefresh(): void;
};

/** LA552–LA562: one card per derived state; success only after a confirming read. */
function StudentSessionCard(props: StudentSessionCardProps) {
  const theme = useTheme();
  const { session, busy } = props;
  const state = classroomStudentState(session, props.courseActive);
  const classRow = { label: '課堂', value: session.title };
  const scopeRow = { label: '記錄範圍', value: CLASSROOM_RECORD_SCOPE };

  if (state === 'check-in') {
    const title = busy
      ? '正在簽到'
      : props.checkInFailed
        ? '簽到沒有成功'
        : CLASSROOM_STATE_TITLES['check-in'];
    return (
      <SummaryCard title={title} rows={[classRow, scopeRow]}>
        <Text style={{ color: theme.colors.text, fontSize: 14 }}>簽到碼（若老師有提供）</Text>
        <TextInput
          accessibilityLabel="簽到碼（若老師有提供）"
          value={props.code}
          onChangeText={props.onCode}
          maxLength={6}
          autoCapitalize="characters"
          autoCorrect={false}
          editable={!busy && !props.pendingConfirmation}
          style={{
            minHeight: 56,
            borderWidth: 1,
            borderColor: props.checkInFailed ? theme.colors.danger : theme.colors.border,
            borderRadius: 16,
            paddingHorizontal: 16,
            color: theme.colors.text,
            fontSize: 16,
          }}
        />
        {props.checkInFailed ? (
          <ButtonPair>
            <ActionButton label="重新填寫" variant="ghost" disabled={busy} onPress={props.onRetype} />
            <ActionButton label="簽到" disabled={busy || props.pendingConfirmation} onPress={props.onCheckIn} />
          </ButtonPair>
        ) : (
          <ActionButton
            label={busy ? '正在確認簽到…' : '簽到'}
            disabled={busy || props.pendingConfirmation}
            onPress={props.onCheckIn}
          />
        )}
      </SummaryCard>
    );
  }

  if (state === 'checked-in' || state === 'makeup-accepted')
    return (
      <SummaryCard
        title={CLASSROOM_STATE_TITLES[state]}
        rows={[classRow, { label: '簽到狀態', value: '已簽到' }, scopeRow]}
      />
    );

  if (state === 'makeup-pending')
    return (
      <SummaryCard
        title={CLASSROOM_STATE_TITLES['makeup-pending']}
        rows={[classRow, { label: '補簽狀態', value: '已請老師補簽' }]}
      >
        <ActionButton label="更新狀態" variant="ghost" disabled={busy} onPress={props.onRefresh} />
      </SummaryCard>
    );

  if (state === 'makeup-rejected')
    return (
      <SummaryCard
        title={CLASSROOM_STATE_TITLES['makeup-rejected']}
        rows={[classRow, { label: '補簽結果', value: '未通過', tone: 'danger' }]}
      >
        <ActionButton label="更新狀態" variant="ghost" disabled={busy} onPress={props.onRefresh} />
      </SummaryCard>
    );

  if (state !== 'closed-absent') return null;

  if (props.makeupStep === 'unconfirmed')
    return (
      <StatePanel
        kind="pending"
        title="補簽結果待確認"
        rows={[classRow, { label: '狀態', value: '尚未查到補簽請求' }]}
        primaryAction={{ label: '更新狀態', onPress: props.onRefresh }}
      />
    );

  if (props.makeupStep === 'failed')
    return (
      <StatePanel
        kind="error"
        title="補簽沒有送出"
        rows={[classRow, { label: '狀態', value: '補簽請求未完成' }]}
        primaryAction={{ label: '更新狀態', onPress: props.onRefresh }}
        secondaryAction={{ label: '重新送出補簽請求', onPress: props.onMakeupSend }}
      />
    );

  if (props.makeupStep === 'review' || props.makeupStep === 'sending')
    return (
      <SummaryCard
        title="請老師補簽"
        rows={[classRow, { label: '處理方式', value: '由這堂課的老師審核補簽' }]}
      >
        <ButtonPair>
          <ActionButton label="取消" variant="ghost" disabled={busy} onPress={props.onMakeupCancel} />
          <ActionButton
            label="送出補簽請求"
            loading={props.makeupStep === 'sending'}
            disabled={busy}
            onPress={props.onMakeupSend}
          />
        </ButtonPair>
      </SummaryCard>
    );

  return (
    <SummaryCard
      title={CLASSROOM_STATE_TITLES['closed-absent']}
      rows={[classRow, { label: '簽到狀態', value: '尚未簽到', tone: 'warning' }]}
    >
      <ActionButton label="請老師補簽" disabled={busy} onPress={props.onMakeupReview} />
    </SummaryCard>
  );
}
