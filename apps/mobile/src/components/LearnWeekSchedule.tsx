import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { useOptionalSchedule, type ScheduleEvent } from '../state/schedule';
import { currentWeekDays, hasAnyScheduleEvent } from '../features/courseTimetable';
import { weekdayLabel } from '@campus/shared/src/courseScheduleMatch';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useHaptics } from '../ui/haptics';
import { SkeletonPulse } from '../ui/motion';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { StatePanel, TimelineRow, kitSize, kitType } from '../ui/kit';

type Props = {
  /** Opens the class: its course page when one maps, otherwise the full timetable. */
  onOpenClass: (event: ScheduleEvent) => void;
  onImportTimetable: () => void;
  /** Tests and previews pin the clock. */
  now?: Date;
};

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** 課表 segment of 課務 (M05): a week strip and the selected day's classes. */
export function LearnWeekSchedule({ onOpenClass, onImportTimetable, now: pinnedNow }: Props) {
  useThemeVersion();
  const haptics = useHaptics();
  const schedule = useOptionalSchedule();
  const [now, setNow] = useState(() => pinnedNow ?? new Date());
  useEffect(() => {
    if (pinnedNow) return;
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, [pinnedNow]);
  const days = useMemo(() => currentWeekDays(schedule?.schedule, now), [schedule?.schedule, now]);
  const todayIndex = days.findIndex((day) => sameDay(day.date, now));
  const [selected, setSelected] = useState<number | null>(null);
  const selectedIndex = selected ?? (todayIndex >= 0 ? todayIndex : 0);
  const hasEvents = hasAnyScheduleEvent(schedule?.schedule);

  if (schedule?.loading && !hasEvents) {
    return (
      <View
        testID="learn-week-skeleton"
        accessible
        accessibilityLabel="正在讀取課表"
        accessibilityState={{ busy: true }}
        style={{ gap: 16 }}
      >
        <SkeletonPulse style={{ gap: 16 }}>
          <View style={{ flexDirection: 'row', gap: 4 }}>
            {[0, 1, 2, 3, 4].map((index) => (
              <View
                key={index}
                style={{ flex: 1, height: 70, borderRadius: kitSize.controlRadius, backgroundColor: theme.colors.surface2 }}
              />
            ))}
          </View>
          {[0, 1].map((index) => (
            <View
              key={index}
              style={{ height: 82, borderRadius: kitSize.controlRadius, backgroundColor: theme.colors.surface2 }}
            />
          ))}
        </SkeletonPulse>
      </View>
    );
  }
  if (schedule?.error && !hasEvents) {
    return (
      <StatePanel
        kind="error"
        title="課表暫時無法讀取"
        primaryAction={{ label: '重新讀取', onPress: () => void schedule.refreshSchedule().catch(() => undefined) }}
        testID="learn-week-error"
      />
    );
  }
  if (!hasEvents) {
    return (
      <StatePanel
        kind="empty"
        title="尚未建立課表"
        primaryAction={{ label: '匯入課表', onPress: onImportTimetable }}
        testID="learn-week-empty"
      />
    );
  }

  const day = days[selectedIndex] ?? days[0];
  return (
    <View style={{ gap: 16 }} testID="learn-week">
      <View accessibilityRole="tablist" accessibilityLabel="選擇星期" style={{ flexDirection: 'row', gap: 4 }}>
        {days.map((item, index) => {
          const active = index === selectedIndex;
          const label =
            '星期' + weekdayLabel(item.dayOfWeek) + ' ' + (item.date.getMonth() + 1) + '/' + item.date.getDate() +
            '，' + (item.events.length ? item.events.length + ' 堂課' : '沒有課');
          return (
            <ActionPressable
              key={item.dayOfWeek}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: active }}
              pressScale={1}
              onPress={() => {
                if (active) return;
                haptics.selection();
                setSelected(index);
              }}
              style={({ pressed }) => ({
                flex: 1,
                minHeight: 70,
                alignItems: 'center',
                justifyContent: 'center',
                gap: 2,
                borderRadius: kitSize.controlRadius,
                backgroundColor: active
                  ? theme.colors.accent
                  : pressed
                    ? theme.colors.surface2
                    : theme.colors.surface,
              })}
            >
              <Text style={{ ...kitType.small, color: active ? theme.colors.onAccent : theme.colors.textSecondary }}>
                {weekdayLabel(item.dayOfWeek)}
              </Text>
              <Text
                style={{
                  ...kitType.subheading,
                  fontWeight: '700',
                  color: active ? theme.colors.onAccent : theme.colors.text,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {item.date.getDate()}
              </Text>
            </ActionPressable>
          );
        })}
      </View>
      {day && day.events.length ? (
        <View style={{ gap: 8 }}>
          {day.events.map((event) => (
            <TimelineRow
              key={event.id}
              time={event.startTime}
              title={event.title}
              meta={event.location?.trim() || undefined}
              onPress={() => onOpenClass(event)}
              accessibilityLabel={[event.startTime + '–' + event.endTime, event.title, event.location?.trim()]
                .filter(Boolean)
                .join('，')}
            />
          ))}
        </View>
      ) : (
        <Text style={{ ...kitType.label, color: theme.colors.textSecondary, paddingVertical: 12 }}>這天沒有課</Text>
      )}
    </View>
  );
}
