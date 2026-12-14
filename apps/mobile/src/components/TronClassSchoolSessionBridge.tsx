import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import { signInWithCustomToken, signOut, type User } from 'firebase/auth';
import { doc, getDocFromServer } from 'firebase/firestore';
import { TronClassSchoolSessionController, verifyTronClassSchoolSessionMirror, type SchoolSessionBridgeState, type SchoolSessionScope } from '@campus/shared/src/tronClassSchoolSession';
import { getAuthInstance, getDb, hasUsableFirebaseConfig } from '../firebase';
import { useAuth } from '../state/auth';
import { useNuniSession } from '../state/nuniSession';
import { parseNativeTronClassConnection } from '../services/tronClassIntegration';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { readTronClassCoursework, subscribeTronClassCoursework } from '../services/tronClassCourseworkStore';
import { theme } from '../ui/theme';
import { useThemeVersion } from '../ui/useThemeStyleSheet';

/** The source connection and the legacy school readers share one verified account. */
export function TronClassSchoolSessionBridge() {
  useThemeVersion();
  const platform = useNuniSession();
  const school = useAuth();
  const enabled = isTronClassDataFetchEnabled('student-workspace');
  const latest = useRef({ platform, school });
  useLayoutEffect(() => { latest.current = { platform, school }; }, [platform, school]);
  const [state, setState] = useState<SchoolSessionBridgeState>({ status: 'idle', message: '' });
  const controller = useRef<TronClassSchoolSessionController<User> | null>(null);
  useLayoutEffect(() => {
    const bridge = new TronClassSchoolSessionController<User>({
      currentUser: () => hasUsableFirebaseConfig() ? getAuthInstance().currentUser : null,
      signIn: async token => (await signInWithCustomToken(getAuthInstance(), token)).user,
      signOut: async user => {
        const auth = getAuthInstance();
        if (auth.currentUser === user) await signOut(auth);
      },
      verifyExisting: async user => {
        try {
          return await verifyTronClassSchoolSessionMirror(user, async uid =>
            (await getDocFromServer(doc(getDb(), 'users', uid))).data());
        } catch (failure) {
          if (failure && typeof failure === 'object' && 'code' in failure && failure.code === 'permission-denied') return false;
          throw failure;
        }
      },
      refresh: async () => { await latest.current.school.refreshProfile(); },
      changed: setState,
    });
    controller.current = bridge;
    return () => { bridge.dispose(); controller.current = null; };
  }, []);
  const accountId = platform.session?.platformAccountId;
  const context = platform.session?.context;
  const paused = !school.authReady || platform.loading || !!platform.error;
  const scope = useMemo<SchoolSessionScope | null | undefined>(() => {
    if (!hasUsableFirebaseConfig()) return undefined;
    if (!school.authReady) return undefined;
    if (!enabled || platform.pendingLogout) return null;
    if (paused) return undefined;
    if (!accountId || !context) return null;
    const current = () => {
      const value = latest.current.platform;
      return !value.loading && !value.error && !value.pendingLogout &&
        value.session?.platformAccountId === accountId && value.session.context === context &&
        value.isSessionCurrent(accountId, context);
    };
    return {
      key: JSON.stringify([accountId, context]),
      ownerKey: `platform:${accountId}`,
      isCurrent: current,
      status: async signal => parseNativeTronClassConnection(await latest.current.platform.bffRequest(
        'tronclass', context, { action: 'status' }, undefined, undefined, signal,
      )),
      exchange: (expectedRevision, signal) => latest.current.platform.bffRequest(
        'tronclass/school-session', context, { expectedRevision }, undefined, undefined, signal,
      ),
    };
  }, [accountId, context, enabled, paused, platform.pendingLogout, school.authReady]);
  useLayoutEffect(() => { controller.current?.setScope(scope); }, [scope]);
  useEffect(() => {
    if (!enabled || !accountId) return;
    const owner = `platform:${accountId}`;
    let previous: string | null = null;
    return subscribeTronClassCoursework(() => {
      const connection = readTronClassCoursework(owner).connection;
      if (!connection) return;
      const fingerprint = JSON.stringify([connection.connected, connection.account, connection.revision]);
      if (fingerprint === previous) return;
      previous = fingerprint;
      controller.current?.connectionChanged(connection.revision);
    });
  }, [accountId, enabled]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', value => {
      if (value === 'active') void controller.current?.refresh();
    });
    return () => subscription.remove();
  }, []);
  const syncing = state.status === 'syncing' && !!state.message;
  if (!hasUsableFirebaseConfig() || !enabled || paused || platform.pendingLogout || !accountId || !context ||
    (state.status !== 'error' && state.status !== 'unverified' && !syncing)) return null;
  return (
    <View accessibilityLiveRegion="polite" style={{ backgroundColor: theme.colors.bg, padding: 16, gap: 8 }}>
      <Text accessibilityRole="alert" style={{ color: theme.colors.text }}>{state.message}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="重新確認校園身分"
        accessibilityState={{ disabled: syncing, busy: syncing }} disabled={syncing}
        onPress={() => void controller.current?.refresh(true)}
        style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: theme.colors.accent }}>{syncing ? '同步中' : '重新確認校園身分'}</Text>
      </Pressable>
    </View>
  );
}
