/**
 * Edit → confirm → receipt / write-failed / denied for teacher and officer writes
 * (Figma 「確認…」「…已完成」「…未完成」). `done` only after a server answer.
 */
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import {
  ActionButton,
  StatePanel,
  StatusPill,
  SummaryCard,
  kitType,
  type SummaryRowProps,
} from '../ui/kit';

export type WriteOutcome =
  | { kind: 'done'; rows?: readonly SummaryRowProps[] }
  /** `uncertain`: no server answer (network / 5xx); the write may or may not have landed. */
  | { kind: 'failed'; message?: string; uncertain?: boolean }
  | { kind: 'denied' };

export const WRITE_FAILED_STATUS = '資料未確認儲存，已保留本次填寫內容。';
export const WRITE_FAILED_LINE = '這次變更未完成，請核對內容與目前狀態。';
export const WRITE_UNCERTAIN_TITLE = '尚未確認處理結果';
export const WRITE_UNCERTAIN_STATUS = '尚未收到伺服器回覆，已保留本次填寫內容。';
export const WRITE_UNCERTAIN_LINE = '請先查詢目前狀態，再決定是否重試。';

/** No server answer: a network error or a 408 / 5xx. Such a write may still have landed. */
export function isUncertainFailure(failure: unknown): boolean {
  if (!failure || typeof failure !== 'object') return true;
  const status = (failure as { status?: unknown }).status;
  if (typeof status !== 'number' || status === 0) return true;
  return status === 408 || status >= 500;
}

export function isPermissionFailure(failure: unknown): boolean {
  if (!failure || typeof failure !== 'object') return false;
  const record = failure as { status?: unknown; code?: unknown };
  return (
    record.status === 403 ||
    record.code === 'PERMISSION_DENIED' ||
    record.code === 'permission-denied' ||
    record.code === 'functions/permission-denied' ||
    record.code === '42501'
  );
}

export function CheckRow({
  label,
  checked,
  onChange,
  disabled,
  testID,
}: {
  label: string;
  checked: boolean;
  onChange(next: boolean): void;
  disabled?: boolean;
  testID?: string;
}) {
  useThemeVersion();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled: !!disabled }}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      testID={testID}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}
    >
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 6,
          borderWidth: 2,
          borderColor: checked ? theme.colors.accent : theme.colors.border,
          backgroundColor: checked ? theme.colors.accent : theme.colors.surface,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {checked ? <Ionicons name="checkmark" size={16} color={theme.colors.onAccent} /> : null}
      </View>
      <Text style={{ ...kitType.label, color: theme.colors.text, flex: 1 }}>{label}</Text>
    </Pressable>
  );
}

export function WriteConfirmPanel({
  title,
  rows,
  confirmLabel,
  onConfirm,
  onBack,
  busy,
  children,
  confirmHint,
  testID = 'write-confirm',
}: {
  title: string;
  rows: readonly SummaryRowProps[];
  confirmLabel: string;
  onConfirm(): void;
  onBack(): void;
  busy?: boolean;
  children?: React.ReactNode;
  /** Scope read with the confirm button (accessibilityHint). */
  confirmHint?: string;
  testID?: string;
}) {
  const [checked, setChecked] = useState(false);
  return (
    <View style={{ gap: 16 }} testID={testID}>
      <SummaryCard title={title} rows={rows}>
        {children}
        <CheckRow
          label="我已核對內容"
          checked={checked}
          onChange={setChecked}
          disabled={busy}
          testID={`${testID}-check`}
        />
      </SummaryCard>
      <ActionButton
        label={confirmLabel}
        onPress={onConfirm}
        disabled={!checked || busy}
        loading={busy}
        accessibilityHint={confirmHint}
        testID={`${testID}-submit`}
      />
      <ActionButton label="返回修改" variant="ghost" onPress={onBack} disabled={busy} />
    </View>
  );
}

export function WriteResultPanel({
  outcome,
  doneTitle,
  failedTitle,
  uncertainTitle = WRITE_UNCERTAIN_TITLE,
  deniedTitle = '沒有這項操作的權限',
  rows,
  onBack,
  onCheck,
  onDone,
  onRecord,
}: {
  outcome: WriteOutcome;
  doneTitle: string;
  failedTitle: string;
  /** Title when the server did not answer; defaults to 尚未確認處理結果. */
  uncertainTitle?: string;
  deniedTitle?: string;
  rows: readonly SummaryRowProps[];
  onBack(): void;
  onCheck?(): void;
  /** 返回工作台 */
  onDone?(): void;
  /** 查看紀錄 */
  onRecord?(): void;
}) {
  if (outcome.kind === 'done') {
    return (
      <View style={{ gap: 16 }} testID="write-done" accessibilityLiveRegion="polite">
        <SummaryCard
          title={doneTitle}
          titleAccessory={<StatusPill status="done" label="已確認" />}
          rows={[...rows, ...(outcome.rows ?? []), { label: '處理狀態', value: doneTitle }]}
        />
        {onDone ? <ActionButton label="返回工作台" onPress={onDone} /> : null}
        {onRecord ? <ActionButton label="查看紀錄" variant="ghost" onPress={onRecord} /> : null}
      </View>
    );
  }
  if (outcome.kind === 'denied') {
    return (
      <StatePanel
        kind="unavailable"
        title={deniedTitle}
        rows={rows}
        primaryAction={{
          label: '返回',
          onPress: onBack,
          accessibilityHint: '目前帳號沒有這項操作的權限，內容沒有寫入',
        }}
        testID="write-denied"
      />
    );
  }
  const uncertain = !!outcome.uncertain;
  return (
    <StatePanel
      kind={uncertain ? 'pending' : 'error'}
      title={uncertain ? uncertainTitle : failedTitle}
      message={outcome.message || (uncertain ? WRITE_UNCERTAIN_LINE : WRITE_FAILED_LINE)}
      rows={[
        ...rows,
        uncertain
          ? { label: '處理狀態', value: WRITE_UNCERTAIN_STATUS, tone: 'warning' as const }
          : { label: '處理狀態', value: WRITE_FAILED_STATUS, tone: 'danger' as const },
      ]}
      primaryAction={
        onCheck
          ? { label: '查詢目前狀態', onPress: onCheck }
          : { label: '返回修改', onPress: onBack }
      }
      secondaryAction={onCheck ? { label: '返回修改', onPress: onBack } : undefined}
      testID={uncertain ? 'write-uncertain' : 'write-failed'}
    />
  );
}
