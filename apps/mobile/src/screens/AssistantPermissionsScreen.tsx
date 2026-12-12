import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';
import {
  ASSISTANT_WRITE_PERMISSION_DEFINITIONS,
  type AssistantWritePermissionKey,
  type AssistantWritePermissions,
} from '@campus/shared/src/assistantPermissions';
import { AIDetailScreen, AIButton } from '../ui/aiFirst';
import { getThemeVersion, subscribeToTheme } from '../ui/theme';
import { useAuth } from '../state/auth';
import { useOptionalNuniSession } from '../state/nuniSession';
import { PlatformAssistantPermissions } from './PlatformAssistantPermissions';
import { AssistantSettingsCard, AssistantToggleField, useAssistantSettingsStyles } from '../components/AssistantSettingsForm';
import {
  loadAssistantWritePermissionsState,
  saveAssistantWritePermissions,
  type AssistantPermissionState,
} from '../services/assistantPermissions';

type Props = { navigation?: { goBack?: () => void } };

export function AssistantPermissionsScreen({ navigation }: Props) {
  useSyncExternalStore(subscribeToTheme, getThemeVersion, getThemeVersion);
  const { user } = useAuth();
  const platform = useOptionalNuniSession();
  const scope = user?.uid ?? '';
  const active = useRef(scope);
  active.current = scope;
  const hasPlatformState =
    !!platform &&
    !!(platform.session || platform.loading || platform.pendingLogout || platform.error);
  return (
    <AIDetailScreen title="助理權限" onBack={() => navigation?.goBack?.()}>
      {!user && !hasPlatformState ? (
        <AssistantSettingsCard title="請先登入">
          <AIButton label="返回" variant="ghost" onPress={() => navigation?.goBack?.()} />
        </AssistantSettingsCard>
      ) : null}
      {user ? (
        <AssistantPermissionsEditor
          key={scope}
          uid={user.uid}
          isScopeCurrent={() => active.current === scope}
        />
      ) : null}
      {hasPlatformState && platform ? <PlatformAssistantPermissions auth={platform} /> : null}
    </AIDetailScreen>
  );
}

function AssistantPermissionsEditor({
  uid,
  isScopeCurrent,
}: {
  uid: string;
  isScopeCurrent: () => boolean;
}) {
  const s = useAssistantSettingsStyles();
  const [state, setState] = useState<AssistantPermissionState | null>(null);
  const [busy, setBusy] = useState<'load' | 'save' | null>('load');
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [needsReload, setNeedsReload] = useState(false);
  const baseline = useRef<AssistantWritePermissions | null>(null);
  const lock = useRef(false);
  const mounted = useRef(true);
  const current = () => mounted.current && isScopeCurrent();

  const load = async () => {
    if (lock.current || !current()) return;
    lock.current = true;
    setBusy('load');
    setError('');
    try {
      const result = await loadAssistantWritePermissionsState(uid);
      if (current()) {
        setState(result);
        baseline.current = result.permissions;
        setDirty(false);
        setSaved(false);
        setNeedsReload(result.source === 'unavailable');
        if (result.source === 'unavailable') {
          setError('無法讀取助理權限，已視為全部關閉。請確認網路後重試。');
        }
      }
    } catch {
      if (current()) {
        setNeedsReload(true);
        setError('無法讀取助理權限，請確認網路後重試。');
      }
    } finally {
      lock.current = false;
      if (current()) setBusy(null);
    }
  };

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (key: AssistantWritePermissionKey, value: boolean) => {
    if (lock.current || !current() || !state || state.source === 'unavailable' || needsReload) return;
    const permissions = { ...state.permissions, [key]: value };
    setState({
      ...state,
      permissions,
    });
    setDirty(ASSISTANT_WRITE_PERMISSION_DEFINITIONS.some(row => permissions[row.key] !== baseline.current?.[row.key]));
    setSaved(false);
    setError('');
  };

  const save = async () => {
    if (lock.current || !current() || !state || state.source === 'unavailable' || needsReload || !dirty) return;
    lock.current = true;
    setBusy('save');
    setError('');
    setSaved(false);
    try {
      await saveAssistantWritePermissions(uid, state.permissions);
      if (current()) {
        setSaved(true);
        setDirty(false);
        baseline.current = state.permissions;
        setState({ ...state, source: 'server' });
      }
    } catch {
      if (current()) {
        setNeedsReload(true);
        setError('尚未確認設定已儲存。請重新讀取目前權限，再決定是否調整。');
      }
    } finally {
      lock.current = false;
      if (current()) setBusy(null);
    }
  };

  const prefs: AssistantWritePermissions | undefined = state?.permissions;
  const disabled = !!busy || !prefs || state?.source === 'unavailable' || needsReload;

  return (
    <View>
      <AssistantSettingsCard title="學校帳號">
        {busy === 'load' ? <Text accessibilityLiveRegion="polite" style={s.status}>正在讀取設定…</Text> : null}
        {dirty && !error ? <Text accessibilityLiveRegion="polite" style={s.status}>尚未儲存</Text> : null}
        <View style={s.fields}>
          {ASSISTANT_WRITE_PERMISSION_DEFINITIONS.map((row) => (
            <AssistantToggleField
              key={row.key}
              label={row.label}
              accessibilityHint={row.description}
              value={prefs?.[row.key] ?? false}
              disabled={disabled}
              onChange={(value) => update(row.key, value)}
            />
          ))}
        </View>
        {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
        {saved ? <Text accessibilityLiveRegion="polite" style={s.success}>助理權限已儲存。</Text> : null}
        <AIButton label={busy === 'save' ? '儲存中…' : '儲存助理權限'} disabled={disabled || !dirty} onPress={() => void save()} />
        <AIButton label="重新讀取權限" variant="ghost" disabled={!!busy} onPress={() => void load()} />
      </AssistantSettingsCard>
    </View>
  );
}

export default AssistantPermissionsScreen;
