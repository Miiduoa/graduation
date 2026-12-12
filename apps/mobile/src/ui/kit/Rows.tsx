import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ActionPressable } from '../interactive/ActionPressable';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { kitSize, kitType } from './tokens';

export type TaskCardProps = {
  title: string;
  /** StatusPill on the right (待繳交, 待取餐, 未讀…). */
  status?: React.ReactNode;
  /** One meta line: course・deadline, place, amount. Data only. */
  meta?: string;
  onPress?: () => void;
  /** Full label incl. title, course, deadline and state. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
};

/** Task / notification card: title + right status pill + one meta line. */
export function TaskCard({
  title,
  status,
  meta,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  testID,
}: TaskCardProps) {
  useThemeVersion();
  return (
    <ActionPressable
      testID={testID}
      onPress={onPress}
      disabled={!onPress}
      pressScale={1}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel ?? [title, meta].filter(Boolean).join('，')}
      accessibilityHint={accessibilityHint}
      style={({ pressed }) => ({
        minHeight: kitSize.entryRow,
        gap: 4,
        paddingHorizontal: 16,
        paddingVertical: 14,
        borderRadius: kitSize.controlRadius,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <Text numberOfLines={2} style={{ ...kitType.label, color: theme.colors.text, flex: 1 }}>
          {title}
        </Text>
        {status}
      </View>
      {meta ? (
        <Text numberOfLines={1} style={{ ...kitType.small, color: theme.colors.textSecondary }}>
          {meta}
        </Text>
      ) : null}
    </ActionPressable>
  );
}

export type TimelineRowProps = {
  /** Time column, e.g. 「10:10」 or 「全天」. */
  time: string;
  title: string;
  /** Place and/or duration: 「主顧樓 306」「圖書館・60 分鐘」. */
  meta?: string;
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
};

/** Timeline / event row: 56px brand time column + white card with title and one meta line. */
export function TimelineRow({
  time,
  title,
  meta,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  testID,
}: TimelineRowProps) {
  useThemeVersion();
  return (
    <ActionPressable
      testID={testID}
      onPress={onPress}
      disabled={!onPress}
      pressScale={1}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel ?? [time, title, meta].filter(Boolean).join('，')}
      accessibilityHint={accessibilityHint}
      style={{ flexDirection: 'row', alignItems: 'stretch', gap: 12 }}
    >
      {({ pressed }) => (
        <>
          <Text
            style={{
              ...kitType.label,
              width: 56,
              paddingTop: 14,
              color: theme.colors.accent,
              fontVariant: ['tabular-nums'],
            }}
          >
            {time}
          </Text>
          <View
            style={{
              flex: 1,
              minHeight: kitSize.entryRow,
              gap: 2,
              paddingHorizontal: 16,
              paddingVertical: 12,
              borderRadius: kitSize.controlRadius,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.colors.border,
              backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface,
            }}
          >
            <Text numberOfLines={2} style={{ ...kitType.label, color: theme.colors.text }}>
              {title}
            </Text>
            {meta ? (
              <Text
                numberOfLines={1}
                style={{ ...kitType.small, color: theme.colors.textSecondary }}
              >
                {meta}
              </Text>
            ) : null}
          </View>
        </>
      )}
    </ActionPressable>
  );
}
