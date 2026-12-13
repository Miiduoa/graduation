import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  checkConnectivity,
  getFailedActions,
  getNetworkStatus,
  getOfflineQueue,
  getPendingConflicts,
  processOfflineQueue,
  resolveConflict,
  retryFailedAction,
  subscribeToConflicts,
  subscribeToNetworkStatus,
  subscribeToSyncEvents,
  type ConflictInfo,
} from '../services/offline';
import {
  deriveSyncView,
  syncItemName,
  type SyncItem,
  type SyncRunResult,
} from '../services/syncStatusView';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  PageTitle,
  StatePanel,
  StatusPill,
  SummaryCard,
  kitType,
} from '../ui/kit';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { safeNavigate } from '../utils/safeNavigate';

type Props = { navigation?: { goBack?: () => void; navigate?: (...args: any[]) => void } };

const timeText = (at: number) =>
  new Date(at).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });

const isOnline = () => {
  const status = getNetworkStatus();
  return status.isConnected && status.isInternetReachable !== false;
};

/** 我的 → 連線與同步：offline queue, sync progress, failed items and version conflicts. */
export function SyncStatusScreen({ navigation }: Props) {
  useThemeVersion();
  const [online, setOnline] = useState(isOnline);
  const [queue, setQueue] = useState<SyncItem[] | null>(null);
  const [failed, setFailed] = useState<SyncItem[]>([]);
  const [conflicts, setConflicts] = useState<ConflictInfo[]>(getPendingConflicts);
  const [syncing, setSyncing] = useState(false);
  const [lastRun, setLastRun] = useState<SyncRunResult | null>(null);
  const [choice, setChoice] = useState<'keep_local' | 'keep_server' | null>(null);
  const [actionError, setActionError] = useState('');
  const [resolving, setResolving] = useState(false);
  const mounted = useRef(true);

  const reload = useCallback(async () => {
    const [nextQueue, nextFailed] = await Promise.all([getOfflineQueue(), getFailedActions()]);
    if (!mounted.current) return;
    setQueue(nextQueue);
    setFailed(nextFailed);
    setConflicts(getPendingConflicts());
  }, []);

  useEffect(() => {
    mounted.current = true;
    void reload();
    const offNetwork = subscribeToNetworkStatus((status) =>
      setOnline(status.isConnected && status.isInternetReachable !== false),
    );
    const offConflicts = subscribeToConflicts(() => setConflicts(getPendingConflicts()));
    const offSync = subscribeToSyncEvents((event) => {
      if (event.type === 'sync_start') setSyncing(true);
      if (event.type === 'sync_complete' || event.type === 'sync_error') {
        setSyncing(false);
        void reload();
      }
      if (event.type === 'queued') void reload();
    });
    return () => {
      mounted.current = false;
      offNetwork();
      offConflicts();
      offSync();
    };
  }, [reload]);

  const runSync = useCallback(async () => {
    setActionError('');
    setSyncing(true);
    try {
      const reachable = isOnline() || (await checkConnectivity());
      if (!mounted.current) return;
      setOnline(reachable);
      if (!reachable) return;
      const result = await processOfflineQueue();
      if (mounted.current) setLastRun({ ...result, at: Date.now() });
    } catch {
      if (mounted.current) setActionError('同步沒有完成，請稍後再試。');
    } finally {
      if (mounted.current) {
        setSyncing(false);
        await reload();
      }
    }
  }, [reload]);

  const retryFailed = useCallback(async () => {
    setActionError('');
    try {
      for (const item of failed) await retryFailedAction(item.id);
    } catch {
      if (mounted.current) setActionError('無法重新排入未完成項目，請稍後再試。');
      return;
    }
    await runSync();
  }, [failed, runSync]);

  const confirmVersion = useCallback(async () => {
    const conflict = conflicts[0];
    if (!conflict || !choice) return;
    setActionError('');
    setResolving(true);
    try {
      await resolveConflict(conflict.action.id, choice);
      if (!mounted.current) return;
      setChoice(null);
      await reload();
    } catch {
      if (mounted.current) setActionError('版本沒有保留成功，請稍後再試。');
    } finally {
      if (mounted.current) setResolving(false);
    }
  }, [choice, conflicts, reload]);

  const goToday = () => safeNavigate(navigation as never, 'TodayHome');
  const later = () => navigation?.goBack?.();

  const kind =
    queue === null
      ? null
      : deriveSyncView({ online, syncing, queue, failed, conflicts: conflicts.length, lastRun });

  let body: React.ReactNode;
  if (kind === null) {
    body = <StatePanel kind="loading" title="正在讀取同步狀態" />;
  } else if (kind === 'syncing') {
    body = (
      <StatePanel
        kind="loading"
        title="正在同步"
        message="正在核對待同步資料…"
        rows={(queue ?? []).map((item) => ({
          label: syncItemName(item),
          value: <StatusPill status="processing" label="同步中" />,
        }))}
        testID="sync-syncing"
      />
    );
  } else if (kind === 'conflict') {
    const conflict = conflicts[0];
    body = (
      <View style={{ gap: 16 }} testID="sync-conflict">
        <SummaryCard
          title={syncItemName(conflict.action)}
          rows={[
            { label: '此裝置', value: timeText(conflict.action.timestamp) },
            { label: '不同欄位', value: `${conflict.conflictFields.length} 個` },
          ]}
        />
        <Text accessibilityRole="header" style={{ ...kitType.subheading, color: theme.colors.text }}>
          保留版本
        </Text>
        <EntryGroup>
          <EntryRow
            name="此裝置"
            icon="phone-portrait-outline"
            selected={choice === 'keep_local'}
            onPress={() => setChoice('keep_local')}
            accessibilityHint="以這支裝置上的內容覆蓋雲端版本"
          />
          <EntryRow
            name="雲端版本"
            icon="cloud-outline"
            selected={choice === 'keep_server'}
            onPress={() => setChoice('keep_server')}
            accessibilityHint="捨棄這支裝置上尚未同步的內容"
          />
        </EntryGroup>
        <ActionButton
          label="確認保留版本"
          disabled={!choice || resolving}
          loading={resolving}
          onPress={() => void confirmVersion()}
        />
        <ActionButton label="稍後處理" variant="ghost" onPress={later} disabled={resolving} />
      </View>
    );
  } else if (kind === 'sync-error') {
    body = (
      <StatePanel
        kind="error"
        title="同步未完成"
        message={`${failed.length || lastRun?.failed || 0} 筆變更未完成同步`}
        rows={failed.map((item) => ({
          label: syncItemName(item),
          value: <StatusPill status="error" label="待重試" />,
        }))}
        primaryAction={{ label: '重試未完成項目', onPress: () => void retryFailed() }}
        secondaryAction={{ label: '稍後處理', onPress: later }}
        testID="sync-error"
      />
    );
  } else if (kind === 'queued') {
    body = (
      <StatePanel
        kind="pending"
        title="等待同步"
        message={online ? undefined : '目前離線'}
        rows={(queue ?? []).map((item) => ({
          label: syncItemName(item),
          value: <StatusPill status="pending" label="待同步" />,
        }))}
        primaryAction={{
          label: online ? '立即同步' : '重新連線',
          onPress: () => void runSync(),
        }}
        secondaryAction={{ label: '回到今天', onPress: goToday }}
        testID="sync-queued"
      />
    );
  } else if (kind === 'offline') {
    body = (
      <StatePanel
        kind="unavailable"
        title="目前離線"
        message="已載入可用的最近資料"
        primaryAction={{ label: '重新連線', onPress: () => void runSync() }}
        secondaryAction={{ label: '回到今天', onPress: goToday }}
        testID="sync-offline"
      />
    );
  } else if (kind === 'success') {
    body = (
      <StatePanel
        kind="done"
        title="同步完成"
        rows={[
          { label: '已同步', value: `${lastRun?.success ?? 0} 筆` },
          { label: '更新時間', value: lastRun ? timeText(lastRun.at) : '—' },
        ]}
        primaryAction={{ label: '回到今天', onPress: goToday }}
        testID="sync-success"
      />
    );
  } else {
    body = (
      <StatePanel
        kind="empty"
        title="沒有待同步的資料"
        primaryAction={{ label: '回到今天', onPress: goToday }}
        testID="sync-idle"
      />
    );
  }

  return (
    <ScrollView
      testID="sync-status-screen"
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        padding: theme.layout.screenHorizontalPadding,
        gap: 20,
        paddingBottom: 40,
      }}
    >
      <PageTitle title={kind === 'conflict' ? '選擇要保留的版本' : '連線與同步'} />
      {body}
      {actionError ? (
        <Text accessibilityRole="alert" style={{ ...kitType.small, color: theme.colors.danger }}>
          {actionError}
        </Text>
      ) : null}
    </ScrollView>
  );
}

export default SyncStatusScreen;
