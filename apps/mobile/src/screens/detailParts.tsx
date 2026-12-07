/**
 * Small presentation parts shared by the course, coursework, staff and settings
 * sub-screens (docs/design/interface-v2-2026-12.md「共通規則」).
 *
 * - `LearnMore`: one sentence stays visible; the rest of an explanation expands in
 *   place. Honesty-critical sentences never go in here.
 * - `StatusLine`: a status with an icon and words, so colour is never the only
 *   signal. Errors are alerts; other changes are announced politely; fixed page
 *   text passes `live={false}`.
 * - `ExternalLinkButton`: a page that opens outside the app shows ↗, which screen
 *   readers do not read out.
 * - `CoursePageSkeleton`: the course sub-page shape (heading, meta line, grouped
 *   rows) so content arrives without a jump.
 */
import React, { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  Text,
  View,
  type DimensionValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { SkeletonPulse, useAnimateNextLayout } from '../ui/motion';
import { SkeletonStatus } from './campusServices/ServiceSkeletons';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';

export function LearnMore({
  topic,
  children,
  label = '了解更多',
  testID,
}: {
  /** Appended to the spoken name, e.g. 「了解更多：匯出檔案」. */
  topic: string;
  children: React.ReactNode;
  label?: string;
  testID?: string;
}) {
  useThemeVersion();
  const [open, setOpen] = useState(false);
  const animateNext = useAnimateNextLayout();
  const visibleLabel = open ? '收合說明' : label;
  return (
    <View style={{ gap: theme.space.xs }}>
      <ActionPressable
        testID={testID}
        accessibilityRole="button"
        // The spoken name starts with the visible words (WCAG 2.5.3).
        accessibilityLabel={`${visibleLabel}：${topic}`}
        accessibilityState={{ expanded: open }}
        pressScale={1}
        hitSlop={{ left: 8, right: 8 }}
        onPress={() => {
          animateNext();
          setOpen((value) => !value);
        }}
        style={({ pressed }) => ({
          alignSelf: 'flex-start',
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.space.xs,
          paddingHorizontal: theme.space.xs,
          marginHorizontal: -theme.space.xs,
          borderRadius: theme.radius.sm,
          backgroundColor: pressed ? theme.colors.surfaceInteractive : 'transparent',
        })}
      >
        <Ionicons
          name={open ? 'chevron-up' : 'information-circle-outline'}
          size={16}
          color={theme.colors.accent}
          accessible={false}
        />
        <Text
          accessible={false}
          style={{ ...theme.typography.footnote, fontWeight: '600', color: theme.colors.accent }}
        >
          {visibleLabel}
        </Text>
      </ActionPressable>
      {open ? <View style={{ gap: theme.space.sm }}>{children}</View> : null}
    </View>
  );
}

export type StatusTone = 'success' | 'danger' | 'warning' | 'muted' | 'progress';

const STATUS_ICONS: Record<StatusTone, React.ComponentProps<typeof Ionicons>['name']> = {
  success: 'checkmark-circle',
  danger: 'alert-circle',
  warning: 'help-circle',
  muted: 'information-circle-outline',
  progress: 'time-outline',
};

function toneColor(tone: StatusTone): string {
  switch (tone) {
    case 'success':
      return theme.colors.success;
    case 'danger':
      return theme.colors.danger;
    case 'warning':
      return theme.colors.warning;
    default:
      return theme.colors.muted;
  }
}

/** Plain text of a status, for the spoken announcement. */
function statusText(children: React.ReactNode): string {
  return React.Children.toArray(children)
    .filter((child) => typeof child === 'string' || typeof child === 'number')
    .join('');
}

export function StatusLine({
  tone,
  children,
  testID,
  style,
  live = true,
}: {
  tone: StatusTone;
  children: React.ReactNode;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  /**
   * A status that appears or changes because of something that just happened.
   * `false` for fixed page text (a consequence, a deadline label): it is read in
   * order, never announced.
   */
  live?: boolean;
}) {
  useThemeVersion();
  const color = toneColor(tone);
  const text = statusText(children);
  const announced = live && tone !== 'muted' && tone !== 'progress';
  useEffect(() => {
    // Android reads the live region; VoiceOver needs an explicit announcement, as
    // the blocking dialogs these lines replace used to give.
    if (!announced || !text || Platform.OS !== 'ios') return;
    AccessibilityInfo.announceForAccessibility?.(text);
  }, [announced, text]);
  return (
    <View
      testID={testID}
      style={[{ flexDirection: 'row', alignItems: 'flex-start', gap: theme.space.sm }, style]}
    >
      <Ionicons
        name={STATUS_ICONS[tone]}
        size={16}
        color={color}
        accessible={false}
        style={{ marginTop: 2 }}
      />
      <Text
        accessibilityRole={live && tone === 'danger' ? 'alert' : undefined}
        accessibilityLiveRegion={!live ? 'none' : tone === 'danger' ? 'assertive' : 'polite'}
        style={{
          ...theme.typography.bodySmall,
          flex: 1,
          color: tone === 'muted' || tone === 'progress' ? theme.colors.textSecondary : color,
        }}
      >
        {children}
      </Text>
    </View>
  );
}

export function ExternalLinkButton({
  label,
  onPress,
  disabled = false,
  variant = 'ghost',
  hint = '在瀏覽器開啟',
  testID,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  variant?: 'primary' | 'ghost';
  hint?: string;
  testID?: string;
}) {
  useThemeVersion();
  const primary = variant === 'primary';
  const fg = primary ? theme.colors.onAccent : theme.colors.text;
  return (
    <ActionPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={disabled ? { disabled: true } : undefined}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        alignSelf: 'flex-start',
        maxWidth: '100%',
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: theme.space.xs,
        paddingHorizontal: 18,
        paddingVertical: 12,
        borderRadius: theme.radius.sm,
        borderWidth: 1,
        borderColor: primary ? theme.colors.accent : theme.colors.border,
        backgroundColor: primary
          ? pressed
            ? theme.colors.accentHover
            : theme.colors.accent
          : pressed
            ? theme.colors.surface2
            : theme.colors.surface,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <Text
        accessible={false}
        style={{ ...theme.typography.callout, fontWeight: '600', color: fg, flexShrink: 1 }}
      >
        {label}
      </Text>
      <Text
        accessible={false}
        style={{ ...theme.typography.callout, fontWeight: '600', color: fg }}
      >
        ↗
      </Text>
    </ActionPressable>
  );
}

const ROW_TITLE_WIDTHS: DimensionValue[] = ['58%', '44%', '66%', '50%', '38%'];
const ROW_DETAIL_WIDTHS: DimensionValue[] = ['36%', '48%', '30%', '42%', '54%'];

/**
 * Loading shape for course sub-pages: a heading, its meta line and grouped rows,
 * inside the same horizontal padding as the loaded page. One busy status for
 * screen readers; the bars are decorative and stop pulsing with reduced motion.
 */
export function CoursePageSkeleton({
  label,
  groups = 2,
  rows = 3,
  heading = true,
  leading = true,
  testID,
}: {
  label: string;
  groups?: number;
  rows?: number;
  heading?: boolean;
  leading?: boolean;
  testID?: string;
}) {
  useThemeVersion();
  const bar = { borderRadius: theme.radius.xs, backgroundColor: theme.colors.surface2 };
  return (
    <SkeletonStatus label={label} testID={testID}>
      <SkeletonPulse
        style={{
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingTop: theme.space.md,
          gap: theme.space.md,
        }}
      >
        {heading ? (
          <View style={{ gap: theme.space.sm, paddingBottom: theme.space.sm }}>
            <View style={[bar, { height: 22, width: '62%' }]} />
            <View style={[bar, { height: 12, width: '40%' }]} />
          </View>
        ) : null}
        {Array.from({ length: Math.max(1, groups) }, (_, group) => (
          <View
            key={group}
            style={{
              borderRadius: theme.radius.lg,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface,
              overflow: 'hidden',
            }}
          >
            {Array.from({ length: Math.max(1, rows) }, (_, row) => (
              <View
                key={row}
                style={{
                  minHeight: 56,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: theme.space.md,
                  paddingHorizontal: 14,
                  paddingVertical: 12,
                  borderTopWidth: row === 0 ? 0 : StyleSheet.hairlineWidth,
                  borderTopColor: theme.colors.separator,
                }}
              >
                {leading ? (
                  <View style={[bar, { width: 38, height: 38, borderRadius: theme.radius.md }]} />
                ) : null}
                <View style={{ flex: 1, gap: theme.space.sm }}>
                  <View
                    style={[
                      bar,
                      {
                        height: 14,
                        width: ROW_TITLE_WIDTHS[(group + row) % ROW_TITLE_WIDTHS.length],
                      },
                    ]}
                  />
                  <View
                    style={[
                      bar,
                      {
                        height: 11,
                        width: ROW_DETAIL_WIDTHS[(group + row) % ROW_DETAIL_WIDTHS.length],
                      },
                    ]}
                  />
                </View>
              </View>
            ))}
          </View>
        ))}
      </SkeletonPulse>
    </SkeletonStatus>
  );
}
