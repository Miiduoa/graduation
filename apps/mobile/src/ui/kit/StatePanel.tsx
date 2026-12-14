import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { ActionButton } from './ActionButton';
import { SummaryRow, type SummaryRowProps } from './Summary';
import { kitSize, kitType } from './tokens';

/**
 * loading / empty / error / unavailable (not enabled, no permission) are distinct.
 * `pending` is a write whose result the server has not confirmed yet — never success.
 * `done` is only for a confirmed server receipt.
 */
export type StatePanelKind = 'loading' | 'empty' | 'error' | 'unavailable' | 'pending' | 'done';

export type StatePanelAction = {
  label: string;
  onPress: () => void;
  accessibilityHint?: string;
};

export type StatePanelProps = {
  kind: StatePanelKind;
  /** Heading 18/28, e.g. 「目前沒有待完成的作業」「成績讀取失敗」. */
  title: string;
  /**
   * One line for an error message, a deadline or a place. Not an explanation
   * paragraph (DEVELOPMENT.md: secondary text is for errors, loading, deadlines, places, amounts).
   */
  message?: string;
  /** Summary rows such as 狀態 / 錯誤 / 讀取時間. */
  rows?: readonly SummaryRowProps[];
  primaryAction?: StatePanelAction;
  secondaryAction?: StatePanelAction;
  /** Extra entry rows below the actions. */
  children?: React.ReactNode;
  /** `card` (default) draws a white card; `plain` sits directly on the page. */
  variant?: 'card' | 'plain';
  testID?: string;
};

type IconName = React.ComponentProps<typeof Ionicons>['name'];

function kindVisual(kind: Exclude<StatePanelKind, 'loading'>): {
  icon: IconName;
  bg: string;
  fg: string;
} {
  const c = theme.colors;
  switch (kind) {
    case 'empty':
      return { icon: 'file-tray-outline', bg: c.surface2, fg: c.textSecondary };
    case 'error':
      return { icon: 'alert-circle-outline', bg: c.dangerSoft, fg: c.danger };
    case 'unavailable':
      return { icon: 'remove-circle-outline', bg: c.warningSoft, fg: c.warning };
    case 'pending':
      return { icon: 'help-circle-outline', bg: c.warningSoft, fg: c.warning };
    case 'done':
      return { icon: 'checkmark-circle-outline', bg: c.successSoft, fg: c.success };
  }
}

/** Generic state block: icon, title, one optional line, summary rows, 1–2 actions. */
export function StatePanel({
  kind,
  title,
  message,
  rows,
  primaryAction,
  secondaryAction,
  children,
  variant = 'card',
  testID,
}: StatePanelProps) {
  useThemeVersion();
  const reducedMotion = useReducedMotion();
  const card =
    variant === 'card'
      ? {
          padding: kitSize.cardPadding,
          borderRadius: kitSize.cardRadius,
          backgroundColor: theme.colors.surface,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
        }
      : null;

  if (kind === 'loading') {
    return (
      <View
        testID={testID}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={title}
        accessibilityState={{ busy: true }}
        style={[{ alignItems: 'center', gap: 12, paddingVertical: 24 }, card]}
      >
        {reducedMotion ? (
          <Ionicons name="time-outline" size={24} color={theme.colors.accent} />
        ) : (
          <ActivityIndicator color={theme.colors.accent} />
        )}
        <Text style={{ ...kitType.small, color: theme.colors.textSecondary }}>{title}</Text>
      </View>
    );
  }

  const visual = kindVisual(kind);
  return (
    <View
      testID={testID}
      accessibilityRole={kind === 'error' ? 'alert' : undefined}
      style={[{ gap: 16 }, card]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: visual.bg,
          }}
        >
          <Ionicons name={visual.icon} size={22} color={visual.fg} />
        </View>
        <Text
          accessibilityRole="header"
          style={{ ...kitType.subheading, color: theme.colors.text, flex: 1 }}
        >
          {title}
        </Text>
      </View>
      {message ? (
        <Text
          style={{
            ...kitType.small,
            color: kind === 'error' ? theme.colors.danger : theme.colors.textSecondary,
          }}
        >
          {message}
        </Text>
      ) : null}
      {rows?.length ? (
        <View style={{ gap: 8 }}>
          {rows.map((row) => (
            <SummaryRow key={row.label} {...row} />
          ))}
        </View>
      ) : null}
      {primaryAction || secondaryAction ? (
        <View style={{ gap: 12 }}>
          {primaryAction ? (
            <ActionButton
              variant="primary"
              label={primaryAction.label}
              onPress={primaryAction.onPress}
              accessibilityHint={primaryAction.accessibilityHint}
            />
          ) : null}
          {secondaryAction ? (
            <ActionButton
              variant="secondary"
              label={secondaryAction.label}
              onPress={secondaryAction.onPress}
              accessibilityHint={secondaryAction.accessibilityHint}
            />
          ) : null}
        </View>
      ) : null}
      {children}
    </View>
  );
}
