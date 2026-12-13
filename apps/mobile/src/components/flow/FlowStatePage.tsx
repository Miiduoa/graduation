/**
 * One write-flow state as a page: title 30/40, a summary card (label/value rows,
 * optional status pill), one optional message line (error, deadline, place, amount)
 * and a fixed footer with up to two actions. Used by the r2-04 state variants
 * (轉讓中、回覆待核對、未完成、已完成…). Explanations go to `accessibilityHint`.
 */
import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  ActionButton,
  ActionFooter,
  PageTitle,
  StatusPill,
  SummaryCard,
  kitType,
  type ActionButtonVariant,
  type StatusPillStatus,
  type SummaryRowProps,
} from '../../ui/kit';
import { theme } from '../../ui/theme';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';

export type FlowStateAction = {
  label: string;
  onPress: () => void;
  variant?: ActionButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  accessibilityHint?: string;
  testID?: string;
};

export type FlowStatePageProps = {
  title: string;
  /** Status shown beside the card title (待確認 is never success). */
  status?: { status: StatusPillStatus; label?: string };
  cardTitle?: string;
  rows?: readonly SummaryRowProps[];
  /** One line only; `error` renders as an alert in danger colour. */
  message?: string;
  messageTone?: 'error' | 'default';
  /** Screen-reader explanation for the state (Figma helper line). */
  accessibilityHint?: string;
  primary?: FlowStateAction;
  secondary?: FlowStateAction;
  /** Optional third action (e.g. 取消) shown after the pair. */
  tertiary?: FlowStateAction;
  children?: React.ReactNode;
  /** Render the footer inline (inside a parent ScrollView) instead of fixed. */
  inline?: boolean;
  testID?: string;
};

function Action({ action, fallback }: { action: FlowStateAction; fallback: ActionButtonVariant }) {
  return (
    <ActionButton
      label={action.label}
      onPress={action.onPress}
      variant={action.variant ?? fallback}
      disabled={action.disabled}
      loading={action.loading}
      accessibilityHint={action.accessibilityHint}
      testID={action.testID}
    />
  );
}

export function FlowStatePage({
  title,
  status,
  cardTitle,
  rows,
  message,
  messageTone = 'default',
  accessibilityHint,
  primary,
  secondary,
  tertiary,
  children,
  inline = false,
  testID,
}: FlowStatePageProps) {
  useThemeVersion();
  const body = (
    <View style={{ gap: 16 }}>
      <View accessible accessibilityRole="header" accessibilityLabel={title} accessibilityHint={accessibilityHint}>
        <PageTitle title={title} />
      </View>
      {rows?.length || status || cardTitle ? (
        <SummaryCard
          title={cardTitle}
          titleAccessory={status ? <StatusPill status={status.status} label={status.label} /> : undefined}
          rows={rows ? [...rows] : undefined}
        />
      ) : null}
      {message ? (
        <Text
          accessibilityRole={messageTone === 'error' ? 'alert' : undefined}
          style={{
            ...kitType.small,
            color: messageTone === 'error' ? theme.colors.danger : theme.colors.text,
          }}
        >
          {message}
        </Text>
      ) : null}
      {children}
    </View>
  );
  const actions =
    primary || secondary || tertiary ? (
      <>
        {secondary ? <Action action={secondary} fallback="ghost" /> : null}
        {primary ? <Action action={primary} fallback="primary" /> : null}
        {tertiary ? <Action action={tertiary} fallback="ghost" /> : null}
      </>
    ) : null;

  if (inline) {
    return (
      <View testID={testID} style={{ gap: 16 }}>
        {body}
        {actions ? <View style={{ gap: 12 }}>{actions}</View> : null}
      </View>
    );
  }

  return (
    <View testID={testID} style={{ flex: 1, backgroundColor: theme.colors.bg }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: theme.layout.screenHorizontalPadding, gap: 16 }}
        keyboardShouldPersistTaps="handled"
      >
        {body}
      </ScrollView>
      {actions ? (
        <ActionFooter row={Boolean(primary && secondary && !tertiary)}>{actions}</ActionFooter>
      ) : null}
    </View>
  );
}
