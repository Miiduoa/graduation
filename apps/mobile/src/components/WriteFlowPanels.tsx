import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { WRITE_FLOW_COPY, writeFlowFailedTitle } from '@campus/shared/src/writeFlow';
import { ActionButton, StatePanel, StatusPill, SummaryCard, kitType } from '../ui/kit';
import type { SummaryRowProps } from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';

/**
 * Awaiting-confirmation step: summary rows, a 「我已核對內容」 checkbox that gates
 * the confirm button, and 「返回修改」.
 */
export function WriteConfirmPanel({
  title,
  rows,
  confirmLabel,
  onConfirm,
  onBack,
  busy = false,
  testID,
}: {
  title: string;
  rows: readonly SummaryRowProps[];
  confirmLabel: string;
  onConfirm: () => void;
  onBack: () => void;
  busy?: boolean;
  testID?: string;
}) {
  useThemeVersion();
  const [checked, setChecked] = useState(false);
  return (
    <View style={{ gap: 16 }} testID={testID}>
      <Text accessibilityRole="header" style={{ ...kitType.heading, color: theme.colors.text }}>
        {title}
      </Text>
      <SummaryCard rows={rows}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked }}
          accessibilityLabel={WRITE_FLOW_COPY.confirmCheck}
          onPress={() => setChecked((value) => !value)}
          style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12 }}
        >
          <Ionicons
            name={checked ? 'checkbox' : 'square-outline'}
            size={24}
            color={checked ? theme.colors.accent : theme.colors.textSecondary}
          />
          <Text style={{ ...kitType.label, color: theme.colors.text }}>
            {WRITE_FLOW_COPY.confirmCheck}
          </Text>
        </Pressable>
      </SummaryCard>
      <ActionButton
        label={confirmLabel}
        onPress={onConfirm}
        disabled={!checked || busy}
        loading={busy}
      />
      <ActionButton
        label={WRITE_FLOW_COPY.backToEdit}
        variant="ghost"
        onPress={onBack}
        disabled={busy}
      />
    </View>
  );
}

/** Server receipt (`done`), write failed (`failed`, draft kept) or no permission (`denied`). */
export function WriteResultPanel({
  phase,
  action,
  title,
  rows = [],
  deniedHint,
  onCheckStatus,
  onBack,
  doneAction,
  testID,
}: {
  phase: 'done' | 'failed' | 'denied';
  action: string;
  title?: string;
  rows?: readonly SummaryRowProps[];
  deniedHint?: string;
  onCheckStatus?: () => void;
  onBack?: () => void;
  doneAction?: { label: string; onPress: () => void };
  testID?: string;
}) {
  if (phase === 'done') {
    return (
      <StatePanel
        kind="done"
        title={title ?? action}
        rows={[
          ...rows,
          {
            label: WRITE_FLOW_COPY.statusLabel,
            value: <StatusPill status="done" label={title ?? action} />,
          },
        ]}
        primaryAction={doneAction}
        testID={testID}
      />
    );
  }
  if (phase === 'denied') {
    return (
      <StatePanel
        kind="unavailable"
        title={title ?? action}
        rows={[{ label: WRITE_FLOW_COPY.accessLabel, value: '未授權', tone: 'danger' }]}
        primaryAction={
          onCheckStatus
            ? {
                label: WRITE_FLOW_COPY.recheckPermission,
                onPress: onCheckStatus,
                accessibilityHint: deniedHint,
              }
            : undefined
        }
        secondaryAction={onBack ? { label: '返回', onPress: onBack } : undefined}
        testID={testID}
      />
    );
  }
  return (
    <StatePanel
      kind="error"
      title={writeFlowFailedTitle(action)}
      rows={[
        ...rows,
        { label: WRITE_FLOW_COPY.statusLabel, value: WRITE_FLOW_COPY.failedStatus, tone: 'danger' },
      ]}
      primaryAction={
        onBack ? { label: WRITE_FLOW_COPY.backToEdit, onPress: onBack } : undefined
      }
      secondaryAction={
        onCheckStatus ? { label: WRITE_FLOW_COPY.checkStatus, onPress: onCheckStatus } : undefined
      }
      testID={testID}
    />
  );
}
