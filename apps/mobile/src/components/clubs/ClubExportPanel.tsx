import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { ClubPortalView } from '@campus/shared/src/clubPortal';
import {
  clubExportScope,
  clubExportSummary,
  initialClubExportPhase,
  type ClubExportPhase,
} from '@campus/shared/src/clubExportState';
import { ActionButton, ButtonPair, StatePanel, SummaryCard, kitSize, kitType } from '../../ui/kit';
import { theme } from '../../ui/theme';
import { useThemeStyleSheet } from '../../ui/useThemeStyleSheet';

type Props = {
  view: ClubPortalView;
  schoolName: string;
  busy?: boolean;
  /** Load the next page of members and/or events (R565 繼續載入名單). */
  onLoadMore: () => void;
  /** Hand the CSV to the system share sheet; rejects when it could not. */
  onExport: (view: ClubPortalView) => Promise<void>;
  onClose: () => void;
};

/** Figma R562–R565: confirm, partial roster, receipt and failure for the club CSV export. */
export function ClubExportPanel({ view, schoolName, busy, onLoadMore, onExport, onClose }: Props) {
  const s = useThemeStyleSheet(createStyles);
  const [phase, setPhase] = useState<ClubExportPhase>(() => initialClubExportPhase(view));
  const [confirmed, setConfirmed] = useState(false);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  const scope = clubExportScope(view);
  // Loading another page while 'partial' re-checks whether more remains.
  useEffect(() => {
    if (phase === 'partial' && !scope.hasMore) setPhase('confirm');
  }, [phase, scope.hasMore]);
  const rows = clubExportSummary(view, schoolName);

  const run = async () => {
    if (!confirmed || phase === 'exporting' || scope.members + scope.events === 0) return;
    setPhase('exporting');
    try {
      await onExport(view);
      if (mounted.current) setPhase('done');
    } catch {
      if (mounted.current) setPhase('failed');
    }
  };

  if (phase === 'partial') {
    return (
      <StatePanel
        kind="pending"
        testID="club-export-partial"
        title="名冊仍有資料尚未載入"
        rows={[
          { label: '學校', value: schoolName },
          { label: '社團', value: view.club?.name ?? '' },
          { label: '目前範圍', value: '僅已載入社員與活動' },
          { label: '後續資料', value: '還有下一頁' },
        ]}
        primaryAction={{ label: '繼續載入名單', onPress: onLoadMore }}
        secondaryAction={{ label: '只匯出目前資料', onPress: () => setPhase('confirm') }}
      >
        {busy ? <Text style={s.meta}>正在載入名單</Text> : null}
      </StatePanel>
    );
  }
  if (phase === 'done') {
    return (
      <StatePanel
        kind="done"
        testID="club-export-done"
        title="社團 CSV 已準備完成"
        rows={rows}
        primaryAction={{ label: '完成', onPress: onClose }}
      />
    );
  }
  if (phase === 'failed') {
    return (
      <StatePanel
        kind="error"
        testID="club-export-failed"
        title="匯出社團名冊與活動未完成"
        message="請稍後重新匯出。"
        rows={rows}
        primaryAction={{ label: '重試匯出', onPress: () => void run() }}
        secondaryAction={{ label: '取消', onPress: onClose }}
      />
    );
  }
  return (
    <SummaryCard testID="club-export-confirm" title="匯出社團名冊與活動" rows={rows}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: confirmed }}
        accessibilityLabel="已確認匯出範圍與使用權限"
        onPress={() => setConfirmed((value) => !value)}
        style={s.check}
      >
        <Ionicons
          name={confirmed ? 'checkbox' : 'square-outline'}
          size={24}
          color={confirmed ? theme.colors.accent : theme.colors.textSecondary}
        />
        <Text style={s.checkLabel}>已確認匯出範圍與使用權限</Text>
      </Pressable>
      <ButtonPair>
        <ActionButton label="取消" variant="ghost" onPress={onClose} />
        <ActionButton
          label="匯出 CSV"
          // Nothing loaded means nothing to export (carried over from the R944 share panel).
          disabled={!confirmed || scope.members + scope.events === 0}
          loading={phase === 'exporting'}
          accessibilityHint="開啟系統分享選單。關閉分享選單不等於已儲存；暫存檔會在分享流程結束後刪除。"
          onPress={() => void run()}
        />
      </ButtonPair>
    </SummaryCard>
  );
}

const createStyles = () =>
  StyleSheet.create({
    check: {
      minHeight: kitSize.entryRow,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    checkLabel: { ...kitType.label, color: theme.colors.text, flex: 1 },
    meta: { ...kitType.small, color: theme.colors.textSecondary },
  });
