import React, { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import NetInfo from '@react-native-community/netinfo';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { Button } from '../ui/components';
import { ActionButton, StatePanel, StatusPill } from '../ui/kit';
import { kitType } from '../ui/kit/tokens';
import { theme } from '../ui/theme';
import { callClubPortal } from '../services/clubPortal';
import { loadPersistedRawValue, savePersistedValue } from '../services/persistedStorage';
/** A local removal awaiting the officer's confirmation (never sent to the server). */
type Confirm = null | { kind: 'remove'; entry: string; index: number } | { kind: 'clear'; count: number };
/** The last result, each state distinct: queued ≠ synced; storage failure ≠ server failure. */
type Outcome =
  | null
  | { kind: 'queued'; code: string }
  | { kind: 'storeFailed'; code: string }
  | { kind: 'synced'; count: number; message: string }
  | { kind: 'partial'; confirmed: number; failed: number }
  | { kind: 'sendFailed'; failed: number }
  | { kind: 'removed'; entry: string }
  | { kind: 'removeFailed'; entry: string }
  | { kind: 'cleared'; count: number }
  | { kind: 'clearFailed'; count: number };

export function ClubCheckIn({
  uid,
  schoolId,
  groupId,
  eventId,
  myCode,
  suffix,
  officer,
  acceptingCheckIns = true,
  onConfirmed,
}: {
  uid: string;
  schoolId: string;
  groupId: string;
  eventId: string;
  myCode?: string;
  suffix?: string;
  officer: boolean;
  acceptingCheckIns?: boolean;
  onConfirmed: () => void;
}) {
  const key = JSON.stringify(['club-check-in', uid, schoolId, groupId, eventId]);
  const [queue, setQueue] = useState<string[]>([]),
    [code, setCode] = useState(''),
    [expanded, setExpanded] = useState(false),
    [started, setStarted] = useState(false),
    [scanning, setScanning] = useState(false),
    [failures, setFailures] = useState<Record<string, string>>({}),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [loadedKey, setLoadedKey] = useState<string | null>(null),
    [cameraDenied, setCameraDenied] = useState(false),
    [confirm, setConfirm] = useState<Confirm>(null),
    [outcome, setOutcome] = useState<Outcome>(null),
    [hydrateFailed, setHydrateFailed] = useState(false),
    [loadAttempt, setLoadAttempt] = useState(0);
  const [permission, requestPermission] = useCameraPermissions(),
    lock = useRef(false),
    ready = useRef<string | null>(null),
    mounted = useRef(true),
    pending = useRef<string[]>([]),
    writes = useRef<Promise<void>>(Promise.resolve());
  // Compute each change after the preceding durable write, including removals.
  const save = (change: (current: string[]) => string[]) => {
    const write = writes.current.then(async () => {
      const next = change(pending.current);
      await savePersistedValue(key, next);
      pending.current = next;
      if (mounted.current) setQueue(next);
    });
    writes.current = write.catch(() => {});
    return write;
  };
  async function send() {
    if (ready.current !== key || lock.current) return;
    lock.current = true;
    setBusy(true);
    let confirmedMessage = '';
    let confirmedCount = 0;
    try {
      const failed: Record<string, string> = {};
      // Visit each entry once so retained failures cannot block later entries.
      for (const checkInCode of [...pending.current]) {
        let result;
        try {
          result = await callClubPortal(uid, schoolId, {
            action: 'checkIn',
            groupId,
            eventId,
            checkInCode,
          });
        } catch (err) {
          failed[checkInCode] = err instanceof Error ? err.message : '尚未送出，請重試';
          if (mounted.current) setFailures({ ...failed });
          continue;
        }
        confirmedMessage = result.message || '簽到已由伺服器確認';
        confirmedCount += 1;
        await save((current) => current.filter((entry) => entry !== checkInCode));
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
      if (mounted.current) {
        setFailures(failed);
        const failedCount = Object.keys(failed).length;
        setMessage('');
        setOutcome(
          failedCount && confirmedCount
            ? { kind: 'partial', confirmed: confirmedCount, failed: failedCount }
            : failedCount
              ? { kind: 'sendFailed', failed: failedCount }
              : confirmedCount
                ? { kind: 'synced', count: confirmedCount, message: confirmedMessage }
                : null,
        );
        if (confirmedMessage) onConfirmed();
      }
    } catch {
      if (mounted.current) setOutcome({ kind: 'sendFailed', failed: pending.current.length });
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    ready.current = null;
    setLoadedKey(null);
    setHydrateFailed(false);
    pending.current = [];
    setQueue([]);
    // Initial hydration shares the durable-write sequence, so it cannot overwrite an enqueue.
    const load = writes.current.then(async () => {
      try {
        const raw = await loadPersistedRawValue(key);
        if (cancelled) return;
        const parsed = JSON.parse(raw || '[]');
        if (!Array.isArray(parsed)) throw new Error('Invalid queue');
        pending.current = parsed.filter((entry) => typeof entry === 'string');
        setQueue(pending.current);
        ready.current = key;
        setLoadedKey(key);
      } catch {
        if (!cancelled) {
          setHydrateFailed(true);
          setMessage('無法讀取暫存，請重新讀取後再操作');
        }
      }
    });
    writes.current = load;
    void load
      .then(async () => {
        if (cancelled || ready.current !== key || !pending.current.length) return;
        const state = await NetInfo.fetch();
        if (!cancelled && state.isConnected) void send();
      })
      .catch(() => {});
    const stop = NetInfo.addEventListener((state) => {
      if (state.isConnected && pending.current.length) void send();
    });
    return () => {
      cancelled = true;
      mounted.current = false;
      stop();
    };
  }, [key, loadAttempt]);
  async function enqueue(value: string) {
    if (ready.current !== key || !acceptingCheckIns || !value.trim() || lock.current) return;
    const trimmed = value.trim();
    try {
      await save((current) => [...new Set([...current, trimmed])]);
      setCode('');
      const state = await NetInfo.fetch();
      if (state.isConnected) void send();
      else if (mounted.current) setOutcome({ kind: 'queued', code: trimmed });
    } catch {
      if (mounted.current) setOutcome({ kind: 'storeFailed', code: trimmed });
    }
  }
  async function confirmRemoval() {
    if (!confirm || busy) return;
    const current = confirm;
    setConfirm(null);
    try {
      if (current.kind === 'remove') {
        await save((list) => list.filter((value) => value !== current.entry));
        if (mounted.current) {
          setFailures(({ [current.entry]: _removed, ...rest }) => rest);
          setOutcome({ kind: 'removed', entry: current.entry });
        }
      } else {
        await save(() => []);
        if (mounted.current) {
          setFailures({});
          setOutcome({ kind: 'cleared', count: current.count });
        }
      }
    } catch {
      if (!mounted.current) return;
      setOutcome(
        current.kind === 'remove'
          ? { kind: 'removeFailed', entry: current.entry }
          : { kind: 'clearFailed', count: current.count },
      );
    }
  }
  return (
    <View style={{ gap: 8 }}>
      {myCode && acceptingCheckIns ? (
        <>
          <Button text="我的簽到碼" onPress={() => setExpanded(!expanded)} />
          {expanded ? (
            <>
              <QRCode value={myCode} size={256} />
              <Text style={{ fontSize: 34, fontFamily: 'monospace' }}>
                {suffix || '未提供學號'}
              </Text>
            </>
          ) : null}
        </>
      ) : null}
      {officer ? (
        <>
          <Button
            text={acceptingCheckIns ? '開始簽到' : '管理待送出簽到'}
            onPress={() => setStarted(!started)}
          />
          {started ? (
            <>
              {!acceptingCheckIns ? (
                <StatePanel
                  kind="unavailable"
                  title="活動已停止現場簽到"
                  rows={[{ label: '狀態', value: '已結束' }]}
                />
              ) : cameraDenied ? (
                <StatePanel
                  kind="unavailable"
                  title="無法開啟簽到相機"
                  rows={[{ label: '相機狀態', value: '未取得權限' }]}
                  primaryAction={{
                    label: '重新開啟掃描',
                    onPress: async () => {
                      const result = await requestPermission();
                      if (result?.granted) {
                        setCameraDenied(false);
                        setScanning(true);
                      }
                    },
                  }}
                  secondaryAction={{ label: '手動輸入簽到', onPress: () => setCameraDenied(false) }}
                />
              ) : null}
              {acceptingCheckIns ? (
                <>
                  <Button
                    text="相機掃描 QR"
                    disabled={loadedKey !== key}
                    onPress={async () => {
                      const result = permission?.granted ? permission : await requestPermission();
                      if (result?.granted) setScanning(!scanning);
                      else setCameraDenied(true);
                    }}
                  />
                  {scanning ? (
                    <CameraView
                      style={{ height: 260 }}
                      barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                      onBarcodeScanned={({ data }) => {
                        setScanning(false);
                        void enqueue(data);
                      }}
                    />
                  ) : null}
                  <TextInput
                    accessibilityLabel="學號後四碼或簽到碼"
                    placeholder="學號後四碼或簽到碼"
                    placeholderTextColor={theme.colors.muted}
                    editable={loadedKey === key}
                    value={code}
                    onChangeText={setCode}
                    style={{
                      ...kitType.label,
                      minHeight: 56,
                      paddingHorizontal: 16,
                      borderRadius: 16,
                      borderWidth: 1,
                      borderColor: theme.colors.border,
                      backgroundColor: theme.colors.surface,
                      color: theme.colors.text,
                    }}
                  />
                  <Button
                    text="確認簽到碼"
                    disabled={busy || loadedKey !== key}
                    onPress={() => void enqueue(code)}
                  />
                </>
              ) : null}
              {loadedKey !== key && hydrateFailed ? (
                <StatePanel
                  kind="error"
                  title="待送出簽到尚未讀取"
                  rows={[
                    { label: '本機暫存', value: '尚未讀取', tone: 'danger' },
                    { label: '掃描與輸入', value: '暫停' },
                  ]}
                  message={message || undefined}
                  primaryAction={{
                    label: '重新讀取暫存',
                    onPress: () => {
                      setMessage('');
                      setLoadAttempt((attempt) => attempt + 1);
                    },
                  }}
                  testID="club-checkin-unread"
                />
              ) : loadedKey !== key && !message ? (
                <StatePanel kind="loading" variant="plain" title="正在載入待送出紀錄…" />
              ) : null}
              <OutcomePanel
                outcome={outcome}
                onDismiss={() => setOutcome(null)}
                onRetry={() => void send()}
              />
              {confirm ? (
                <StatePanel
                  kind="pending"
                  title={confirm.kind === 'remove' ? '確認移除失敗簽到紀錄' : '確認清除尚未送出簽到'}
                  rows={
                    confirm.kind === 'remove'
                      ? [
                          {
                            label: '失敗紀錄',
                            value: `第 ${confirm.index + 1} 筆 · ${failures[confirm.entry] ?? '未完成'}`,
                          },
                          { label: '操作範圍', value: '僅移除本裝置尚未確認的資料' },
                        ]
                      : [
                          { label: '待送出紀錄', value: `${confirm.count} 筆` },
                          { label: '操作範圍', value: '這些紀錄尚未完成簽到' },
                        ]
                  }
                  primaryAction={{
                    label: confirm.kind === 'remove' ? '移除此筆暫存' : '確認清除待送出紀錄',
                    onPress: () => void confirmRemoval(),
                  }}
                  secondaryAction={{ label: '返回修改', onPress: () => setConfirm(null) }}
                />
              ) : null}
              <Text
                accessibilityRole="header"
                style={{ ...kitType.subheading, color: theme.colors.text }}
              >
                {queue.length} 筆待送出
              </Text>
              {queue.map((entry, index) => (
                <View
                  key={entry}
                  style={{
                    gap: 8,
                    padding: 16,
                    borderRadius: 16,
                    backgroundColor: theme.colors.surface,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={{ ...kitType.label, color: theme.colors.text, flex: 1 }}>
                      第 {index + 1} 筆
                    </Text>
                    <StatusPill
                      status={failures[entry] ? ('error' as const) : ('pending' as const)}
                      label={failures[entry] ? '待重試' : '待送出'}
                    />
                  </View>
                  {failures[entry] ? (
                    <>
                      <Text style={{ ...kitType.small, color: theme.colors.danger }}>
                        第 {index + 1} 筆：{failures[entry]}
                      </Text>
                      <ActionButton
                        variant="ghost"
                        label={`刪除第 ${index + 1} 筆失敗簽到`}
                        disabled={busy || loadedKey !== key}
                        onPress={() => setConfirm({ kind: 'remove', entry, index })}
                      />
                    </>
                  ) : null}
                </View>
              ))}
              <Button
                text="重送待送出簽到"
                disabled={busy || loadedKey !== key || !queue.length}
                onPress={() => void send()}
              />
              <Button
                text="清除待送出紀錄"
                disabled={busy || loadedKey !== key || !queue.length}
                onPress={() => setConfirm({ kind: 'clear', count: queue.length })}
              />
              {message && !(loadedKey !== key && hydrateFailed) ? (
                <StatePanel kind="error" title="待送出簽到尚未讀取" message={message} />
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function OutcomePanel({
  outcome,
  onDismiss,
  onRetry,
}: {
  outcome: Outcome;
  onDismiss: () => void;
  onRetry: () => void;
}) {
  if (!outcome) return null;
  const back = { label: '返回簽到', onPress: onDismiss };
  switch (outcome.kind) {
    case 'queued':
      return (
        <StatePanel
          kind="pending"
          title="簽到已暫存於此裝置"
          rows={[
            { label: '簽到資料', value: outcome.code },
            { label: '狀態', value: '尚未送至伺服器' },
          ]}
          primaryAction={{ label: '繼續掃描', onPress: onDismiss }}
        />
      );
    case 'storeFailed':
      return (
        <StatePanel
          kind="error"
          title="無法保留離線簽到"
          message="無法暫存，請確認裝置儲存空間"
          rows={[
            { label: '本筆紀錄', value: outcome.code },
            { label: '狀態', value: '未暫存，也未完成簽到' },
          ]}
          primaryAction={back}
        />
      );
    case 'synced':
      return (
        <StatePanel
          kind="done"
          title={outcome.count > 1 ? '待送出簽到已完成同步' : '簽到已由伺服器確認'}
          message={outcome.message}
          rows={[{ label: '已確認', value: `${outcome.count} 筆` }]}
          primaryAction={{ label: '繼續掃描下一位', onPress: onDismiss }}
        />
      );
    case 'partial':
      return (
        <StatePanel
          kind="pending"
          title="部分簽到尚未確認"
          rows={[
            { label: '伺服器已確認', value: `${outcome.confirmed} 筆` },
            { label: '未完成', value: `${outcome.failed} 筆`, tone: 'danger' },
          ]}
          primaryAction={{ label: '重試未完成紀錄', onPress: onRetry }}
          secondaryAction={back}
        />
      );
    case 'sendFailed':
      return (
        <StatePanel
          kind="error"
          title="重送待送出簽到未完成"
          message="資料未確認儲存，已保留待送出紀錄。"
          rows={[{ label: '未完成', value: `${outcome.failed} 筆`, tone: 'danger' }]}
          primaryAction={{ label: '查詢目前狀態', onPress: onRetry }}
          secondaryAction={back}
        />
      );
    case 'removed':
      return (
        <StatePanel kind="done" title="失敗簽到暫存已移除" primaryAction={back} />
      );
    case 'removeFailed':
      return (
        <StatePanel
          kind="error"
          title="移除失敗簽到紀錄未完成"
          message="無法更新暫存，請重試"
          primaryAction={back}
        />
      );
    case 'cleared':
      return (
        <StatePanel
          kind="done"
          title="待送出暫存已清除"
          rows={[{ label: '已清除', value: `${outcome.count} 筆` }]}
          primaryAction={back}
        />
      );
    case 'clearFailed':
      return (
        <StatePanel
          kind="error"
          title="清除尚未送出簽到未完成"
          message="無法更新暫存，請重試"
          primaryAction={back}
        />
      );
  }
}
