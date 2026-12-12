/**
 * M22 讀書計畫：本週／全部的讀書安排與待開始的作業、測驗。
 *
 * 資料只來自兩個真實來源：
 * - 這個帳號／學校的個人行程中，由「安排讀書時間」建立的「準備：{作業}」行程；
 * - nuni 課程的未完成作業與測驗（期限）。
 * 讀書行程連到同名作業時顯示「已排程」；沒有安排的作業只顯示期限。
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import {
  emptyPersonalEventDraft,
  type PersonalImportRecord,
} from '@campus/shared';
import { parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import type { NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import { usePersonalImportScope } from '../state/personalImportScope';
import { loadPersonalImports, personalImportStorageKey } from '../services/personalImports';
import { useNuniCoursework } from './assignments/useNuniCoursework';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';
import {
  ActionButton,
  PageTitle,
  SectionHeading,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  TaskCard,
  kitSize,
  kitType,
} from '../ui/kit';
import { safeNavigate } from '../utils/safeNavigate';

const STUDY_PREFIX = '準備：';
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const DAY_MS = 86_400_000;
const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

type View_ = 'week' | 'all';

/** YYYY-MM-DD ± days (UTC calendar arithmetic). */
function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Monday..Sunday of the Taipei week containing `today`. */
export function taipeiWeekRange(today: string): { start: string; end: string } {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const start = addDays(today, -((weekday + 6) % 7));
  return { start, end: addDays(start, 6) };
}

function minutesOf(time: string | undefined): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time || '');
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function studyMinutes(event: PersonalImportRecord): number {
  const start = minutesOf(event.startTime);
  const end = minutesOf(event.endTime);
  if (event.allDay || start === null || end === null || end <= start) return 0;
  return end - start;
}

/** 「3 小時 15 分鐘」, omitting a zero part. */
export function formatStudyDuration(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return [hours ? `${hours} 小時` : '', minutes ? `${minutes} 分鐘` : ''].filter(Boolean).join(' ') || '0 分鐘';
}

function relativeDay(date: string, today: string): string {
  if (date === today) return '今天';
  if (date === addDays(today, 1)) return '明天';
  return `週${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}`;
}

/** Taipei date + HH:mm of an instant. */
function taipeiParts(instant: string): { date: string; time: string } | null {
  const ms = parseTaipeiInstant(instant);
  if (ms === null) return null;
  const iso = new Date(ms + TAIPEI_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

function dueLine(task: NuniStudyTask): string | undefined {
  const parts = task.dueAt ? taipeiParts(task.dueAt) : null;
  if (!parts) return undefined;
  return `${Number(parts.date.slice(5, 7))}/${Number(parts.date.slice(8, 10))} ${parts.time} 截止`;
}

const studyTitleFor = (task: NuniStudyTask) => `${STUDY_PREFIX}${task.title.trim()}`;

type Card = {
  key: string;
  title: string;
  meta?: string;
  scheduled: boolean;
  sortKey: string;
  open: () => void;
};

export default function StudyPlanScreen() {
  useThemeVersion();
  const navigation = useNavigation();
  const bottomPadding = useTabBarContentBottomPadding();
  const scope = usePersonalImportScope();
  const scopeKey = scope ? personalImportStorageKey(scope) : '';
  const currentKey = useRef(scopeKey);
  currentKey.current = scopeKey;
  const { state: coursework, reload: reloadCoursework, accountId } = useNuniCoursework();
  const [view, setView] = useState<View_>('week');
  const [events, setEvents] = useState<{
    key: string;
    status: 'loading' | 'ready' | 'error';
    rows: PersonalImportRecord[];
    message?: string;
  } | null>(null);

  const loadEvents = useCallback(async () => {
    if (!scope) return;
    const key = personalImportStorageKey(scope);
    setEvents({ key, status: 'loading', rows: [] });
    try {
      const ledger = await loadPersonalImports(scope);
      if (currentKey.current !== key) return;
      setEvents({ key, status: 'ready', rows: ledger.records.filter((row) => row.kind === 'events') });
    } catch (error) {
      if (currentKey.current !== key) return;
      setEvents({
        key,
        status: 'error',
        rows: [],
        message: error instanceof Error ? error.message : '行程暫時讀不到',
      });
    }
  }, [scope]);

  useFocusEffect(
    useCallback(() => {
      void loadEvents();
    }, [loadEvents]),
  );

  const visibleEvents = events?.key === scopeKey ? events : null;
  const today = emptyPersonalEventDraft().date;
  const week = taipeiWeekRange(today);
  const inRange = useCallback(
    (date: string) => (view === 'week' ? date >= week.start && date <= week.end : date >= today),
    [view, week.start, week.end, today],
  );

  const studyEvents = useMemo(
    () =>
      (visibleEvents?.rows ?? [])
        .filter((row) => row.title.startsWith(STUDY_PREFIX) && !!row.date && inRange(row.date))
        .sort((a, b) => `${a.date} ${a.startTime || ''}`.localeCompare(`${b.date} ${b.startTime || ''}`)),
    [visibleEvents, inRange],
  );
  const weekStudyEvents = useMemo(
    () =>
      (visibleEvents?.rows ?? []).filter(
        (row) => row.title.startsWith(STUDY_PREFIX) && !!row.date && row.date >= week.start && row.date <= week.end,
      ),
    [visibleEvents, week.start, week.end],
  );
  const weekMinutes = weekStudyEvents.reduce((sum, row) => sum + studyMinutes(row), 0);

  const openTasks = coursework.status === 'ready'
    ? coursework.agenda.tasks.filter((task) => task.state === 'open' && !task.submittedAt)
    : [];

  const openEvent = (event: PersonalImportRecord) => {
    safeNavigate(navigation, 'PersonalCalendar', {
      eventId: event.id,
      eventScope: scope ? JSON.stringify(scope) : undefined,
    });
  };
  const openTask = (task: NuniStudyTask) => {
    safeNavigate(navigation, 'NuniWorkspace', {
      tab: 'courses',
      workspaceId: task.courseId,
      assignmentId: task.id,
      assistantAccountId: accountId,
    });
  };

  const cards: Card[] = [];
  const linkedEventIds = new Set<string>();
  for (const task of openTasks) {
    const linked = studyEvents.find((event) => event.title === studyTitleFor(task) && event.date! >= today);
    const due = task.dueAt ? taipeiParts(task.dueAt) : null;
    if (linked) {
      linkedEventIds.add(linked.id);
      const minutes = studyMinutes(linked);
      cards.push({
        key: `task-${task.courseId}-${task.id}`,
        title: `${task.courseTitle}・${task.title}`,
        meta: [`${relativeDay(linked.date!, today)} ${linked.startTime || ''}`.trim(), minutes ? `${minutes} 分鐘` : '']
          .filter(Boolean)
          .join('・'),
        scheduled: true,
        sortKey: `${linked.date} ${linked.startTime || ''}`,
        open: () => openEvent(linked),
      });
    } else if (due && inRange(due.date)) {
      cards.push({
        key: `task-${task.courseId}-${task.id}`,
        title: `${task.courseTitle}・${task.title}`,
        meta: dueLine(task),
        scheduled: false,
        sortKey: `${due.date} ${due.time}`,
        open: () => openTask(task),
      });
    }
  }
  for (const event of studyEvents) {
    if (linkedEventIds.has(event.id) || event.date! < today) continue;
    const minutes = studyMinutes(event);
    cards.push({
      key: `event-${event.id}`,
      title: event.title.slice(STUDY_PREFIX.length),
      meta: [`${relativeDay(event.date!, today)} ${event.startTime || ''}`.trim(), minutes ? `${minutes} 分鐘` : '']
        .filter(Boolean)
        .join('・'),
      scheduled: true,
      sortKey: `${event.date} ${event.startTime || ''}`,
      open: () => openEvent(event),
    });
  }
  cards.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  const todayStudy = weekStudyEvents
    .filter((event) => event.date === today)
    .sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''))[0];
  const openCalendar = () => {
    safeNavigate(navigation, 'PersonalCalendar');
  };

  const eventsLoading = !scope || !visibleEvents || visibleEvents.status === 'loading';
  const courseworkLoading = coursework.status === 'loading';

  let body: React.ReactNode;
  if (eventsLoading || (courseworkLoading && !cards.length)) {
    body = <StatePanel kind="loading" title="正在讀取讀書計畫…" variant="plain" />;
  } else if (visibleEvents?.status === 'error') {
    body = (
      <StatePanel
        kind="error"
        title="讀書計畫讀取失敗"
        message={visibleEvents.message}
        secondaryAction={{ label: '重試', onPress: () => void loadEvents() }}
      />
    );
  } else {
    body = (
      <>
        {view === 'week' && weekStudyEvents.length ? (
          <View
            accessible
            accessibilityLabel={[
              `本週安排 ${formatStudyDuration(weekMinutes)}`,
              todayStudy ? `今天先完成${todayStudy.title.slice(STUDY_PREFIX.length)}` : '',
            ].filter(Boolean).join('，')}
            style={styles().card}
          >
            <Text style={{ ...kitType.small, color: theme.colors.textSecondary }}>本週安排</Text>
            <Text style={{ ...kitType.heading, color: theme.colors.text }}>
              {formatStudyDuration(weekMinutes)}
            </Text>
            {todayStudy ? (
              <Text style={{ ...kitType.label, color: theme.colors.text }}>
                今天先完成{todayStudy.title.slice(STUDY_PREFIX.length)}
              </Text>
            ) : null}
          </View>
        ) : null}
        {!studyEvents.length ? (
          <StatePanel
            kind="empty"
            title={view === 'week' ? '本週還沒有讀書安排' : '還沒有讀書安排'}
            primaryAction={{ label: '安排讀書時間', onPress: openCalendar }}
          />
        ) : null}
        {coursework.status === 'error' ? (
          <StatePanel
            kind="error"
            title="作業期限暫時讀不到"
            message={coursework.message}
            secondaryAction={{ label: '重試', onPress: () => void reloadCoursework() }}
          />
        ) : null}
        {cards.length ? (
          <View style={{ gap: 12 }}>
            <SectionHeading title="待開始" />
            {cards.map((card) => (
              <TaskCard
                key={card.key}
                title={card.title}
                meta={card.meta}
                status={card.scheduled ? <StatusPill label="已排程" tone="success" /> : undefined}
                onPress={card.open}
                accessibilityHint={card.scheduled ? '開啟這段讀書行程' : '開啟作業'}
              />
            ))}
          </View>
        ) : null}
        {studyEvents.length ? (
          <ActionButton label="調整本週安排" variant="secondary" onPress={openCalendar} />
        ) : null}
      </>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 12,
        paddingBottom: bottomPadding,
        gap: 20,
      }}
    >
      <PageTitle title="讀書計畫" />
      <SegmentedTabs<View_>
        accessibilityLabel="讀書計畫範圍"
        tabs={[
          { id: 'week', label: '本週' },
          { id: 'all', label: '全部' },
        ]}
        selected={view}
        onSelect={setView}
      />
      {body}
    </ScrollView>
  );
}

function styles() {
  return {
    card: {
      gap: 4,
      padding: kitSize.cardPadding,
      borderRadius: kitSize.cardRadius,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
  };
}
