import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { TronClassWorkspaceScreen } from './TronClassWorkspaceScreen';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import { AIDetailScreen, AICard, AIButton, AIRow, AISection } from '../ui/aiFirst';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { SegmentedControl } from '../ui/interactive/SegmentedControl';
import { FadeIn, SkeletonPulse, useAnimateNextLayout, useStagger } from '../ui/motion';
import { safeNavigate } from '../utils/safeNavigate';
import { resolveCourseHubTarget, type CourseHubTarget } from '../utils/courseHubRoute';
import { loadCourseHub, type CourseHubData, type CourseHubScope, type HubAssignment } from '../features/courseHub';
import { webBrowserOpenWithPuTronClassGate } from '../services/tronClassWebUiGate';
import { formatTaipeiDateTime, parseTaipeiInstant, taipeiParts } from '@campus/shared/src/taipeiTime';
import { revealAssignmentSubmitArea } from './nuni/scrollAssignment';
import { canListAsPendingWork, canSubmitCourseWork, submissionStatusText, summarizeCourseReceipts } from '../features/courseSubmissionState';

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

const COURSE_TOOLS = [
  { screen: 'GroupDetail', title: '課程群組與公告' },
  { screen: 'QuizCenter', title: '測驗通知' },
  { screen: 'AICourseAdvisor', title: '課程顧問' },
] as const;

function weekAssignments(items: HubAssignment[], now = new Date()): HubAssignment[] {
  const parts = taipeiParts(now);
  if (!parts) return [];
  const shifted = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const weekday = shifted.getUTCDay() || 7;
  const start = Date.UTC(parts.year, parts.month - 1, parts.day) - (weekday - 1) * 86400000;
  const end = start + 7 * 86400000;
  return items.filter((item) => {
    if (!item.dueAt || !canSubmitCourseWork(item, now)) return false;
    const due = parseTaipeiInstant(item.dueAt);
    if (due === null) return false;
    const dueParts = taipeiParts(due);
    if (!dueParts) return false;
    const dueUtc = Date.UTC(dueParts.year, dueParts.month - 1, dueParts.day);
    return dueUtc >= start && dueUtc < end;
  }).sort((a, b) => (parseTaipeiInstant(a.dueAt!) ?? 0) - (parseTaipeiInstant(b.dueAt!) ?? 0));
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

/** The single filled action of a card that leaves the app; ↗ marks the browser hand-off. */
function ExternalAction({
  label,
  disabled,
  onPress,
  styles: s,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
  styles: Styles;
}) {
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="在瀏覽器開啟"
      accessibilityState={disabled ? { disabled: true, busy: true } : undefined}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.primaryAction,
        pressed && !disabled && s.primaryActionPressed,
        disabled && s.primaryActionDisabled,
      ]}
    >
      <Text style={s.primaryActionText}>{label}</Text>
      <Text accessible={false} style={s.primaryActionText}>
        ↗
      </Text>
    </ActionPressable>
  );
}

/** Same cards, headings and row rhythm as the loaded course, so nothing jumps on arrival. */
function CourseHubSkeleton({ styles: s }: { styles: Styles }) {
  return (
    <View
      accessible
      accessibilityLabel="讀取課程資料"
      accessibilityState={{ busy: true }}
      testID="course-skeleton"
    >
      <SkeletonPulse>
        {[
          { heading: 40, rows: [0.58, 0.44] },
          { heading: 72, rows: [0.66, 0.5, 0.6] },
        ].map((card, cardIndex) => (
          <View key={cardIndex} style={s.skeletonCard}>
            <View style={[s.skeletonBar, { width: card.heading, height: 15, marginVertical: 3 }]} />
            <View style={s.skeletonRows}>
              {card.rows.map((width, index) => (
                <View key={index} style={index > 0 && s.rowBorder}>
                  <View style={s.row}>
                    <View style={[s.rowCopy, { gap: 7 }]}>
                      <View style={[s.skeletonBar, { width: `${width * 100}%`, height: 15 }]} />
                      <View style={[s.skeletonBar, { width: '38%', height: 12 }]} />
                    </View>
                  </View>
                </View>
              ))}
            </View>
          </View>
        ))}
      </SkeletonPulse>
    </View>
  );
}

export default function CourseHubAiFirstScreen({ navigation, route }: Props) {
  const { user } = useAuth();
  const { school, selectionReady, selection } = useSchool();
  const target = resolveCourseHubTarget(route?.params);
  const section = typeof route?.params?.section === 'string' ? route.params.section : undefined;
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
  navigation,
  scopeKey,
  activeScope,
}: {
  uid: string;
  schoolId: string;
  target: CourseHubTarget | null;
  section?: string;
  navigation: Props['navigation'];
  scopeKey: string;
  activeScope: React.MutableRefObject<string>;
}) {
  const s = useThemeStyleSheet(createStyles);
  const bottomPadding = useTabBarContentBottomPadding() + theme.space.xl;
  const animateNext = useAnimateNextLayout();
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
  const [workFilter, setWorkFilter] = useState<WorkFilter>('all');
  // Deadlines and "this week" move with one minute-level clock instead of render time.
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
        else setError(reason instanceof Error ? reason.message : '目前無法讀取課程。');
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
  const go = (screen: string) => {
    if (isCurrent() && data && target?.source === 'group')
      safeNavigate(navigation, screen, { groupId: target.groupId, groupName: data.name });
  };
  const chooseWorkFilter = (next: WorkFilter) => {
    if (next === workFilter) return;
    animateNext();
    setWorkFilter(next);
  };
  const assignments = data?.assignments.status === 'ready' ? data.assignments.items : [];
  const receiptSummary = summarizeCourseReceipts(assignments);
  const showStudentFilters = assignments.some((item) => item.submission?.kind !== 'instructor');
  const visibleAssignments = workFilter === 'all'
    ? assignments
    : assignments.filter((item) => workFilter === 'submitted'
      ? item.submission?.kind === 'submitted'
      : canListAsPendingWork(item.submission));
  const weekItems = weekAssignments(assignments, clock);
  const receiptUnconfirmed = assignments.some(
    (item) =>
      item.submission?.kind === 'unavailable' || item.submission?.kind === 'unconfirmed',
  );
  const refreshing = loading && Boolean(data);
  return (
    <AIDetailScreen
      title={data?.name ?? '課程總覽'}
      subtitle={target ? target.source === 'tronclass' ? '校方 TronClass 課程' : 'nuni 課程' : undefined}
      onBack={() => navigation?.goBack?.()}
      scrollRef={scrollRef}
      bottomPadding={bottomPadding}
    >
      <View style={s.page}>
      {!target || !uid ? (
        <AICard title={!uid ? '登入後查看課程' : '請先選擇課程'}>
          <View style={s.stack}>
            <Text style={s.body}>
              {!uid
                ? '請使用學校帳號登入，再從課程列表開啟。'
                : '這個連結沒有提供可辨識的課程，請回到列表重新選擇。'}
            </Text>
            <AIButton label="回到課程列表" onPress={() => safeNavigate(navigation, 'LearnHome')} />
          </View>
        </AICard>
      ) : data ? (
        <>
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
          <FadeIn {...stagger(0)}>
            <View ref={weekRef} nativeID="week" testID="course-week" collapsable={false}>
              <AICard
                title="本週"
                badge={refreshing ? '正在更新…' : undefined}
                badgeTone="muted"
              >
                {data.assignments.status === 'error' ? (
                  <Text accessibilityRole="alert" style={s.body}>
                    無法讀取這門課的作業，請更新課程後再試。
                  </Text>
                ) : null}
                {receiptUnconfirmed ? (
                  <Text accessibilityRole="alert" style={s.body}>
                    部分繳交狀態暫時無法確認，請重新整理或開啟作業核對。
                  </Text>
                ) : null}
                {weekItems.length ? (
                  <View>
                    {weekItems.map((item, index) => (
                      <ItemRow
                        styles={s}
                        key={item.id}
                        first={index === 0}
                        action="查看本週作業："
                        title={item.title}
                        lines={[
                          { text: '截止：' + formatTaipeiDateTime(item.dueAt!, { seconds: false }) },
                        ]}
                        onPress={() => openAssignment(item)}
                      />
                    ))}
                  </View>
                ) : data.assignments.status === 'error' || receiptUnconfirmed ? null : (
                  <Text style={s.body}>本週沒有待繳交的作業。</Text>
                )}
              </AICard>
            </View>
          </FadeIn>
          <FadeIn {...stagger(1)}>
            {target.source === 'tronclass' ? (
              <AICard title="校方課程內容">
                <View style={s.stack}>
                  <Text style={s.body}>
                    教材、作業繳交、測驗與成績請在這門課的校方頁面查看；開啟後可能需要重新登入學校帳號。
                  </Text>
                  <ExternalAction
                    styles={s}
                    label="開啟校方課程"
                    disabled={opening}
                    onPress={() =>
                      void open(`https://tronclass.pu.edu.tw/course/${target.courseId}/content`)
                    }
                  />
                </View>
              </AICard>
            ) : (
              <>
                {data.canTeach ? (
                  <AICard title="網頁批改">
                    <View style={s.stack}>
                      <Text style={s.body}>
                        在網頁查看學生繳交、評分與發布回饋；可能需要重新登入學校帳號。
                      </Text>
                      <ExternalAction
                        styles={s}
                        label="開啟網頁批改"
                        disabled={opening}
                        onPress={openGrading}
                      />
                    </View>
                  </AICard>
                ) : null}
                {/* Receipts are what change after a submission: say they are being re-read. */}
                <AICard
                  title="作業與繳交"
                  badge={refreshing ? '正在更新…' : undefined}
                  badgeTone="muted"
                >
                  {data.assignments.status === 'error' ? (
                    <Text accessibilityRole="alert" style={s.body}>
                      作業讀取失敗，請更新課程資料後重試。
                    </Text>
                  ) : data.assignments.items.length === 0 ? (
                    <Text style={s.body}>尚未發布作業。</Text>
                  ) : (
                    <>
                      {showStudentFilters ? (
                        <View style={s.filters}>
                          <Text style={s.summary}>
                            已繳交 {receiptSummary.submitted} · 已發布評分 {receiptSummary.graded} · 未繳交 {receiptSummary.unsubmitted}
                            {receiptSummary.needsVerification > 0
                              ? ` · 待確認 ${receiptSummary.needsVerification}` : ''}
                          </Text>
                          <View accessibilityRole="tablist" accessibilityLabel="依繳交狀態篩選作業">
                            <SegmentedControl
                              options={WORK_FILTERS}
                              selected={workFilter}
                              onChange={chooseWorkFilter}
                            />
                          </View>
                        </View>
                      ) : null}
                      {!visibleAssignments.length ? (
                        <Text style={s.body}>這個分類目前沒有作業。</Text>
                      ) : (
                        <View>
                          {visibleAssignments.map((item, index) => {
                            const overdue = overduePolicyText(item, clock);
                            const lines: RowLine[] = [];
                            if (item.description) lines.push({ text: item.description, clamp: true });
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
                </AICard>
                <AICard title="教材檔案">
                  {data.materials.status !== 'ready' ? (
                    <View accessibilityRole="alert" style={s.inlineNotice}>
                      <Text style={s.body}>
                        {data.materials.status === 'partial' ? '部分教材未能載入。' : '教材讀取失敗。'}
                      </Text>
                      <AIButton
                        label="重新載入教材"
                        size="sm"
                        variant="ghost"
                        disabled={loading}
                        onPress={() => void load()}
                      />
                    </View>
                  ) : data.materials.items.length === 0 ? (
                    <Text style={s.body}>尚未發布教材或單元。</Text>
                  ) : null}
                  {data.materials.items.length ? (
                    <View>
                      {data.materials.items.map(({ id, title, description, url }, index) => {
                        const lines: RowLine[] = description ? [{ text: description, clamp: true }] : [];
                        if (!url && data.materials.status === 'ready')
                          lines.push({ text: '這個單元未附教材連結。', tone: 'secondary' });
                        return (
                          <ItemRow
                            styles={s}
                            key={id}
                            first={index === 0}
                            action={url ? '開啟教材：' : undefined}
                            title={title}
                            lines={lines}
                            onPress={url ? () => openMaterial(title, url) : undefined}
                          />
                        );
                      })}
                    </View>
                  ) : null}
                </AICard>
                <AISection title="課程功能" style={s.toolSection}>
                  {COURSE_TOOLS.map((tool) => (
                    <AIRow key={tool.screen} title={tool.title} onPress={() => go(tool.screen)} />
                  ))}
                </AISection>
              </>
            )}
            <AICard title="課程資訊">
              <View style={s.stack}>
                {data.details.length ? <Text style={s.body}>{data.details.join(' · ')}</Text> : null}
                {data.description ? <Text style={s.body}>{data.description}</Text> : null}
                {checkedAt ? (
                  <Text style={s.meta}>
                    本次讀取：{new Date(checkedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}
                  </Text>
                ) : null}
                <AIButton
                  label={refreshing ? '正在更新…' : '更新課程資料'}
                  variant="ghost"
                  disabled={loading}
                  onPress={() => void load()}
                />
              </View>
            </AICard>
          </FadeIn>
        </>
      ) : loading ? (
        <CourseHubSkeleton styles={s} />
      ) : error ? (
        <AICard title="目前無法讀取課程">
          <View style={s.stack}>
            <Text accessibilityRole="alert" style={s.body}>
              {error}
            </Text>
            <AIButton label="重新讀取課程" onPress={() => void load()} />
          </View>
        </AICard>
      ) : null}
      </View>
    </AIDetailScreen>
  );
}

const createStyles = () => {
  const hairline = StyleSheet.hairlineWidth;
  return StyleSheet.create({
    page: { paddingTop: 12 },
    stack: { gap: theme.space.md },
    body: {
      color: theme.colors.muted,
      fontSize: theme.typography.body.fontSize,
      lineHeight: theme.typography.body.lineHeight,
    },
    meta: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 20,
      fontVariant: ['tabular-nums'],
    },
    summary: {
      color: theme.colors.text,
      fontSize: theme.typography.bodySmall.fontSize,
      lineHeight: theme.typography.bodySmall.lineHeight,
      fontVariant: ['tabular-nums'],
    },
    filters: { gap: 10, marginBottom: 6 },
    notice: {
      // Cards and grouped sections share the screen's side margin.
      marginHorizontal: theme.layout.screenHorizontalPadding,
      marginTop: 4,
      marginBottom: 12,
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
      color: theme.colors.text,
      fontSize: 14,
      lineHeight: 21,
      fontVariant: ['tabular-nums'],
    },
    noticeAction: {
      minHeight: 44,
      justifyContent: 'center',
      borderRadius: theme.radius.sm,
    },
    noticeActionPressed: { opacity: 0.6 },
    noticeActionLabel: {
      color: theme.colors.accent,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '700',
    },
    noticeActionBusy: { color: theme.colors.textSecondary },
    inlineNotice: { gap: 8, marginBottom: 4 },
    row: {
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 12,
      // The pressed tint reaches a little past the text, like the Today and 課務 rows.
      marginHorizontal: -8,
      paddingHorizontal: 8,
      borderRadius: theme.radius.sm,
    },
    rowBorder: { borderTopWidth: hairline, borderTopColor: theme.colors.border },
    rowPressed: { backgroundColor: theme.colors.surfaceInteractive },
    rowCopy: { flex: 1, minWidth: 0, gap: 2 },
    rowTitle: {
      color: theme.colors.text,
      fontSize: 15,
      lineHeight: 22,
      fontWeight: '700',
    },
    rowMeta: {
      color: theme.colors.muted,
      fontSize: 13,
      lineHeight: 20,
      fontVariant: ['tabular-nums'],
    },
    rowMetaSecondary: { color: theme.colors.textSecondary },
    rowMetaWarning: { color: theme.colors.warning, fontWeight: '600' },
    rowExternal: { color: theme.colors.muted, fontSize: 15, lineHeight: 22 },
    primaryAction: {
      alignSelf: 'flex-start',
      minHeight: 44,
      paddingHorizontal: 18,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderRadius: theme.radius.sm,
      backgroundColor: theme.colors.accent,
    },
    primaryActionPressed: { backgroundColor: theme.colors.accentHover },
    primaryActionDisabled: { opacity: 0.5 },
    primaryActionText: {
      color: theme.colors.onAccent,
      fontSize: 15,
      lineHeight: 22,
      fontWeight: '600',
    },
    toolSection: { marginTop: theme.space.sm, marginBottom: theme.space.md },
    skeletonCard: {
      backgroundColor: theme.colors.surface,
      borderRadius: theme.radius.lg,
      borderWidth: hairline,
      borderColor: theme.colors.border,
      marginHorizontal: theme.layout.screenHorizontalPadding,
      marginBottom: theme.space.sm,
      padding: 15,
    },
    skeletonRows: { marginTop: 8 },
    skeletonBar: { borderRadius: 4, backgroundColor: theme.colors.surface2 },
  });
};
