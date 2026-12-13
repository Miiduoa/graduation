import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { kitSize, kitType } from './tokens';

export type SummaryRowProps = {
  label: string;
  /** A value, a StatusPill or a Switch. Missing data should read 「—」, never sample data. */
  value: React.ReactNode;
  /** Value colour for errors / deadlines. */
  tone?: 'default' | 'danger' | 'warning' | 'brand';
  testID?: string;
};

/** Detail field — Summary row: label left (16/24), value right (14/22). */
export function SummaryRow({ label, value, tone = 'default', testID }: SummaryRowProps) {
  useThemeVersion();
  const valueColor =
    tone === 'danger'
      ? theme.colors.danger
      : tone === 'warning'
        ? theme.colors.warning
        : tone === 'brand'
          ? theme.colors.accent
          : theme.colors.textSecondary;
  const textValue = typeof value === 'string' || typeof value === 'number';
  return (
    <View
      testID={testID}
      accessible={textValue}
      accessibilityLabel={textValue ? `${label}：${value}` : undefined}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        columnGap: 16,
        rowGap: 4,
        minHeight: 26,
      }}
    >
      <Text style={{ ...kitType.label, fontWeight: '400', color: theme.colors.text }}>{label}</Text>
      {textValue ? (
        <Text
          style={{
            ...kitType.small,
            color: valueColor,
            textAlign: 'right',
            flexShrink: 1,
            fontVariant: ['tabular-nums'],
          }}
        >
          {value}
        </Text>
      ) : (
        <View style={{ flexShrink: 1, alignItems: 'flex-end' }}>{value}</View>
      )}
    </View>
  );
}

export type SummaryCardProps = {
  /** Heading 18/28 (optional). */
  title?: string;
  /** e.g. a StatusPill shown to the right of the title. */
  titleAccessory?: React.ReactNode;
  rows?: readonly SummaryRowProps[];
  /** Extra content (buttons, entry rows) below the rows. */
  children?: React.ReactNode;
  /** `soft` uses the soft green fill (heading / identity cards). */
  variant?: 'surface' | 'soft';
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

/** White card (radius 20, padding 20) with an optional heading and label/value rows. */
export function SummaryCard({
  title,
  titleAccessory,
  rows,
  children,
  variant = 'surface',
  testID,
  style,
}: SummaryCardProps) {
  useThemeVersion();
  return (
    <View
      testID={testID}
      style={[
        {
          gap: 12,
          padding: kitSize.cardPadding,
          borderRadius: kitSize.cardRadius,
          backgroundColor: variant === 'soft' ? theme.colors.accentSoft : theme.colors.surface,
          borderWidth: variant === 'soft' ? 0 : StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
        },
        style,
      ]}
    >
      {title || titleAccessory ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {title ? (
            <Text
              accessibilityRole="header"
              style={{ ...kitType.subheading, color: theme.colors.text, flex: 1 }}
            >
              {title}
            </Text>
          ) : null}
          {titleAccessory}
        </View>
      ) : null}
      {rows?.map((row) => (
        <SummaryRow key={row.label} {...row} />
      ))}
      {children}
    </View>
  );
}
