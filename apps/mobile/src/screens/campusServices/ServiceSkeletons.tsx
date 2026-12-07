import React from 'react';
import { StyleSheet, Text, View, type DimensionValue } from 'react-native';
import { SkeletonPulse } from '../../ui/motion';
import { theme } from '../../ui/theme';
import { useThemeStyleSheet } from '../../ui/useThemeStyleSheet';

/**
 * Loading placeholders for the campus service and personal data screens
 * (bus, dining, library, lost & found, calendar, grades, credits, orders…).
 *
 * Each shape copies the loaded layout's geometry — AICard insets, radius and
 * padding, AIRow heights — so nothing jumps when the content arrives. The outer
 * view reports one busy status with a label; the bars are hidden from screen
 * readers by SkeletonPulse, which also stops pulsing with reduced motion.
 */

const LINE_WIDTHS: DimensionValue[] = ['72%', '56%', '64%', '48%', '68%', '52%'];
const TITLE_WIDTHS: DimensionValue[] = ['42%', '56%', '36%', '50%'];

export function SkeletonStatus({
  label,
  caption = false,
  testID,
  children,
}: {
  label: string;
  /** Also show the label as muted text above the placeholders. */
  caption?: boolean;
  testID?: string;
  children: React.ReactNode;
}) {
  const s = useThemeStyleSheet(createStyles);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
      testID={testID}
    >
      {caption ? (
        <Text accessible={false} style={s.caption}>
          {label}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

/**
 * Cards in the AICard shape: a title bar, a few body lines and, optionally, the
 * outline of one button. `inset` matches AICard's horizontal screen margin; pass
 * false when the parent already pads its content.
 */
export function CardListSkeleton({
  label,
  cards = 2,
  lines = 2,
  action = false,
  inset = true,
  caption = false,
  testID,
}: {
  label: string;
  cards?: number;
  lines?: number;
  action?: boolean;
  inset?: boolean;
  caption?: boolean;
  testID?: string;
}) {
  const s = useThemeStyleSheet(createStyles);
  return (
    <SkeletonStatus label={label} caption={caption} testID={testID}>
      <SkeletonPulse>
        {Array.from({ length: Math.max(1, cards) }, (_, index) => (
          <View key={index} style={[s.card, inset && s.cardInset]}>
            <View style={[s.bar, s.title, { width: TITLE_WIDTHS[index % TITLE_WIDTHS.length] }]} />
            {Array.from({ length: Math.max(0, lines) }, (_, line) => (
              <View
                key={line}
                style={[s.bar, s.line, { width: LINE_WIDTHS[(index + line) % LINE_WIDTHS.length] }]}
              />
            ))}
            {action ? <View style={s.button} /> : null}
          </View>
        ))}
      </SkeletonPulse>
    </SkeletonStatus>
  );
}

/**
 * Full-width rows in one grouped surface, like AISection + AIRow or a plain list:
 * title and detail lines, an optional leading square.
 */
export function RowsSkeleton({
  label,
  rows = 4,
  leading = false,
  grouped = true,
  inset = true,
  caption = false,
  testID,
}: {
  label: string;
  rows?: number;
  leading?: boolean;
  /** Inside one bordered surface (AISection) rather than bare rows. */
  grouped?: boolean;
  inset?: boolean;
  caption?: boolean;
  testID?: string;
}) {
  const s = useThemeStyleSheet(createStyles);
  return (
    <SkeletonStatus label={label} caption={caption} testID={testID}>
      <SkeletonPulse style={[grouped && s.group, inset && s.cardInset]}>
        {Array.from({ length: Math.max(1, rows) }, (_, index) => (
          <View key={index} style={[s.row, index > 0 && s.rowDivider]}>
            {leading ? <View style={s.leading} /> : null}
            <View style={s.rowCopy}>
              <View
                style={[s.bar, s.rowTitle, { width: TITLE_WIDTHS[index % TITLE_WIDTHS.length] }]}
              />
              <View
                style={[s.bar, s.rowDetail, { width: LINE_WIDTHS[index % LINE_WIDTHS.length] }]}
              />
            </View>
          </View>
        ))}
      </SkeletonPulse>
    </SkeletonStatus>
  );
}

/** A month grid: weekday header and five weeks of day cells. */
export function MonthGridSkeleton({ label, testID }: { label: string; testID?: string }) {
  const s = useThemeStyleSheet(createStyles);
  return (
    <SkeletonStatus label={label} testID={testID}>
      <SkeletonPulse style={s.grid}>
        <View style={s.gridRow}>
          {Array.from({ length: 7 }, (_, day) => (
            <View key={day} style={s.gridHead}>
              <View style={[s.bar, s.gridHeadBar]} />
            </View>
          ))}
        </View>
        {Array.from({ length: 5 }, (_, week) => (
          <View key={week} style={s.gridRow}>
            {Array.from({ length: 7 }, (_, day) => (
              <View key={day} style={s.gridCell}>
                <View style={[s.bar, s.gridDay]} />
              </View>
            ))}
          </View>
        ))}
      </SkeletonPulse>
    </SkeletonStatus>
  );
}

const createStyles = () =>
  StyleSheet.create({
    caption: {
      ...theme.typography.bodySmall,
      color: theme.colors.muted,
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingBottom: theme.space.sm,
    },
    card: {
      gap: theme.space.sm + 2,
      padding: 15,
      marginBottom: theme.space.sm,
      borderRadius: theme.radius.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    cardInset: { marginHorizontal: theme.layout.screenHorizontalPadding },
    bar: { borderRadius: theme.radius.xs, backgroundColor: theme.colors.skeleton },
    title: { height: theme.typography.h3.fontSize ?? 17, marginBottom: theme.space.xs },
    line: { height: 12 },
    button: {
      width: 132,
      height: 44,
      marginTop: theme.space.xs,
      borderRadius: theme.radius.sm,
      backgroundColor: theme.colors.skeleton,
    },
    group: {
      borderRadius: theme.radius.md,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
      overflow: 'hidden',
    },
    row: {
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.space.md - theme.space.xs,
      paddingHorizontal: 15,
      paddingVertical: 13,
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.separator,
    },
    leading: {
      width: 32,
      height: 32,
      borderRadius: theme.radius.sm,
      backgroundColor: theme.colors.skeleton,
    },
    rowCopy: { flex: 1, minWidth: 0, gap: theme.space.sm },
    rowTitle: { height: 14 },
    rowDetail: { height: 11 },
    grid: { gap: theme.space.xs },
    gridRow: { flexDirection: 'row' },
    gridHead: { flex: 1, alignItems: 'center', paddingVertical: theme.space.xs },
    gridHeadBar: { width: 16, height: 10 },
    gridCell: { flex: 1, aspectRatio: 1, alignItems: 'center', justifyContent: 'center' },
    gridDay: { width: 22, height: 14 },
  });
