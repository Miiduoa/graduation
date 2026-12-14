import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { normalizeCampusClassroomQuery } from '@campus/shared/src/campusClassroomLookup';
import { taipeiDayKey, taipeiParts } from '@campus/shared/src/taipeiTime';
import { todayCourseWorkNavigateTarget } from '../hooks/timetableClassroomNav';
import { useTodayTimetableData } from '../hooks/useTodayTimetableData';
import { todayClassTimeLabels } from '../utils/scheduleDisplayDays';
import { safeNavigate } from '../utils/safeNavigate';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { ClassroomMapButton } from './ClassroomMapButton';
import { NextTimetableDayPreview } from './NextTimetableDayPreview';
import { ServiceSection } from './ServiceSection';
import { useEffectiveFontScale } from '../ui/useEffectiveFontScale';

const DAYS = ['一', '二', '三', '四', '五', '六', '日'];
const DAY_MS = 86_400_000;

/** Use the date at school, including when a phone is set to a different time zone. */
export function studyWeek(now: Date) {
  const { year, month, day } = taipeiParts(now)!;
  const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
  const monday = now.getTime() - weekday * DAY_MS;
  return DAYS.slice(0, weekday >= 5 ? 7 : 5).map((label, index) => {
    const date = new Date(monday + index * DAY_MS);
    const parts = taipeiParts(date)!;
    return {
      label,
      date,
      key: taipeiDayKey(date)!,
      day: parts.day,
      month: parts.month,
      today: index === weekday,
    };
  });
}

export function StudyTimetable({ now }: { now: Date }) {
  const navigation = useNavigation();
  const s = useThemeStyleSheet(createStyles);
  const { width } = useWindowDimensions();
  const fontScale = useEffectiveFontScale();
  const days = studyWeek(now);
  const [selected, setSelected] = useState<string>();
  const choice = days.find((day) => day.key === selected) ?? days.find((day) => day.today)!;
  const { classes, nextDay, status, termKey, unplacedCount, scope, refreshing, retry } =
    useTodayTimetableData(choice.date);
  const [showGrades, setShowGrades] = useState(false);
  const grades = [
    {
      label: '成績',
      icon: 'ribbon-outline' as const,
      onPress: () => safeNavigate(navigation, 'Grades'),
    },
    {
      label: '學分規劃',
      icon: 'school-outline' as const,
      onPress: () => safeNavigate(navigation, 'CreditAuditStack'),
    },
  ];

  return (
    <View style={s.content}>
      <View style={s.week} accessibilityLabel="選擇上課日期">
        {days.map((item) => {
          const active = item.key === choice.key;
          return (
            <ActionPressable
              key={item.key}
              accessibilityRole="button"
              accessibilityLabel={item.month + ' 月 ' + item.day + ' 日，星期' + item.label}
              accessibilityState={{ selected: active }}
              onPress={() => setSelected(item.key)}
              style={({ pressed }) => [s.day, active && s.active, pressed && s.pressed]}
            >
              <Text style={[s.weekday, active && s.selected]}>{item.label}</Text>
              <Text style={[s.dayNumber, active && s.selected]}>{item.day}</Text>
            </ActionPressable>
          );
        })}
      </View>
      {status === 'loading' ? (
        <ActivityIndicator accessibilityLabel="正在讀取課表" color={theme.colors.accent} />
      ) : status === 'error' ? (
        <View accessibilityRole="alert" style={s.card}>
          <Text style={s.error}>暫時無法讀取課表。</Text>
          <ActionPressable accessibilityRole="button" onPress={() => void retry()} style={s.retry}>
            <Text style={s.time}>重新讀取課表</Text>
          </ActionPressable>
        </View>
      ) : status === 'empty' ? (
        <Text style={s.scheduleState} accessibilityLiveRegion="polite">尚未建立個人課表，可從下方匯入。</Text>
      ) : (
        <>
          {classes.map((item) => {
            const range = todayClassTimeLabels(item, choice.date);
            const course = todayCourseWorkNavigateTarget(item.courseWorkNav);
            return (
              <View key={item.id} style={[s.row, (fontScale > 1.4 || width < 330) && s.stacked]}>
                <Text style={s.time}>{range.start}</Text>
                <View style={s.card}>
                  <ActionPressable
                    accessibilityRole="button"
                    accessibilityLabel={[
                      item.title,
                      range.start + ' 至 ' + range.end,
                      item.location,
                    ]
                      .filter(Boolean)
                      .join('，')}
                    onPress={() => safeNavigate(navigation, course.screen, course.params)}
                    style={({ pressed }) => [s.course, pressed && s.pressed]}
                  >
                    <Text style={s.title}>{item.title}</Text>
                    <Text style={s.location}>{item.location.trim() || '教室未填'}</Text>
                  </ActionPressable>
                  {!refreshing && scope && normalizeCampusClassroomQuery(item.location) ? (
                    <ClassroomMapButton location={item.location} scope={scope} />
                  ) : null}
                </View>
              </View>
            );
          })}
          {!classes.length && !unplacedCount ? (
            <>
              <Text style={s.scheduleState} accessibilityLiveRegion="polite">這一天沒有排課。</Text>
              <NextTimetableDayPreview day={nextDay} scope={scope} />
            </>
          ) : null}
          {unplacedCount > 0 && (
            <Text style={s.scheduleState} accessibilityLiveRegion="polite">部分課程還沒有上課時間，可到完整課表核對。</Text>
          )}
        </>
      )}
      <ServiceSection
        items={[
          {
            label: '行事曆',
            icon: 'calendar-outline',
            onPress: () => safeNavigate(navigation, 'Calendar'),
          },
          {
            label: '成績與學分',
            icon: 'school-outline',
            expanded: showGrades,
            onPress: () => setShowGrades(!showGrades),
          },
          ...(showGrades ? grades : []),
          {
            label: '匯入課表',
            icon: 'download-outline',
            onPress: () => safeNavigate(navigation, 'PersonalImport', { kind: 'timetable' }),
          },
          {
            label: '完整課表',
            icon: 'grid-outline',
            onPress: () =>
              safeNavigate(navigation, 'PersonalTimetable', { date: choice.key, term: termKey }),
          },
        ]}
      />
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    content: { paddingHorizontal: 20, gap: 16 },
    week: { flexDirection: 'row', gap: 5, flexWrap: 'wrap' },
    day: {
      minWidth: 44,
      flex: 1,
      minHeight: 70,
      paddingVertical: 8,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      borderRadius: 20,
      backgroundColor: theme.colors.surface,
    },
    weekday: { color: theme.colors.textSecondary, fontSize: 14, lineHeight: 20 },
    dayNumber: { color: theme.colors.text, fontSize: 18, lineHeight: 24, fontWeight: '600' },
    active: { backgroundColor: theme.colors.accent },
    selected: { color: theme.colors.onAccent },
    pressed: { opacity: 0.75 },
    row: { flexDirection: 'row', gap: 12 },
    stacked: { flexDirection: 'column', gap: 4 },
    time: {
      color: theme.colors.accent,
      fontSize: 16,
      lineHeight: 24,
      minWidth: 60,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    card: {
      flexGrow: 1,
      flexShrink: 1,
      padding: 16,
      gap: 8,
      backgroundColor: theme.colors.surface,
      borderRadius: 20,
    },
    course: { gap: 6, minHeight: 48 },
    title: { color: theme.colors.text, fontSize: 16, lineHeight: 24, fontWeight: '600' },
    error: { color: theme.colors.danger, fontSize: 16, lineHeight: 24 },
    location: { color: theme.colors.textSecondary, fontSize: 15, lineHeight: 22 },
    scheduleState: { color: theme.colors.text, fontSize: 16, lineHeight: 24, paddingVertical: 12 },
    retry: { minHeight: 44, justifyContent: 'center' },
  });
