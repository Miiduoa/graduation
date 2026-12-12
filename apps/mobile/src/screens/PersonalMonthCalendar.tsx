import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { buildMonthCalendar, MONTH_WEEKDAYS, type PersonalImportRecord } from '@campus/shared';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { kitSize, kitType } from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';

/** 「2026-12-11」→「12 月 11 日」 */
export function calendarDayLabel(date: string): string {
  const [, month, day] = date.split('-');
  return `${Number(month)} 月 ${Number(day)} 日`;
}

/**
 * Month grid (Figma M20): weekday row, 40px date cells in a white card.
 * Selected date = brand fill, today = brand ring, dates with events get a dot.
 * Event titles are listed below the grid by the screen, not inside cells.
 */
export function PersonalMonthCalendar({
  records,
  month,
  selectedDate,
  today,
  onDate,
}: {
  records: readonly PersonalImportRecord[];
  month: string;
  selectedDate: string;
  /** Today's date (YYYY-MM-DD) for the outline ring. */
  today?: string;
  onDate: (date: string) => void;
  /** Kept for callers of the earlier grid; events now open from the list below. */
  onEdit?: (event: PersonalImportRecord) => void;
  disabled?: boolean;
}) {
  useThemeVersion();
  const cells = useMemo(() => buildMonthCalendar(records, month), [records, month]);
  const weeks = Math.ceil(cells.length / 7);
  return (
    <View
      accessibilityLabel={`${Number(month.slice(0, 4))} 年 ${Number(month.slice(5, 7))} 月，週日起始`}
      style={{
        padding: 12,
        borderRadius: kitSize.controlRadius,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface,
      }}
    >
      <View style={{ flexDirection: 'row' }} importantForAccessibility="no-hide-descendants">
        {MONTH_WEEKDAYS.map((day) => (
          <Text
            key={day}
            accessibilityElementsHidden
            style={{
              ...kitType.tiny,
              flex: 1,
              height: 22,
              textAlign: 'center',
              color: theme.colors.textSecondary,
            }}
          >
            {day}
          </Text>
        ))}
      </View>
      {Array.from({ length: weeks }, (_, week) => (
        <View key={week} style={{ flexDirection: 'row' }}>
          {Array.from({ length: 7 }, (_, index) => {
            const day = cells[week * 7 + index];
            if (!day) return <View key={`blank-${week}-${index}`} style={{ flex: 1, height: 40 }} />;
            const selected = day.date === selectedDate;
            const isToday = day.date === today;
            const count = day.events.length;
            return (
              <ActionPressable
                key={day.date}
                pressScale={1}
                accessibilityRole="button"
                accessibilityLabel={`${calendarDayLabel(day.date)}，${count} 筆行程`}
                accessibilityState={{ selected }}
                onPress={() => onDate(day.date)}
                style={{ flex: 1, height: 44, alignItems: 'center', justifyContent: 'center' }}
              >
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: selected ? theme.colors.accent : 'transparent',
                    borderWidth: isToday && !selected ? 1.5 : 0,
                    borderColor: theme.colors.accent,
                  }}
                >
                  <Text
                    style={{
                      ...kitType.small,
                      fontWeight: selected || isToday ? '700' : '400',
                      color: selected ? theme.colors.onAccent : theme.colors.text,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {Number(day.date.slice(-2))}
                  </Text>
                  {count ? (
                    <View
                      style={{
                        position: 'absolute',
                        bottom: 3,
                        width: 4,
                        height: 4,
                        borderRadius: 2,
                        backgroundColor: selected ? theme.colors.onAccent : theme.colors.accent,
                      }}
                    />
                  ) : null}
                </View>
              </ActionPressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}
