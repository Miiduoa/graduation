import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { PersonalImportRecord } from '@campus/shared';
import { nextClassCalendarOverlap } from '@campus/shared/src/classCalendarOverlap';
import { formatClock } from '@campus/shared/src/pickNextAction';
import { classDate } from '@campus/shared/src/timetable/classExceptions';
import { isCurrentPriorityTerm } from '@campus/shared/src/todayPriority';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';

type Props = {
  records: PersonalImportRecord[];
  schoolId: string;
  selectedTerm?: string;
  now: Date;
  onOpenEvent: (eventId: string) => void;
};

export function TodayClassCalendarOverlap({ records, schoolId, selectedTerm, now, onOpenEvent }: Props) {
  const styles = useThemeStyleSheet(createStyles);
  const next = useMemo(() => nextClassCalendarOverlap(records, records, schoolId, now), [records, schoolId, now]);
  if (!next) return null;
  const start = new Date(next.startAt);
  if (selectedTerm && (!isCurrentPriorityTerm(selectedTerm, now) || !isCurrentPriorityTerm(selectedTerm, start))) return null;
  const date = classDate(start);
  const heading = date === classDate(now) ? 'nuni 發現今天有行程重疊' : `nuni 發現 ${date} 有行程重疊`;
  const endDay = classDate(new Date(next.endAt)) === date ? '' : '隔日 ';

  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>{heading}</Text>
      <Text style={styles.body}>
        {formatClock(next.startAt)}–{endDay}{formatClock(next.endAt)}，你的「{next.eventTitle}」和「{next.classTitle}」上課時間重疊。
      </Text>
      <Text style={styles.source}>依據你的個人課表與本機行事曆</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`查看個人行程「${next.eventTitle}」`}
        onPress={() => {
          if (Date.now() < next.endAt) onOpenEvent(next.eventId);
        }}
        style={({ pressed }) => [styles.action, pressed && styles.pressed]}
      >
        <Text style={styles.actionText}>查看這筆行程</Text>
      </Pressable>
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  card: { padding: 16, gap: 6, backgroundColor: theme.colors.accentSoft, borderRadius: 14 },
  title: { color: theme.colors.text, fontSize: 17, fontWeight: '700' },
  body: { color: theme.colors.text, fontSize: 16, lineHeight: 23 },
  source: { color: theme.colors.textSecondary, fontSize: 13 },
  action: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  actionText: { color: theme.colors.accentStrong, fontWeight: '700', fontSize: 16 },
  pressed: { opacity: 0.7 },
});
