import React from 'react';
import { Text, View } from 'react-native';
import { AIButton } from './aiFirst';
import { theme } from './theme';
import { useThemeVersion } from './useThemeStyleSheet';

/**
 * One block for a read, write or access state: loading, empty, failed, not-enabled,
 * permission-denied, awaiting-confirmation, write-failed, unknown result and receipt.
 * `done` is only for a server receipt; `unknown` reads 待確認 and is never success.
 * `message` is one line (error, deadline, place or amount); facts go in `rows`.
 */
export type StateCardKind =
  | 'info'
  | 'loading'
  | 'confirm'
  | 'pending'
  | 'done'
  | 'error'
  | 'unknown'
  | 'denied'
  | 'unavailable';

export type StateCardAction = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  accessibilityHint?: string;
};

const PILL: Partial<
  Record<
    StateCardKind,
    { label: string; tone: 'success' | 'danger' | 'warning' | 'brand' | 'neutral' }
  >
> = {
  pending: { label: '處理中', tone: 'brand' },
  done: { label: '已完成', tone: 'success' },
  error: { label: '未完成', tone: 'danger' },
  unknown: { label: '待確認', tone: 'warning' },
  denied: { label: '無權限', tone: 'warning' },
  unavailable: { label: '尚未開放', tone: 'neutral' },
};

function toneColors(tone: 'success' | 'danger' | 'warning' | 'brand' | 'neutral') {
  const c = theme.colors;
  switch (tone) {
    case 'success':
      return { bg: c.successSoft, fg: c.success };
    case 'danger':
      return { bg: c.dangerSoft, fg: c.danger };
    case 'warning':
      return { bg: c.warningSoft, fg: c.warning };
    case 'brand':
      return { bg: c.accentSoft, fg: c.accent };
    default:
      return { bg: c.surface2, fg: c.muted };
  }
}

export function StateCard({
  kind = 'info',
  title,
  status,
  message,
  rows = [],
  children,
  primary,
  secondary,
  testID,
}: {
  kind?: StateCardKind;
  title: string;
  /** Overrides the pill label; the tone still follows `kind`. */
  status?: string;
  message?: string;
  rows?: [string, string][];
  children?: React.ReactNode;
  primary?: StateCardAction;
  secondary?: StateCardAction;
  testID?: string;
}) {
  useThemeVersion();
  const pill = PILL[kind];
  const colors = pill ? toneColors(pill.tone) : null;
  const role = kind === 'error' ? 'alert' : kind === 'loading' ? 'progressbar' : undefined;
  return (
    <View
      testID={testID}
      accessibilityRole={role}
      accessibilityState={kind === 'loading' || kind === 'pending' ? { busy: true } : undefined}
      style={{
        backgroundColor: theme.colors.surface,
        borderRadius: 20,
        padding: 20,
        gap: 16,
      }}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
        <Text
          accessibilityRole="header"
          style={{
            flexShrink: 1,
            fontSize: 22,
            lineHeight: 30,
            fontWeight: '700',
            color: theme.colors.text,
          }}
        >
          {title}
        </Text>
        {pill && colors ? (
          <View
            accessible
            accessibilityLabel={status ?? pill.label}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              minHeight: 30,
              paddingHorizontal: 12,
              borderRadius: 15,
              backgroundColor: colors.bg,
            }}
          >
            {/* Glyph drawn with views: icon fonts are not loaded in every host (tests, widgets). */}
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{
                width: 14,
                height: 14,
                borderRadius: 7,
                borderWidth: 2,
                borderColor: colors.fg,
                backgroundColor: kind === 'done' ? colors.fg : 'transparent',
              }}
            />
            <Text style={{ fontSize: 14, lineHeight: 22, fontWeight: '500', color: colors.fg }}>
              {status ?? pill.label}
            </Text>
          </View>
        ) : null}
      </View>
      {message ? (
        <Text
          style={{
            fontSize: 14,
            lineHeight: 22,
            color: kind === 'error' ? theme.colors.danger : theme.colors.textSecondary,
          }}
        >
          {message}
        </Text>
      ) : null}
      {rows.map(([label, value], index) => (
        <View
          key={label}
          accessible
          accessibilityLabel={`${label}：${value}`}
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            gap: 12,
            paddingTop: index ? 12 : 0,
            borderTopWidth: index ? 1 : 0,
            borderTopColor: theme.colors.separator,
          }}
        >
          <Text
            style={{ fontSize: 16, lineHeight: 24, fontWeight: '500', color: theme.colors.text }}
          >
            {label}
          </Text>
          <Text
            style={{
              flexShrink: 1,
              textAlign: 'right',
              fontSize: 14,
              lineHeight: 22,
              color: theme.colors.textSecondary,
            }}
          >
            {value}
          </Text>
        </View>
      ))}
      {children}
      {primary ? (
        <AIButton
          label={primary.label}
          onPress={primary.onPress}
          disabled={primary.disabled}
          accessibilityHint={primary.accessibilityHint}
          size="lg"
        />
      ) : null}
      {secondary ? (
        <AIButton
          label={secondary.label}
          variant="ghost"
          onPress={secondary.onPress}
          disabled={secondary.disabled}
          accessibilityHint={secondary.accessibilityHint}
          size="lg"
        />
      ) : null}
    </View>
  );
}
