import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { REVIEW_CHECKBOX_LABEL } from '@campus/shared/src/confirmedWrite';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';
import { ActionButton } from './ActionButton';
import { SummaryCard, type SummaryRowProps } from './Summary';
import { kitSize, kitType } from './tokens';

export type ReviewPanelProps = {
  /** e.g. 確認發布校園公告 */
  title: string;
  rows: readonly SummaryRowProps[];
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** e.g. 發布公告 */
  submitLabel: string;
  onSubmit: () => void;
  onBack: () => void;
  busy?: boolean;
  /** Extra confirmation shown above the checkbox. */
  children?: React.ReactNode;
  testID?: string;
};

/**
 * Review step of a confirmed write: the values that will be written, a
 * 「我已核對內容」 checkbox, and a submit button disabled until it is checked.
 */
export function ReviewPanel({
  title,
  rows,
  checked,
  onCheckedChange,
  submitLabel,
  onSubmit,
  onBack,
  busy = false,
  children,
  testID,
}: ReviewPanelProps) {
  useThemeVersion();
  return (
    <SummaryCard title={title} rows={rows} testID={testID}>
      {children}
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked, disabled: busy }}
        accessibilityLabel={REVIEW_CHECKBOX_LABEL}
        disabled={busy}
        onPress={() => onCheckedChange(!checked)}
        style={styles.check}
        testID={testID ? `${testID}-check` : undefined}
      >
        <View
          style={[
            styles.box,
            {
              borderColor: checked ? theme.colors.accent : theme.colors.border,
              backgroundColor: checked ? theme.colors.accent : theme.colors.surface,
            },
          ]}
        >
          {checked ? <Ionicons name="checkmark" size={16} color={theme.colors.onAccent} /> : null}
        </View>
        <Text style={{ ...kitType.label, color: theme.colors.text }}>{REVIEW_CHECKBOX_LABEL}</Text>
      </Pressable>
      <View style={styles.actions}>
        <ActionButton
          label={submitLabel}
          onPress={onSubmit}
          disabled={!checked || busy}
          loading={busy}
          testID={testID ? `${testID}-submit` : undefined}
        />
        <ActionButton label="返回修改" variant="ghost" onPress={onBack} disabled={busy} />
      </View>
    </SummaryCard>
  );
}

const styles = StyleSheet.create({
  check: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: kitSize.touch,
  },
  box: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: { gap: 12 },
});
