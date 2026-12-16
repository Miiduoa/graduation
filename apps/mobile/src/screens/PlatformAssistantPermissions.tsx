import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { NuniError } from '@campus/shared/src/nuni';
import {
  PLATFORM_ASSISTANT_PERMISSION_DEFINITIONS,
  createDefaultPlatformAssistantPermissions,
  togglePlatformAssistantPermission,
  type PlatformAssistantPermissionState,
} from '@campus/shared/src/platformAssistantPermissions';
import type { useOptionalNuniSession } from '../state/nuniSession';
import { AIButton, AICard, aiTokens } from '../ui/aiFirst';
import { AssistantSettingsCard, AssistantToggleField, useAssistantSettingsStyles } from '../components/AssistantSettingsForm';
import {
  loadPlatformAssistantPermissions,
  savePlatformAssistantPermissions,
  type PlatformAssistantPermissionScope,
} from '../services/platformAssistantPermissions';

type PlatformAuth = NonNullable<ReturnType<typeof useOptionalNuniSession>>;

export function PlatformAssistantPermissions({ auth }: { auth: PlatformAuth }) {
  const latest = useRef(auth);
  latest.current = auth;
  if (auth.loading)
    return (
      <AICard>
        <Text accessibilityLiveRegion="polite" style={{ color: aiTokens.muted }}>
          正在確認 nuni 帳號…
        </Text>
      </AICard>
    );
  if (auth.pendingLogout || auth.error)
    return (
      <AICard title="nuni 帳號需要重新確認">
        <Text
          accessibilityRole="alert"
          style={{ color: aiTokens.danger, lineHeight: 22, marginBottom: 12 }}
        >
          {auth.pendingLogout
            ? 'nuni 帳號登出尚未完成，暫時無法變更權限。'
            : '目前無法確認 nuni 帳號，請重新連線後再試。'}
        </Text>
        <AIButton
          label={auth.pendingLogout ? '重試登出 nuni 帳號' : '重新確認 nuni 帳號'}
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
  const s = useAssistantSettingsStyles();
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
      setMessage('暫時無法讀取代辦權限。請重新讀取後再調整。');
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
      draft.prepareFoodOrder !== snapshot.permissions.prepareFoodOrder ||
      draft.submitAssignment !== snapshot.permissions.submitAssignment ||
      draft.submitTronClassHomework !== snapshot.permissions.submitTronClassHomework);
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
    } catch (error) {
      if (!current() || run !== generation.current) return;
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
  return (
    <AssistantSettingsCard title="平台帳號">
      {busy === 'load' ? <Text accessibilityLiveRegion="polite" style={s.status}>正在讀取代辦權限…</Text> : null}
      {dirty && !message ? <Text accessibilityLiveRegion="polite" style={s.status}>尚未儲存</Text> : null}
      {PLATFORM_ASSISTANT_PERMISSION_DEFINITIONS.map((row) => (
        <AssistantToggleField
          key={row.key}
          label={row.label}
          accessibilityHint={row.description}
          value={snapshot !== null && draft[row.key]}
          disabled={disabled}
          onChange={(value) => {
            if (disabled || lock.current || !current()) return;
            setDraft((previous) => togglePlatformAssistantPermission(previous, row.key, value));
            setSaved(false);
          }}
        />
      ))}
      {message ? <View style={s.fields}>
        <Text accessibilityRole="alert" style={s.error}>{message}</Text>
        <AIButton label="重新讀取權限" disabled={busy !== null} onPress={() => void load()} />
      </View> : null}
      {saved ? <Text accessibilityLiveRegion="polite" style={s.success}>代辦權限已儲存。</Text> : null}
      <AIButton
        label={busy === 'save' ? '儲存中…' : '儲存代辦權限'}
        disabled={disabled || !dirty}
        onPress={() => void save()}
      />
    </AssistantSettingsCard>
  );
}
