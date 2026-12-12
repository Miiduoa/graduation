import React, { useCallback, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { Paths, File } from 'expo-file-system';
import {
  ActionButton,
  ActionFooter,
  EntryGroup,
  EntryRow,
  FieldInput,
  PageTitle,
  SectionHeading,
  StatePanel,
  StatusPill,
  SummaryCard,
  kitSize,
  kitType,
  type SummaryRowProps,
} from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useAuth } from '../state/auth';
import { useSchool } from '../state/school';
import { isFeatureEnabled } from '../services/release';
import { formatDateTime, formatPrice } from '../utils/format';
import { safeNavigate } from '../utils/safeNavigate';
import {
  loadPaymentDashboardData,
  formatPaymentAmount,
  buildPaymentCsv,
  PAYMENT_HISTORY_LIMIT,
  type PaymentDashboard,
  type PaymentTransaction,
} from '../features/payments';

type Navigation = Parameters<typeof safeNavigate>[0] & { goBack?: () => void };
type Props = { navigation?: Navigation };
type WalletState = {
  scope: string;
  data: PaymentDashboard | null;
  loading: boolean;
  error: boolean;
};
/** Figma SV927–SV929: the CSV hand-off to the system share sheet. */
type ExportState = 'idle' | 'sharing' | 'unavailable' | 'failed';

const STATUS_LABELS = {
  pending: '處理中',
  completed: '已完成',
  failed: '未完成',
  cancelled: '已取消',
};
const STATUS_PILL = {
  pending: 'processing',
  completed: 'done',
  failed: 'error',
  cancelled: 'cancelled',
} as const;

export function PaymentScreen({ navigation }: Props) {
  const s = useThemeStyleSheet(createStyles);
  const auth = useAuth();
  const { school } = useSchool();
  const userId = auth.user?.uid;
  const schoolId = school.id;
  const paymentsEnabled = isFeatureEnabled('payments');
  const scope = JSON.stringify([userId, schoolId, paymentsEnabled]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const generation = useRef(0);
  const mounted = useRef(false);
  const [state, setState] = useState<WalletState | null>(null);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<{ scope: string; id: string } | null>(null);
  const [exportState, setExportState] = useState<{ scope: string; status: ExportState } | null>(
    null,
  );
  const visible = state?.scope === scope ? state : null;
  const exportStatus: ExportState = exportState?.scope === scope ? exportState.status : 'idle';
  const stillCurrent = useCallback(
    () => mounted.current && currentScope.current === scope,
    [scope],
  );

  const load = useCallback(async () => {
    if (!stillCurrent() || !paymentsEnabled || !userId || !schoolId) return;
    const request = ++generation.current;
    setState({ scope, data: null, loading: true, error: false });
    try {
      const data = await loadPaymentDashboardData({ userId, schoolId });
      if (stillCurrent() && request === generation.current)
        setState({ scope, data, loading: false, error: false });
    } catch {
      if (stillCurrent() && request === generation.current)
        setState({ scope, data: null, loading: false, error: true });
    }
  }, [paymentsEnabled, userId, schoolId, scope, stillCurrent]);

  useFocusEffect(
    useCallback(() => {
      mounted.current = true;
      setSearch('');
      setSelected(null);
      setExportState(null);
      void load();
      return () => {
        mounted.current = false;
        generation.current += 1;
      };
    }, [load]),
  );

  const goBack = () => navigation?.goBack?.();

  const exportTransactions = async () => {
    if (!stillCurrent() || !visible?.data?.transactions.length) return;
    const transactions = visible.data.transactions;
    const exportGeneration = generation.current;
    const exportIsCurrent = () => stillCurrent() && generation.current === exportGeneration;
    let file: File | null = null;
    setExportState({ scope, status: 'sharing' });
    try {
      const available = await isAvailableAsync();
      if (!exportIsCurrent()) return;
      if (!available) {
        setExportState({ scope, status: 'unavailable' });
        return;
      }
      file = new File(Paths.cache, `campus-payments-${Date.now()}.csv`);
      file.write(buildPaymentCsv(transactions));
      if (!exportIsCurrent()) return;
      await shareAsync(file.uri, {
        mimeType: 'text/csv',
        UTI: 'public.comma-separated-values-text',
      });
      // Closing the share sheet says nothing about whether a file was saved.
      if (exportIsCurrent()) setExportState({ scope, status: 'idle' });
    } catch {
      if (exportIsCurrent()) setExportState({ scope, status: 'failed' });
    } finally {
      try {
        if (file?.exists) file.delete();
      } catch {
        // Sharing has finished; the OS also clears files left in its cache.
      }
    }
  };

  const transactions = visible?.data?.transactions ?? [];
  const term = search.trim().toLowerCase();
  const filtered = transactions.filter((row) =>
    [row.title, row.location, row.id].some((value) => value?.toLowerCase().includes(term)),
  );
  const expenses = transactions
    .filter((row) => row.type === 'expense' && row.status === 'completed')
    .reduce((sum, row) => sum + Math.abs(row.amount), 0);
  const detail =
    selected?.scope === scope ? transactions.find((row) => row.id === selected.id) : undefined;
  const exportRows: SummaryRowProps[] = [
    { label: '檔案', value: 'CSV' },
    { label: '範圍', value: `已載入 ${transactions.length} 筆` },
  ];

  const page = (children: React.ReactNode, footer?: React.ReactNode) => (
    <View style={s.page}>
      <ScrollView
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          userId && paymentsEnabled ? (
            <RefreshControl refreshing={Boolean(visible?.loading)} onRefresh={() => void load()} />
          ) : undefined
        }
      >
        <PageTitle title="校園錢包" />
        {children}
      </ScrollView>
      {footer ? <ActionFooter>{footer}</ActionFooter> : null}
    </View>
  );

  if (!paymentsEnabled) {
    return page(
      <StatePanel
        kind="unavailable"
        title="校園支付尚未開通"
        message="目前請使用校內原有付款與儲值管道。"
        primaryAction={navigation?.goBack ? { label: '返回校園', onPress: goBack } : undefined}
      />,
    );
  }
  if (!userId) {
    return page(
      <StatePanel
        kind="unavailable"
        title="登入後查看錢包"
        message="餘額與交易紀錄只提供本人查詢。"
        primaryAction={navigation?.goBack ? { label: '返回', onPress: goBack } : undefined}
      />,
    );
  }
  if (!visible || visible.loading) {
    return page(<StatePanel kind="loading" title="正在讀取錢包" />);
  }
  if (visible.error || !visible.data) {
    return page(
      <StatePanel
        kind="error"
        title="暫時無法讀取錢包"
        message="請確認登入狀態與網路後重試。"
        primaryAction={{ label: '重新讀取', onPress: () => void load() }}
      />,
    );
  }

  if (detail) {
    return page(
      <SummaryCard
        testID="payment-detail"
        title="交易詳情"
        titleAccessory={
          <StatusPill status={STATUS_PILL[detail.status]} label={STATUS_LABELS[detail.status]} />
        }
        rows={[
          { label: '項目', value: detail.title },
          { label: '金額', value: formatPaymentAmount(detail.amount) },
          { label: '狀態', value: STATUS_LABELS[detail.status] },
          {
            label: '時間',
            value: detail.timestamp ? formatDateTime(detail.timestamp) : '未提供',
          },
          ...(detail.location ? [{ label: '地點', value: detail.location }] : []),
          { label: '交易編號', value: detail.id },
        ]}
      />,
      <ActionButton label="返回交易紀錄" variant="secondary" onPress={() => setSelected(null)} />,
    );
  }

  if (exportStatus === 'unavailable' || exportStatus === 'failed') {
    const backToWallet = { label: '返回錢包', onPress: () => setExportState(null) };
    return page(
      exportStatus === 'unavailable' ? (
        <StatePanel
          kind="unavailable"
          title="這台裝置無法分享交易紀錄"
          message="請使用支援分享檔案的裝置匯出交易紀錄。"
          rows={exportRows}
          primaryAction={backToWallet}
        />
      ) : (
        <StatePanel
          kind="error"
          title="交易紀錄匯出失敗"
          message="請稍後重新匯出。"
          rows={exportRows}
          primaryAction={{ label: '重試匯出', onPress: () => void exportTransactions() }}
          secondaryAction={backToWallet}
        />
      ),
    );
  }

  const { data } = visible;
  return page(
    <>
      {data.balance === null ? (
        <StatePanel
          kind="empty"
          title="尚無本校錢包資料"
          message="若已有校內餘額，請向學校確認帳務同步狀態。"
          secondaryAction={{ label: '重新讀取', onPress: () => void load() }}
        />
      ) : (
        <SummaryCard testID="payment-balance">
          <Text style={s.balanceLabel}>{`${school.name} · 可用餘額`}</Text>
          <Text style={s.balance}>{formatPrice(data.balance)}</Text>
          {data.pending > 0 ? (
            <Text style={s.meta}>{`處理中的款項：${formatPrice(data.pending)}`}</Text>
          ) : null}
        </SummaryCard>
      )}

      {exportStatus === 'sharing' ? (
        <StatePanel kind="pending" title="分享交易紀錄 CSV" rows={exportRows} />
      ) : null}

      <SectionHeading title="交易紀錄" />
      <FieldInput
        label="搜尋交易紀錄"
        placeholder="搜尋項目、地點或交易編號"
        value={search}
        onChangeText={setSearch}
        autoCapitalize="none"
        autoCorrect={false}
      />
      <SummaryCard
        variant="soft"
        rows={[
          { label: '已載入', value: `最近 ${PAYMENT_HISTORY_LIMIT} 筆以內` },
          { label: '消費合計', value: formatPrice(expenses) },
        ]}
      />
      {filtered.length ? (
        <View style={s.list}>
          {term ? (
            <Text style={s.meta} accessibilityLiveRegion="polite">
              {`符合 ${filtered.length} 筆`}
            </Text>
          ) : null}
          {filtered.map((transaction) => {
            const time = transaction.timestamp
              ? formatDateTime(transaction.timestamp)
              : '時間未提供';
            const amount = formatPaymentAmount(transaction.amount);
            const status = STATUS_LABELS[transaction.status];
            return (
              <ActionPressable
                key={transaction.id}
                accessibilityRole="button"
                accessibilityLabel={`${transaction.title}，${amount}，${time}，${status}`}
                accessibilityHint="開啟交易詳情"
                pressScale={1}
                onPress={() => {
                  if (stillCurrent()) setSelected({ scope, id: transaction.id });
                }}
                style={({ pressed }) => [s.row, pressed && s.pressed]}
              >
                <View style={s.rowTop}>
                  <Text numberOfLines={2} style={s.rowTitle}>
                    {transaction.title}
                  </Text>
                  <Text style={[s.amount, transaction.amount > 0 && s.amountIn]}>{amount}</Text>
                </View>
                <Text style={s.meta}>{`${time} · ${status}`}</Text>
              </ActionPressable>
            );
          })}
        </View>
      ) : transactions.length ? (
        <StatePanel
          kind="empty"
          title="找不到符合的交易"
          secondaryAction={{ label: '清除搜尋', onPress: () => setSearch('') }}
        />
      ) : (
        <StatePanel kind="empty" title="目前沒有本校交易紀錄。" />
      )}

      <SummaryCard
        title="儲值與付款"
        rows={[
          { label: '線上儲值', value: '尚未開放' },
          { label: '轉帳與付款碼', value: '尚未提供' },
        ]}
      />
      <EntryGroup>
        <EntryRow
          icon="receipt-outline"
          name="我的訂單"
          onPress={() => safeNavigate(navigation, 'StudentOrders')}
        />
      </EntryGroup>
    </>,
    <ActionButton
      label="匯出已載入紀錄"
      variant="secondary"
      disabled={!transactions.length || exportStatus === 'sharing'}
      loading={exportStatus === 'sharing'}
      accessibilityHint="以 CSV 交給系統分享"
      onPress={() => void exportTransactions()}
    />,
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    content: {
      width: '100%',
      maxWidth: 680,
      alignSelf: 'center',
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: 8,
      paddingBottom: 40,
      gap: 16,
    },
    balanceLabel: { ...kitType.label, color: theme.colors.text },
    balance: { ...kitType.title, color: theme.colors.text, fontVariant: ['tabular-nums'] },
    meta: { ...kitType.small, color: theme.colors.textSecondary, fontVariant: ['tabular-nums'] },
    list: { gap: 10 },
    row: {
      minHeight: kitSize.entryRow + 16,
      justifyContent: 'center',
      gap: 4,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: kitSize.controlRadius,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    rowTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
    rowTitle: { ...kitType.label, color: theme.colors.text, flex: 1 },
    amount: { ...kitType.label, color: theme.colors.text, fontVariant: ['tabular-nums'] },
    amountIn: { color: theme.colors.success },
    pressed: { backgroundColor: theme.colors.surface2 },
  });
