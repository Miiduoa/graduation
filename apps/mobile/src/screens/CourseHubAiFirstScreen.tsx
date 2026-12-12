import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { courseScheduleLine } from '@campus/shared/src/courseScheduleMatch';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { useOptionalSchedule } from '../state/schedule';
import { TronClassWorkspaceScreen } from './TronClassWorkspaceScreen';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { SegmentedControl } from '../ui/interactive/SegmentedControl';
import { FadeIn, SkeletonPulse, useAnimateNextLayout, useStagger } from '../ui/motion';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  SectionHeading,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  SummaryCard,
  TaskCard,
  kitSize,
  kitType,
} from '../ui/kit';
import { safeNavigate } from '../utils/safeNavigate';
import { resolveCourseHubTarget, type CourseHubTarget } from '../utils/courseHubRoute';
import { loadCourseHub, type CourseHubData, type CourseHubScope, type HubAssignment } from '../features/courseHub';
import { timetableCoursesFromSchedule } from '../features/courseTimetable';
import { webBrowserOpenWithPuTronClassGate } from '../services/tronClassWebUiGate';
import { formatTaipeiDateTime, parseTaipeiInstant, taipeiParts } from '@campus/shared/src/taipeiTime';
import { revealAssignmentSubmitArea } from './nuni/scrollAssignment';
import { canListAsPendingWork, canSubmitCourseWork, submissionStatusText } from '../features/courseSubmissionState';

type Props = {
  navigation?: Parameters<typeof safeNavigate>[0] & {
    goBack?: () => void;
    addListener?: (event: 'focus', callback: () => void) => () => void;
  };
  route?: { params?: Record<string, unknown> };
};

type WorkFilter = 'all' | 'unsubmitted' | 'submitted';

const WORK_FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'unsubmitted', label: '未繳交' },
  { id: 'submitted', label: '已繳交' },
] as const;

type CourseTab = 'overview' | 'materials' | 'work';

const COURSE_TABS = [
  { id: 'overview', label: '總覽' },
  { id: 'materials', label: '教材' },
  { id: 'work', label: '作業' },
] as const;

/** Open, unsubmitted work this student can still hand in, nearest deadline first. */
export function pendingAssignments(items: HubAssignment[], now = new Date()): HubAssignment[] {
  return items
    .filter((item) => canSubmitCourseWork(item, now))
    .sort((a, b) => {
      const left = a.dueAt ? parseTaipeiInstant(a.dueAt) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
      const right = b.dueAt ? parseTaipeiInstant(b.dueAt) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER;
      return left - right;
    });
}

/** 「今天 23:59 截止」 or 「12/18 23:59 截止」; empty when there is no readable deadline. */
export function dueLine(dueAt: string | null, now = new Date()): string {
  if (!dueAt) return '';
  const due = taipeiParts(dueAt);
  const today = taipeiParts(now);
  if (!due || !today) return '';
  const clock = String(due.hour24).padStart(2, '0') + ':' + String(due.minute).padStart(2, '0');
  const sameDay = due.year === today.year && due.month === today.month && due.day === today.day;
  return (sameDay ? '今天' : due.month + '/' + due.day) + ' ' + clock + ' 截止';
}

function isOverdue(item: HubAssignment, now: Date): boolean {
  const due = item.dueAt ? parseTaipeiInstant(item.dueAt) : null;
  return due !== null && due < now.getTime();
}

function deadlineLabel(item: HubAssignment): string {
  if (item.closed) return '已關閉';
  if (!item.dueAt) return '未提供截止時間';
  if (parseTaipeiInstant(item.dueAt) === null) return '截止時間無法確認';
  return `截止：${formatTaipeiDateTime(item.dueAt, { seconds: false })}`;
}

function overduePolicyText(item: HubAssignment, now = new Date()): string | null {
  if (item.submission?.kind === 'submitted' || !item.dueAt) return null;
  const dueMs = parseTaipeiInstant(item.dueAt);
  if (dueMs === null || dueMs >= now.getTime()) return null;
  return !item.closed && item.allowLateSubmission
    ? '已過截止時間 · 教師允許補交'
    : '已過截止時間 · 請洽授課教師';
}

function assignmentAction(item: HubAssignment): string {
  if (item.submission?.kind === 'instructor') return '開啟網頁批改：';
  if (item.submission?.kind === 'submitted') return '查看繳交紀錄：';
  return item.closed ? '查看已關閉作業：' : '查看作業：';
}

function formatClock(iso: string): string {
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

type RowLine = { text: string; tone?: 'secondary' | 'warning'; clamp?: boolean };
type Styles = ReturnType<typeof createStyles>;

/**
 * One assignment or material: the whole row is the action. The accessible name starts
 * with the action and title, then reads the same details a sighted reader sees.
 */
function ItemRow({
  action,
  title,
  lines,
  first,
  external,
  onPress,
  styles: s,
}: {
  action?: string;
  title: string;
  lines: RowLine[];
  first: boolean;
  external?: boolean;
  onPress?: () => void;
  styles: Styles;
}) {
  const content = (
    <View style={s.rowCopy}>
      <Text style={s.rowTitle}>{title}</Text>
      {lines.map((line, index) => (
        <Text
          key={index}
          numberOfLines={line.clamp ? 2 : undefined}
          style={[
            s.rowMeta,
            line.tone === 'secondary' && s.rowMetaSecondary,
            line.tone === 'warning' && s.rowMetaWarning,
          ]}
        >
          {line.text}
        </Text>
      ))}
    </View>
  );
  if (!onPress || !action) {
    return (
      <View style={!first && s.rowBorder}>
        <View style={s.row}>{content}</View>
      </View>
    );
  }
  return (
    // The hairline sits on a square wrapper so the pressed tint can round without bending it.
    <View style={!first && s.rowBorder}>
      <ActionPressable
        accessibilityRole="button"
        accessibilityLabel={[action + title, ...lines.map((line) => line.text)].join('，')}
        accessibilityHint={external ? '在瀏覽器開啟' : undefined}
        pressScale={1}
        onPress={onPress}
        style={({ pressed }) => [s.row, pressed && s.rowPressed]}
      >
        {content}
        {external ? (
          <Text accessible={false} style={s.rowExternal}>
            ↗
          </Text>
        ) : (
          <Ionicons
            name="chevron-forward"
            size={16}
            color={theme.colors.muted}
            accessible={false}
          />
        )}
      </ActionPressable>
    </View>
  );
}

/** Title, line, segment track, one card and two rows, so nothing jumps on arrival. */
function CourseHubSkeleton({ styles: s }: { styles: Styles }) {
  return (
    <View
      accessible
      accessibilityLabel="讀取課程資料"
      accessibilityState={{ busy: true }}
      testID="course-skeleton"
    >
      <SkeletonPulse style={s.skeleton}>
        <View style={[s.skeletonBar, { width: '62%', height: 30, marginVertical: 5 }]} />
        <View style={[s.skeletonBar, { width: '48%', height: 14, marginVertical: 4 }]} />
        <View style={[s.skeletonBar, { height: kitSize.segmentTrack, borderRadius: kitSize.controlRadius }]} />
        <View style={[s.skeletonBar, { height: 120, borderRadius: kitSize.cardRadius }]} />
        <View style={[s.skeletonBar, { height: kitSize.entryRow, borderRadius: kitSize.controlRadius }]} />
        <View style={[s.skeletonBar, { height: kitSize.entryRow, borderRadius: kitSize.controlRadius }]} />
      </SkeletonPulse>
    </View>
  );
}

export default function CourseHubAiFirstScreen({ navigation, route }: Props) {
  const { user } = useAuth();
  const { school, selectionReady, selection } = useSchool();
  const target = resolveCourseHubTarget(route?.params);
  const section = typeof route?.params?.section === 'string' ? route.params.section : undefined;
  const initialTab = COURSE_TABS.find((item) => item.id === route?.params?.tab)?.id ?? 'overview';
  const scopeKey = JSON.stringify([user?.uid, school.id, target]);
  const activeScope = useRef(scopeKey);
  activeScope.current = scopeKey;
  if (target?.source === 'tronclass' && selectionReady && isProvidenceSchoolId(selection.schoolId)) {
    return <TronClassWorkspaceScreen key={scopeKey} initialCourse={target.courseId} />;
  }
  return (
    <CourseContent
      key={scopeKey}
      uid={user?.uid ?? ''}
      schoolId={school.id}
      target={target?.source === 'group' ? target : null}
      section={section}
      initialTab={initialTab}
      navigation={navigation}
      scopeKey={scopeKey}
      activeScope={activeScope}
    />
  );
}
function CourseContent({
  uid,
  schoolId,
  target,
  section,
  initialTab,
  navigation,
  scopeKey,
  activeScope,
}: {
  uid: string;
  schoolId: string;
  target: CourseHubTarget | null;
  section?: string;
  initialTab: CourseTab;
  navigation: Props['navigation'];
  scopeKey: string;
  activeScope: React.MutableRefObject<string>;
}) {
  const s = useThemeStyleSheet(createStyles);
  const bottomPadding = useTabBarContentBottomPadding();
  const animateNext = useAnimateNextLayout();
  const timetable = useOptionalSchedule();
  const mounted = useRef(true);
  const scrollRef = useRef<ScrollView>(null);
  const weekRef = useRef<View>(null);
  const revealedWeek = useRef(false);
  const generation = useRef(0);
  const pending = useRef(false);
  const hasData = useRef(false);
  const inFlight = useRef(false);
  const [data, setData] = useState<CourseHubData | null>(null);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(target && uid));
  const [error, setError] = useState('');
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [opening, setOpening] = useState(false);
  const [tab, setTab] = useState<CourseTab>(initialTab);
  const [workFilter, setWorkFilter] = useState<WorkFilter>('all');
  // Deadlines move with one minute-level clock instead of render time.
  const [clock, setClock] = useState(() => new Date());
  const stagger = useStagger(Boolean(data));
  const isCurrent = useCallback(
    () => mounted.current && activeScope.current === scopeKey,
    [activeScope, scopeKey],
  );
  const targetKey = JSON.stringify(target);
  const load = useCallback(async () => {
    const currentTarget = JSON.parse(targetKey) as CourseHubTarget | null;
    if (!currentTarget || !uid || !isCurrent()) return;
    const request = ++generation.current;
    inFlight.current = true;
    // A refresh keeps the course on screen; only the very first read shows the skeleton.
    setLoading(true);
    setError('');
    setLinkError('');
    try {
      const result = await loadCourseHub(
        { uid, schoolId, target: currentTarget } satisfies CourseHubScope,
        () => isCurrent() && request === generation.current,
      );
      if (isCurrent() && request === generation.current) {
        hasData.current = true;
        setData(result);
        setCheckedAt(new Date().toISOString());
        setRefreshFailed(false);
        setClock(new Date());
      }
    } catch (reason) {
      if (isCurrent() && request === generation.current) {
        if (hasData.current) setRefreshFailed(true);
        else setError(reason instanceof Error ? reason.message : 'unknown');
      }
    } finally {
      if (request === generation.current) inFlight.current = false;
      if (isCurrent() && request === generation.current) setLoading(false);
    }
  }, [uid, schoolId, targetKey, isCurrent]);
  useEffect(() => {
    mounted.current = true;
    void load();
    // The screen's first focus lands while the mount read is still running; skip only that one.
    // Every later return re-reads, so receipts from a submission screen are never stale.
    let focusedBefore = false;
    const unsubscribe = navigation?.addListener?.('focus', () => {
      const duplicate = !focusedBefore && inFlight.current;
      focusedBefore = true;
      if (!duplicate) void load();
    });
    return () => {
      unsubscribe?.();
      mounted.current = false;
      generation.current += 1;
    };
  }, [load, navigation]);
  useEffect(() => {
    const ticker = setInterval(() => setClock(new Date()), 60_000);
    return () => clearInterval(ticker);
  }, []);
  useEffect(() => {
    // Deep links to this week's work scroll once; refreshes on return keep the reader's place.
    if (section !== 'week' || !data || revealedWeek.current) return;
    const timer = setTimeout(() => {
      revealedWeek.current = true;
      revealAssignmentSubmitArea(scrollRef.current, weekRef.current);
    }, 50);
    return () => clearTimeout(timer);
  }, [section, data]);
  const scheduleLine = useMemo(
    () =>
      data?.name
        ? courseScheduleLine({ name: data.name }, timetableCoursesFromSchedule(timetable?.schedule))
        : '',
    [data?.name, timetable?.schedule],
  );
  const open = async (url: string) => {
    if (!isCurrent() || pending.current || !data) return;
    pending.current = true;
    setOpening(true);
    setLinkError('');
    try {
      const opened = await webBrowserOpenWithPuTronClassGate(url);
      if (isCurrent() && !opened) setLinkError('目前無法開啟連結，請稍後再試。');
    } catch {
      if (isCurrent()) setLinkError('目前無法開啟連結，請稍後再試。');
    } finally {
      if (isCurrent()) setOpening(false);
      pending.current = false;
    }
  };
  const openMaterial = (title: string, url: string) => {
    if (!isCurrent() || !data) return;
    setLinkError('');
    safeNavigate(navigation, 'CourseMaterialViewer', {
      url,
      title,
      kind: 'material',
      courseName: data.name,
    });
  };
  const openGrading = () => {
    if (target?.source !== 'group' || !data?.canTeach) return;
    void open(`https://nuni.tw/teacher/course/${encodeURIComponent(target.groupId)}?school=${encodeURIComponent(schoolId)}`);
  };
  const openAssignment = (item: HubAssignment) => {
    if (!isCurrent() || !data || target?.source !== 'group') return;
    if (data.canTeach || item.submission?.kind === 'instructor') {
      openGrading();
      return;
    }
    const dueAt =
      item.dueAt && parseTaipeiInstant(item.dueAt) !== null ? item.dueAt : undefined;
    safeNavigate(navigation, 'HomeworkSubmit', {
      courseId: target.groupId,
      hwId: item.id,
      hwTitle: item.title,
      ...(dueAt ? { dueAt } : {}),
    });
  };
  const go = (screen: string, extra?: Record<string, unknown>) => {
    if (isCurrent() && data && target?.source === 'group')
      safeNavigate(navigation, screen, { groupId: target.groupId, groupName: data.name, ...extra });
  };
  const chooseTab = (next: CourseTab) => {
    if (next === tab) return;
    animateNext();
    setTab(next);
  };
  const chooseWorkFilter = (next: WorkFilter) => {
    if (next === workFilter) return;
    animateNext();
    setWorkFilter(next);
  };
  const assignments = data?.assignments.status === 'ready' ? data.assignments.items : [];
  const showStudentFilters = assignments.some((item) => item.submission?.kind !== 'instructor');
  const visibleAssignments = workFilter === 'all'
    ? assignments
    : assignments.filter((item) => workFilter === 'submitted'
      ? item.submission?.kind === 'submitted'
      : canListAsPendingWork(item.submission));
  const pendingItems = pendingAssignments(assignments, clock);
  const receiptUnconfirmed = assignments.some(
    (item) =>
      item.submission?.kind === 'unavailable' || item.submission?.kind === 'unconfirmed',
  );
  const refreshing = loading && Boolean(data);
  const sourceLabel = target?.source === 'tronclass' ? '校方 TronClass 課程' : 'nuni 課程';
  const pad = theme.layout.screenHorizontalPadding;

  const pendingSection = data ? (
    <View ref={weekRef} nativeID="week" testID="course-week" collapsable={false} style={s.section}>
      <SectionHeading title="待處理" />
      {data.assignments.status === 'error' ? (
        <Text accessibilityRole="alert" style={s.alert}>
          無法讀取這門課的作業
        </Text>
      ) : null}
      {receiptUnconfirmed ? (
        <Text accessibilityRole="alert" style={s.alert}>
          部分繳交狀態暫時無法確認
        </Text>
      ) : null}
      {pendingItems.map((item) => {
        const late = isOverdue(item, clock);
        const status = late ? '逾期可補交' : '待繳交';
        const meta = dueLine(item.dueAt, clock);
        return (
          <TaskCard
            key={item.id}
            title={item.title}
            status={<StatusPill label={status} tone={late ? ('danger' as const) : ('warning' as const)} />}
            meta={meta || undefined}
            accessibilityLabel={['查看待處理作業：' + item.title, status, meta].filter(Boolean).join('，')}
            onPress={() => openAssignment(item)}
          />
        );
      })}
      {!pendingItems.length && data.assignments.status !== 'error' && !receiptUnconfirmed ? (
        <Text style={s.empty}>目前沒有待處理的作業</Text>
      ) : null}
    </View>
  ) : null;

  const materialsPanel = data ? (
    <View style={s.section}>
      {data.materials.status !== 'ready' ? (
        <View accessibilityRole="alert" style={s.inlineNotice}>
          <Text style={s.alert}>
            {data.materials.status === 'partial' ? '部分教材未能載入' : '教材讀取失敗'}
          </Text>
          <ActionButton
            label="重新載入教材"
            variant="ghost"
            fullWidth={false}
            disabled={loading}
            onPress={() => void load()}
          />
        </View>
      ) : data.materials.items.length === 0 ? (
        <StatePanel kind="empty" title="尚未發布教材" />
      ) : null}
      {data.materials.items.length ? (
        <View style={s.card}>
          {data.materials.items.map(({ id, title, url }, index) => (
            <ItemRow
              styles={s}
              key={id}
              first={index === 0}
              action={url ? '開啟教材：' : undefined}
              title={title}
              lines={[]}
              onPress={url ? () => openMaterial(title, url) : undefined}
            />
          ))}
        </View>
      ) : null}
    </View>
  ) : null;

  const workPanel = data ? (
    <View style={s.section}>
      {data.assignments.status === 'error' ? (
        // A button retry, not only pull-to-refresh, so screen-reader users can recover too.
        <View accessibilityRole="alert" style={s.inlineNotice}>
          <Text style={s.alert}>作業讀取失敗，請更新課程資料後重試。</Text>
          <ActionButton
            label="重新載入作業"
            variant="ghost"
            fullWidth={false}
            disabled={loading}
            onPress={() => void load()}
          />
        </View>
      ) : data.assignments.items.length === 0 ? (
        <StatePanel kind="empty" title="尚未發布作業" />
      ) : (
        <>
          {showStudentFilters ? (
            <View accessibilityRole="tablist" accessibilityLabel="依繳交狀態篩選作業">
              <SegmentedControl options={WORK_FILTERS} selected={workFilter} onChange={chooseWorkFilter} />
            </View>
          ) : null}
          {!visibleAssignments.length ? (
            <Text style={s.empty}>這個分類目前沒有作業。</Text>
          ) : (
            <View style={s.card}>
              {visibleAssignments.map((item, index) => {
                const overdue = overduePolicyText(item, clock);
                const lines: RowLine[] = [];
                lines.push({ text: deadlineLabel(item) });
                lines.push({ text: submissionStatusText(item.submission), tone: 'secondary' });
                if (overdue) lines.push({ text: overdue, tone: 'warning' });
                if (item.submission?.kind === 'submitted' && item.submission.grade?.feedback)
                  lines.push({ text: '教師回饋：' + item.submission.grade.feedback });
                return (
                  <ItemRow
                    styles={s}
                    key={item.id}
                    first={index === 0}
                    action={assignmentAction(item)}
                    title={item.title}
                    lines={lines}
                    external={data.canTeach || item.submission?.kind === 'instructor'}
                    onPress={() => openAssignment(item)}
                  />
                );
              })}
            </View>
          )}
        </>
      )}
    </View>
  ) : null;

  const overviewPanel = data && target ? (
    <>
      {target.source === 'tronclass' ? (
        <View style={s.section}>
          <ActionButton
            label="開啟校方課程"
            icon="open-outline"
            accessibilityHint="在瀏覽器開啟，可能需要重新登入學校帳號"
            disabled={opening}
            loading={opening}
            onPress={() => void open(`https://tronclass.pu.edu.tw/course/${target.courseId}/content`)}
          />
        </View>
      ) : data.canTeach ? (
        <View style={s.section}>
          <ActionButton
            label="開啟網頁批改"
            icon="open-outline"
            accessibilityHint="在瀏覽器查看學生繳交、評分與發布回饋"
            disabled={opening}
            loading={opening}
            onPress={openGrading}
          />
        </View>
      ) : null}
      {pendingSection}
      {target.source === 'group' ? (
        <View style={s.section}>
          <EntryGroup>
            <EntryRow
              icon="megaphone-outline"
              name="課程公告"
              onPress={() => go('CourseAnnouncements')}
            />
            <EntryRow icon="people-outline" name="課程群組" onPress={() => go('GroupDetail')} />
            <EntryRow icon="help-circle-outline" name="測驗與結果" onPress={() => go('QuizCenter')} />
            <EntryRow
              icon="hand-left-outline"
              name="出席與請假"
              onPress={() => go('MyAttendanceHistory')}
            />
            <EntryRow
              icon="ribbon-outline"
              name="成績與回饋"
              onPress={() => go('CourseGradebook', { sourceSystem: 'workspace' })}
            />
          </EntryGroup>
        </View>
      ) : null}
      {data.details.length || data.description ? (
        <View style={s.section}>
          <SummaryCard
            title="課程資訊"
            testID="course-info"
            rows={data.details.map(({ label, value }) => ({ label, value }))}
          >
            {data.description ? <Text style={s.courseDescription}>{data.description}</Text> : null}
          </SummaryCard>
        </View>
      ) : null}
    </>
  ) : null;

  return (
    <View style={s.screen}>
      <ScrollView
        ref={scrollRef}
        style={s.screen}
        contentContainerStyle={{ paddingBottom: bottomPadding, paddingHorizontal: pad, gap: 16, paddingTop: 12 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          data ? (
            <RefreshControl refreshing={refreshing} onRefresh={() => void load()} tintColor={theme.colors.accent} />
          ) : undefined
        }
      >
        {!target || !uid ? (
          !uid ? (
            <StatePanel
              kind="unavailable"
              title="登入後查看課程"
              primaryAction={{ label: '登入', onPress: () => safeNavigate(navigation, 'SSOLogin') }}
            />
          ) : (
            <StatePanel
              kind="empty"
              title="請先選擇課程"
              primaryAction={{ label: '回到課程列表', onPress: () => safeNavigate(navigation, 'LearnHome') }}
            />
          )
        ) : data ? (
          <>
            <View style={s.titleBlock}>
              <Text
                accessibilityRole="header"
                accessibilityLabel={data.name + '，' + sourceLabel}
                style={s.title}
              >
                {data.name}
              </Text>
              {scheduleLine ? <Text style={s.scheduleLine}>{scheduleLine}</Text> : null}
            </View>
            {refreshing ? (
              <Text accessibilityLiveRegion="polite" style={s.status}>
                正在更新…
              </Text>
            ) : null}
            {refreshFailed && checkedAt ? (
              // Same notice as 課務: it stays, with a busy retry, until a newer read arrives.
              <View accessibilityRole="alert" style={s.notice}>
                <Text style={s.noticeText}>
                  {'暫時無法更新課程資料，以下是 ' + formatClock(checkedAt) + ' 讀取的內容。'}
                </Text>
                <ActionPressable
                  accessibilityRole="button"
                  accessibilityLabel="重新讀取課程"
                  accessibilityState={loading ? { disabled: true, busy: true } : undefined}
                  disabled={loading}
                  onPress={() => void load()}
                  pressScale={1}
                  hitSlop={{ top: 6, bottom: 6 }}
                  style={({ pressed }) => [s.noticeAction, pressed && s.noticeActionPressed]}
                >
                  <Text style={[s.noticeActionLabel, loading && s.noticeActionBusy]}>
                    {loading ? '讀取中…' : '重新讀取'}
                  </Text>
                </ActionPressable>
              </View>
            ) : null}
            {linkError ? (
              <View accessibilityRole="alert" style={[s.notice, s.noticeDanger]}>
                <Text style={s.noticeText}>{linkError}</Text>
              </View>
            ) : null}
            {target.source === 'group' ? (
              <SegmentedTabs
                tabs={COURSE_TABS}
                selected={tab}
                onSelect={chooseTab}
                accessibilityLabel="課程分區"
                testID="course-tabs"
              />
            ) : null}
            <FadeIn {...stagger(0)} style={s.panel}>
              {target.source === 'tronclass' || tab === 'overview'
                ? overviewPanel
                : tab === 'materials'
                  ? materialsPanel
                  : workPanel}
            </FadeIn>
          </>
        ) : loading ? (
          <CourseHubSkeleton styles={s} />
        ) : error ? (
          <StatePanel
            kind="error"
            title="無法讀取課程"
            rows={[{ label: '錯誤', value: '請確認連線與課程成員資格', tone: 'danger' }]}
            primaryAction={{ label: '重試', onPress: () => void load() }}
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

const createStyles = () => {
  const hairline = StyleSheet.hairlineWidth;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.colors.bg },
    titleBlock: { gap: 4 },
    title: { ...kitType.title, color: theme.colors.text },
    scheduleLine: { ...kitType.small, color: theme.colors.textSecondary, fontVariant: ['tabular-nums'] },
    status: { ...kitType.small, color: theme.colors.textSecondary },
    panel: { gap: 24 },
    section: { gap: 12 },
    courseDescription: { ...kitType.body, color: theme.colors.text },
    card: {
      paddingHorizontal: 16,
      borderRadius: kitSize.cardRadius,
      borderWidth: hairline,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    alert: { ...kitType.small, color: theme.colors.danger },
    empty: { ...kitType.label, color: theme.colors.textSecondary, paddingVertical: 8 },
    notice: {
      paddingLeft: 12,
      borderLeftWidth: 3,
      borderLeftColor: theme.colors.warning,
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: 12,
    },
    noticeDanger: { borderLeftColor: theme.colors.danger },
    noticeText: {
      flexShrink: 1,
      ...kitType.small,
      color: theme.colors.text,
      fontVariant: ['tabular-nums'],
    },
    noticeAction: {
      minHeight: 44,
      justifyContent: 'center',
      borderRadius: theme.radius.sm,
    },
    noticeActionPressed: { opacity: 0.6 },
    noticeActionLabel: { ...kitType.small, fontWeight: '700', color: theme.colors.accent },
    noticeActionBusy: { color: theme.colors.textSecondary },
    inlineNotice: { gap: 8, alignItems: 'flex-start' },
    row: {
      minHeight: kitSize.entryRow,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 12,
      marginHorizontal: -8,
      paddingHorizontal: 8,
      borderRadius: theme.radius.sm,
    },
    rowBorder: { borderTopWidth: hairline, borderTopColor: theme.colors.border },
    rowPressed: { backgroundColor: theme.colors.surfaceInteractive },
    rowCopy: { flex: 1, minWidth: 0, gap: 2 },
    rowTitle: { ...kitType.label, color: theme.colors.text },
    rowMeta: { ...kitType.small, color: theme.colors.textSecondary, fontVariant: ['tabular-nums'] },
    rowMetaSecondary: { color: theme.colors.textSecondary },
    rowMetaWarning: { color: theme.colors.warning, fontWeight: '600' },
    rowExternal: { color: theme.colors.muted, fontSize: 15, lineHeight: 22 },
    skeleton: { gap: 16 },
    skeletonBar: { borderRadius: 4, backgroundColor: theme.colors.surface2 },
  });
};
