import { TronClassTimetableCourses } from '../components/TronClassTimetableCourses';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { randomUUID } from 'expo-crypto';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { loadTeacherHome, type TeacherHomeData } from '../data/teacherHome';
import { startAttendanceSession } from '../data/courseSpaceSource';
import {
  canStartAttendance,
  createTeacherLiveSessionStarter,
} from '../services/teacherLiveSessionStarter';
import type { InboxTask } from '../data/types';
import { TEACHER_ACADEMIC_SECTIONS } from '@campus/shared/src/academicSections';
import { safeNavigate } from '../utils/safeNavigate';
import {
  ActionButton,
  ButtonPair,
  EntryGroup,
  EntryRow,
  PageTitle,
  SectionHeading,
  StatePanel,
  StatusPill,
  TaskCard,
  kitType,
} from '../ui/kit';
import { SkeletonPulse } from '../ui/motion';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { WorkspaceStart } from '../components/WorkspaceStart';

const TEACHER_DESK_TITLE = '授課工作台';
const TEACHER_COURSES_LABEL = TEACHER_ACADEMIC_SECTIONS[1].label;
const TEACHER_TEACHING_TODOS_LABEL = TEACHER_ACADEMIC_SECTIONS[2].label;
const TEACHER_GRADING_LABEL = TEACHER_ACADEMIC_SECTIONS[3].label;

function isTeachingTodoKind(kind: InboxTask['kind']): boolean {
  return kind === 'live' || kind === 'group';
}

type HomeState =
  | { scope: string; status: 'loading' }
  | { scope: string; status: 'error'; denied?: boolean }
  | { scope: string; status: 'ready'; data: TeacherHomeData };

export default function TeacherTodayScreen({
  modeSwitch,
}: {
  /** 學習分頁為同時修課的授課者放置「授課／修課」切換；其他入口不傳。 */
  modeSwitch?: React.ReactNode;
} = {}) {
  const s = useThemeStyleSheet(createStyles);
  const auth = useAuth();
  const { school } = useSchool();
  const navigation = useNavigation();
  const uid = auth.user?.uid ?? '';
  const schoolId = auth.profile?.schoolId ?? school.id;
  const scope = JSON.stringify([uid, schoolId, auth.profile?.role, auth.profile?.roleGroup]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const identity = useRef({ uid, schoolId });
  identity.current = { uid, schoolId };
  const generation = useRef(0);
  const starter = useRef<ReturnType<typeof createTeacherLiveSessionStarter> | null>(null);
  const liveStarter = () => {
    if (!starter.current) {
      starter.current = createTeacherLiveSessionStarter({
        send: (input) =>
          startAttendanceSession({
            courseSpaceId: input.groupId,
            requestId: input.requestId,
            qrExpiryMinutes: input.qrExpiryMinutes,
          }),
        newRequestId: () => randomUUID(),
        currentScope: () => identity.current,
      });
    }
    return starter.current;
  };
  const inFlight = useRef<{ scope: string; groupId: string } | null>(null);
  const [starting, setStarting] = useState<{ scope: string; groupId: string } | null>(null);
  const [actionError, setActionError] = useState<{
    scope: string;
    message: string;
    /** The start was sent but the server never confirmed it; retrying reuses the same request. */
    unconfirmed?: { groupId: string; groupName: string; role: string | null | undefined };
  } | null>(null);
  const [state, setState] = useState<HomeState>({ scope, status: 'loading' });
  // The pull indicator belongs to a pull; the first load already shows the skeleton.
  const [pulling, setPulling] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const current = state.scope === scope ? state : null;
  const data = current?.status === 'ready' ? current.data : null;
  const loading = !current || current.status === 'loading';
  const teachingTodos = data?.tasks.filter((task) => isTeachingTodoKind(task.kind)) ?? [];
  const gradingTasks = data?.tasks.filter((task) => !isTeachingTodoKind(task.kind)) ?? [];

  const load = useCallback(async () => {
    const request = ++generation.current;
    setState({ scope, status: 'loading' });
    try {
      const result = await loadTeacherHome(uid, schoolId);
      if (request === generation.current && currentScope.current === scope) {
        setState({ scope, status: 'ready', data: result });
      }
    } catch (failure) {
      if (request === generation.current && currentScope.current === scope) {
        const code = (failure as { code?: unknown } | null)?.code;
        setState({
          scope,
          status: 'error',
          denied: typeof code === 'string' && code.includes('permission-denied'),
        });
      }
    }
  }, [uid, schoolId, scope]);

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        generation.current += 1;
      };
    }, [load]),
  );

  useEffect(() => {
    liveStarter();
    return () => {
      starter.current?.dispose();
      starter.current = null;
    };
  }, []);

  const openClassroom = (groupId: string, groupName: string, sessionId?: string) =>
    safeNavigate(navigation, 'Classroom', { groupId, groupName, sessionId });
  const openGradebook = (groupId: string, groupName: string) =>
    safeNavigate(navigation, 'CourseGradebook', { groupId, groupName, sourceSystem: 'workspace' });
  const startClassroom = async (
    groupId: string,
    groupName: string,
    role: string | null | undefined,
  ) => {
    if (inFlight.current?.scope === scope) return;
    const requestGeneration = generation.current;
    const operation = { scope, groupId };
    inFlight.current = operation;
    setStarting(operation);
    setActionError(null);
    try {
      const session = await liveStarter().start({ uid, schoolId, groupId, role });
      if (currentScope.current !== scope || generation.current !== requestGeneration) return;
      if (!session || session.status === 'busy' || session.status === 'stale') return;
      if (session.status === 'started') {
        openClassroom(groupId, groupName, session.sessionId);
        return;
      }
      setActionError({
        scope,
        message:
          // denied 也可能來自帳號切換或資料不完整；只有角色不符時才說明是權限。
          session.status === 'denied' && !canStartAttendance(role)
            ? `「${groupName}」的點名只能由授課教師開始。`
            : session.status === 'unconfirmed'
              ? `「${groupName}」的點名尚未確認開始，請確認連線後再試。`
              : `無法開始「${groupName}」的點名，請確認連線後重試。`,
        unconfirmed:
          session.status === 'unconfirmed' ? { groupId, groupName, role } : undefined,
      });
    } finally {
      if (inFlight.current === operation) {
        inFlight.current = null;
        setStarting(null);
      }
    }
  };
  const openTask = (task: InboxTask) => {
    if (task.kind === 'live') openClassroom(task.groupId, task.groupName, task.sessionId);
    else if (task.kind === 'group') {
      safeNavigate(navigation, 'GroupDetail', { groupId: task.groupId });
    } else openGradebook(task.groupId, task.groupName);
  };

  const courses = data?.courses ?? [];
  const liveFor = (groupId: string) =>
    data?.tasks.find((task) => task.groupId === groupId && task.kind === 'live');
  const startable = courses.filter(
    (course) => liveFor(course.groupId)?.sessionId || canStartAttendance(course.role),
  );
  const openAttendance = (course: TeacherHomeData['courses'][number]) => {
    const live = liveFor(course.groupId);
    if (live?.sessionId) openClassroom(course.groupId, course.name, live.sessionId);
    else void startClassroom(course.groupId, course.name, course.role);
  };
  const onOpenAttendance = () => {
    if (startable.length === 1) {
      setChoosing(false);
      openAttendance(startable[0]);
    } else setChoosing((value) => !value);
  };
  const busyStarting = starting?.scope === scope;
  const startingName = busyStarting
    ? courses.find((course) => course.groupId === starting?.groupId)?.name
    : undefined;

  return (
    <View style={s.page}>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingTop: 20,
          paddingBottom: theme.space.xl,
          gap: 16,
        }}
        refreshControl={
          <RefreshControl
            refreshing={pulling && loading}
            onRefresh={() => {
              setPulling(true);
              void load().finally(() => setPulling(false));
            }}
            tintColor={theme.colors.accent}
          />
        }
      >
        {modeSwitch ? <View style={s.modeSwitch}>{modeSwitch}</View> : null}
        <PageTitle title={TEACHER_DESK_TITLE} />
        {startable.length ? (
          <ActionButton
            label="開啟點名"
            icon="radio-button-on-outline"
            disabled={busyStarting}
            loading={busyStarting && startable.length === 1}
            accessibilityHint={startable.length === 1 ? `${startable[0].name}` : '選擇要點名的課程'}
            onPress={onOpenAttendance}
          />
        ) : null}
        {choosing && startable.length > 1 ? (
          <EntryGroup testID="teacher-attendance-chooser">
            {startable.map((course) => (
              <EntryRow
                key={course.groupId}
                name={course.name}
                icon="people-outline"
                accessibilityLabel={`${course.name}，${liveFor(course.groupId)?.sessionId ? '進入課堂' : '開始點名'}`}
                disabled={busyStarting}
                onPress={() => {
                  setChoosing(false);
                  openAttendance(course);
                }}
              />
            ))}
          </EntryGroup>
        ) : null}
        <TronClassTimetableCourses schoolId={schoolId} />
        <WorkspaceStart navigation={navigation} scope={scope} workContext="teacher" />
        {loading && !data ? (
          // Same shape as the course cards that replace it.
          <View
            accessible
            accessibilityLabel="正在讀取教學資料"
            accessibilityState={{ busy: true }}
          >
            <SkeletonPulse style={s.skeleton}>
              <View style={[s.skeletonBar, s.skeletonSection]} />
              {[0, 1].map((index) => (
                <View key={index} style={s.course}>
                  <View style={[s.skeletonBar, s.skeletonTitle]} />
                  <View style={[s.skeletonBar, s.skeletonPrimary]} />
                </View>
              ))}
            </SkeletonPulse>
          </View>
        ) : null}
        {current?.status === 'error' && current.denied ? (
          // R003: the account can no longer manage these courses.
          <StatePanel
            kind="error"
            title="授課權限已變更"
            rows={[{ label: '存取狀態', value: '此帳號目前無法管理這門課。' }]}
            primaryAction={{ label: '重新確認權限', onPress: () => void load() }}
          />
        ) : current?.status === 'error' ? (
          <StatePanel
            kind="error"
            title="教學資料尚未取得"
            message="請確認登入狀態與連線後重新讀取。"
            primaryAction={{ label: '重新讀取', onPress: () => void load() }}
          />
        ) : null}
        {busyStarting ? (
          <StatePanel
            kind="loading"
            title="正在開始課堂點名"
            message={startingName ? startingName : undefined}
            testID="teacher-attendance-starting"
          />
        ) : actionError?.scope === scope && actionError.unconfirmed ? (
          <StatePanel
            kind="pending"
            title="點名尚未確認開始"
            message={actionError.message}
            primaryAction={{
              label: '重新確認',
              accessibilityHint: '沿用同一個開始請求，不會重複建立場次',
              onPress: () => {
                const pending = actionError.unconfirmed!;
                void startClassroom(pending.groupId, pending.groupName, pending.role);
              },
            }}
            testID="teacher-attendance-unconfirmed"
          />
        ) : actionError?.scope === scope ? (
          <View accessibilityRole="alert" style={s.error}>
            <Text style={s.errorText}>{actionError.message}</Text>
          </View>
        ) : null}

        {data && !courses.length ? (
          <StatePanel
            kind="empty"
            title="尚未加入授課課程"
            rows={[{ label: '狀態', value: '學校尚未提供授課對應資料。' }]}
            primaryAction={{ label: '重新讀取', onPress: () => void load() }}
          />
        ) : null}

        {data && courses.length ? (
          <>
            <SectionHeading title={TEACHER_TEACHING_TODOS_LABEL} />
            {teachingTodos.length ? (
              teachingTodos.map((task) => (
                <TaskCard
                  key={task.id}
                  title={task.title}
                  meta={task.groupName}
                  status={
                    task.kind === 'live' ? (
                      <StatusPill status="processing" label="進行中" />
                    ) : undefined
                  }
                  accessibilityHint={task.kind === 'live' ? '進入課堂' : '查看課程動態'}
                  onPress={() => openTask(task)}
                />
              ))
            ) : (
              <Text style={s.empty}>目前沒有點名或課程動態待辦。</Text>
            )}

            <SectionHeading title={TEACHER_GRADING_LABEL} />
            {gradingTasks.length ? (
              gradingTasks.map((task) => (
                <TaskCard
                  key={task.id}
                  title={task.title}
                  meta={task.groupName}
                  status={<StatusPill status="pending" label="待批改" />}
                  accessibilityHint="查看成績簿"
                  onPress={() => openTask(task)}
                />
              ))
            ) : (
              <Text style={s.empty}>目前沒有待批改項目。</Text>
            )}

            <SectionHeading title={TEACHER_COURSES_LABEL} />
            {courses.map((course) => {
              const activeSession = liveFor(course.groupId);
              const isStarting = busyStarting && starting?.groupId === course.groupId;
              return (
                <View key={course.groupId} style={s.course}>
                  <EntryGroup>
                    <EntryRow
                      name={course.name}
                      icon="book-outline"
                      trailing={
                        activeSession?.sessionId ? (
                          <StatusPill status="processing" label="課堂進行中" />
                        ) : (
                          <StatusPill
                            label={canStartAttendance(course.role) ? '授課教師' : '助教'}
                            tone="neutral"
                            icon={null}
                          />
                        )
                      }
                      accessibilityLabel={`${course.name}，${activeSession?.sessionId ? '課堂進行中，' : ''}${canStartAttendance(course.role) ? '授課教師' : '助教'}，開啟課程工作台`}
                      onPress={() =>
                        safeNavigate(navigation, 'CourseHub', {
                          groupId: course.groupId,
                          groupName: course.name,
                        })
                      }
                    />
                  </EntryGroup>
                  <ButtonPair>
                    {!activeSession?.sessionId && !canStartAttendance(course.role) ? (
                      // 助教可進入已開始的課堂，但點名由授課教師開始（伺服器同樣拒絕）。
                      <StatusPill label="點名由授課教師開始" tone="neutral" icon="lock-closed-outline" />
                    ) : (
                      <ActionButton
                        label={
                          isStarting
                            ? '正在開始…'
                            : activeSession?.sessionId
                              ? '進入課堂'
                              : '開始點名'
                        }
                        accessibilityLabel={`${course.name}，${activeSession?.sessionId ? '進入課堂' : '開始點名'}`}
                        fullWidth={false}
                        disabled={busyStarting}
                        loading={isStarting}
                        onPress={() => openAttendance(course)}
                      />
                    )}
                    <ActionButton
                      label="成績簿"
                      variant="secondary"
                      fullWidth={false}
                      accessibilityLabel={`${course.name}，成績簿`}
                      onPress={() => {
                        openGradebook(course.groupId, course.name);
                      }}
                    />
                  </ButtonPair>
                </View>
              );
            })}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    modeSwitch: { marginBottom: 0 },
    skeleton: { marginTop: 8, gap: 12 },
    skeletonBar: { borderRadius: 4, backgroundColor: theme.colors.surface2 },
    skeletonSection: { width: 96, height: 18, marginTop: 12 },
    skeletonTitle: { width: '60%', height: 18 },
    skeletonPrimary: { width: 120, height: 52, borderRadius: 16, marginTop: 12 },
    empty: {
      ...kitType.small,
      color: theme.colors.textSecondary,
    },
    course: { gap: 12 },
    error: {
      padding: 16,
      borderRadius: 16,
      backgroundColor: theme.colors.dangerSoft,
    },
    errorText: { ...kitType.small, color: theme.colors.text },
  });
