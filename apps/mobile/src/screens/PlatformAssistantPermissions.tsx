import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { NuniError } from '@campus/shared/src/nuni';
import {
  PLATFORM_ASSISTANT_PERMISSION_DEFINITIONS,
  createDefaultPlatformAssistantPermissions,
  type PlatformAssistantPermissionState,
} from '@campus/shared/src/platformAssistantPermissions';
import type { useOptionalNuniSession } from '../state/nuniSession';
import { AIButton, AICard, aiTokens } from '../ui/aiFirst';
import { useHaptics } from '../ui/haptics';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';
import { CardListSkeleton, RowsSkeleton } from './campusServices/ServiceSkeletons';
import { LearnMore, StatusLine } from './detailParts';
import {
  loadPlatformAssistantPermissions,
  savePlatformAssistantPermissions,
  type PlatformAssistantPermissionScope,
} from '../services/platformAssistantPermissions';

type PlatformAuth = NonNullable<ReturnType<typeof useOptionalNuniSession>>;

export function PlatformAssistantPermissions({ auth }: { auth: PlatformAuth }) {
  useThemeVersion();
  const latest = useRef(auth);
  latest.current = auth;
  if (auth.loading)
    return <CardListSkeleton label="正在確認 Google 帳號" cards={1} lines={3} caption />;
  if (auth.pendingLogout || auth.error)
    return (
      <AICard title="Google 帳號需要重新確認">
        <StatusLine tone="danger" style={{ marginBottom: theme.space.md }}>
          {auth.pendingLogout
            ? 'Google 帳號登出尚未完成，暫時無法變更權限。'
            : '目前無法確認 Google 帳號，請再試一次。'}
        </StatusLine>
        <AIButton
          label={auth.pendingLogout ? '重試登出 Google 帳號' : '重新確認 Google 帳號'}
          onPress={() => void (auth.pendingLogout ? auth.logout() : auth.refresh())}
        />
      </AICard>
    );
  if (!auth.session) return null;
  const { platformAccountId: accountId, context } = auth.session;
  const scope: PlatformAssistantPermissionScope = {
    accountId,
    context,
    request: auth.bffRequest,
    isCurrent: () => {
      const active = latest.current;
      return (
        !active.loading &&
        !active.pendingLogout &&
        !active.error &&
        active.session?.platformAccountId === accountId &&
        active.session.context === context &&
        active.isSessionCurrent(accountId, context)
      );
    },
  };
  return <PlatformAssistantPermissionEditor key={`${accountId}:${context}`} scope={scope} />;
}

function PlatformAssistantPermissionEditor({ scope }: { scope: PlatformAssistantPermissionScope }) {
  const haptics = useHaptics();
  const latest = useRef(scope);
  latest.current = scope;
  const mounted = useRef(false);
  const generation = useRef(0);
  const lock = useRef(false);
  const [snapshot, setSnapshot] = useState<PlatformAssistantPermissionState | null>(null);
  const [draft, setDraft] = useState(createDefaultPlatformAssistantPermissions);
  const [busy, setBusy] = useState<'load' | 'save' | null>('load');
  const [message, setMessage] = useState('');
  const [needsReload, setNeedsReload] = useState(false);
  const [saved, setSaved] = useState(false);
  const current = useCallback(() => mounted.current && latest.current.isCurrent(), []);

  const load = useCallback(async () => {
    if (lock.current || !current()) return;
    lock.current = true;
    const run = ++generation.current;
    setBusy('load');
    setMessage('');
    setSaved(false);
    try {
      const result = await loadPlatformAssistantPermissions(latest.current);
      if (!current() || run !== generation.current) return;
      setSnapshot(result);
      setDraft(result.permissions);
      setNeedsReload(false);
    } catch {
      if (!current() || run !== generation.current) return;
      setSnapshot(null);
      setDraft(createDefaultPlatformAssistantPermissions());
      setNeedsReload(true);
      setMessage('暫時無法讀取 AI 代辦權限。請重新讀取後再調整。');
    } finally {
      if (run === generation.current) {
        lock.current = false;
        if (current()) setBusy(null);
      }
    }
  }, [current]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      generation.current += 1;
      lock.current = false;
    };
  }, [load]);

  const dirty =
    !!snapshot &&
    (draft.createPersonalEvent !== snapshot.permissions.createPersonalEvent ||
      draft.prepareFoodOrder !== snapshot.permissions.prepareFoodOrder);
  const save = async () => {
    if (!snapshot || !dirty || needsReload || lock.current || !current()) return;
    lock.current = true;
    const run = ++generation.current;
    setBusy('save');
    setMessage('');
    setSaved(false);
    try {
      const result = await savePlatformAssistantPermissions(latest.current, snapshot, draft);
      if (!current() || run !== generation.current) return;
      setSnapshot(result);
      setDraft(result.permissions);
      setSaved(true);
      haptics.success();
    } catch (error) {
      if (!current() || run !== generation.current) return;
      haptics.warning();
      setNeedsReload(true);
      setMessage(
        error instanceof NuniError && error.status === 409
          ? '帳號或權限已變更，這次設定尚未確認。請重新讀取後再調整。'
          : '尚未確認權限已儲存。請重新讀取最新設定後再試。',
      );
    } finally {
      if (run === generation.current) {
        lock.current = false;
        if (current()) setBusy(null);
      }
    }
  };

  const disabled = !!busy || !snapshot || needsReload;
  const initialLoad = busy === 'load' && !snapshot && !needsReload;
  return (
    <View>
      <AICard title="Google 帳號的代辦動作">
        <View style={{ gap: theme.space.xs, marginBottom: theme.space.sm }}>
          <Text style={{ ...theme.typography.bodySmall, color: aiTokens.muted }}>
            預設開啟，每次執行仍需你確認；網頁與手機共用這個 Google 帳號的設定。
          </Text>
          <LearnMore topic="Google 帳號的代辦動作">
            <Text style={{ ...theme.typography.bodySmall, color: aiTokens.muted }}>
              關閉只影響助理代辦，不會關閉 AI 對話或一般服務。學校帳號的校內權限另行設定。
            </Text>
          </LearnMore>
        </View>
        {initialLoad ? (
          // The switches appear only once their saved values are known.
          <RowsSkeleton label="正在讀取 AI 代辦權限" rows={2} grouped={false} inset={false} />
        ) : (
          PLATFORM_ASSISTANT_PERMISSION_DEFINITIONS.map((row) => (
            <View
              key={row.key}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: theme.space.md,
                minHeight: 56,
                paddingVertical: theme.space.sm,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: aiTokens.border,
              }}
            >
              <View style={{ flex: 1, gap: theme.space.xxs }}>
                <Text style={{ ...theme.typography.body, color: aiTokens.text, fontWeight: '600' }}>
                  {row.label}
                </Text>
                <Text style={{ ...theme.typography.footnote, color: aiTokens.muted }}>
                  {row.description}
                </Text>
              </View>
              <Switch
                accessibilityLabel={row.label}
                accessibilityHint={row.description}
                value={draft[row.key]}
                disabled={disabled}
                trackColor={{ false: aiTokens.border, true: aiTokens.ai }}
                onValueChange={(value) => {
                  if (disabled || lock.current || !current()) return;
                  haptics.selection();
                  setDraft((previous) => ({ ...previous, [row.key]: value }));
                  setSaved(false);
                }}
              />
            </View>
          ))
        )}
      </AICard>
      <View
        style={{
          marginHorizontal: aiTokens.space.md,
          marginBottom: theme.space.lg,
          gap: theme.space.md,
        }}
      >
        {message ? <StatusLine tone="danger">{message}</StatusLine> : null}
        {saved ? <StatusLine tone="success">AI 代辦權限已儲存。</StatusLine> : null}
        {dirty ? <StatusLine tone="muted">有尚未儲存的變更。</StatusLine> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
          {message ? (
            <AIButton label="重新讀取權限" disabled={busy !== null} onPress={() => void load()} />
          ) : null}
          <AIButton
            label={busy === 'save' ? '儲存中…' : '儲存 AI 代辦權限'}
            variant={message ? 'ghost' : 'primary'}
            disabled={disabled || !dirty}
            onPress={() => void save()}
          />
        </View>
      </View>
    </View>
  );
}
