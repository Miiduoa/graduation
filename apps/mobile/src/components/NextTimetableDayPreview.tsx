import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { classDate } from '@campus/shared/src/timetable/classExceptions';
import type { NextTimetableDay } from '@campus/shared/src/nextTimetableDay';
import { ClassroomMapButton } from './ClassroomMapButton';
import type { PersonalImportScope } from '../services/personalImports';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { safeNavigate } from '../utils/safeNavigate';

export function NextTimetableDayPreview({ day, scope }: {
  day: NextTimetableDay | null;
  scope: PersonalImportScope | null;
}) {
  const navigation = useNavigation();
  useThemeVersion();
  if (!day?.entries.length || !scope) return null;
  const first = day.entries.filter(entry => entry.startAt === day.entries[0].startAt);
  return (
    <View style={{ borderLeftWidth: 2, borderLeftColor: theme.colors.accent, paddingLeft: 12, gap: 4 }}>
      <Text accessibilityRole="header" style={{ ...theme.typography.h3, color: theme.colors.text }}>
        {day.dayLabel}的第一堂課
      </Text>
      {first.length > 1 ? <Text style={{ color: theme.colors.muted }}>{first.length} 堂同時開始</Text> : null}
      {first.map(entry => (
        <View key={JSON.stringify([entry.row.id, entry.originalDate, entry.startAt])}
          style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityHint="開啟個人課表，查看這次上課時段"
            onPress={() => safeNavigate(navigation, 'PersonalTimetable', {
              term: `${entry.row.academicYear}|${entry.row.semester}`, schoolId: scope.schoolId,
              date: classDate(new Date(entry.startAt)), originalDate: entry.originalDate,
              courseId: entry.row.id, startAt: entry.startAt, reminderScope: JSON.stringify(scope),
            })}
            style={({ pressed }) => ({ flexGrow: 1, flexShrink: 1, flexBasis: 175, minHeight: 48, justifyContent: 'center', opacity: pressed ? 0.65 : 1 })}
          >
            <Text style={{ ...theme.typography.body, color: theme.colors.accent, fontWeight: '600' }}>
              {entry.row.title}
            </Text>
            <Text style={{ ...theme.typography.bodySmall, color: theme.colors.textSecondary }}>
              {entry.startTime}–{classDate(new Date(entry.endAt)) !== day.date ? '隔日 ' : ''}{entry.endTime} · {entry.row.location?.trim() || '教室未填'}
            </Text>
          </Pressable>
          <ClassroomMapButton location={entry.row.location} scope={scope} />
        </View>
      ))}
    </View>
  );
}
