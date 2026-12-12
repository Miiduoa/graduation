import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, AppState, Text, View } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { NuniError } from '@campus/shared/src/nuni';
import { useNuniSession } from '../../state/nuniSession';
import { getGoogleCredentialCapability, NuniGoogleError, requestGoogleCredential } from '../../services/nuniGoogle';
import {
  createNativeGoogleAccountLink, type NativeGoogleAccountLinkClient, type NativeGoogleLinkStatus, type NativeGoogleLinkTransaction,
} from '../../services/nativeGoogleAccountLink';
import { AIButton, AICard, aiTokens } from '../../ui/aiFirst';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';

type Activity = { visible: boolean; epoch: number };
type Model = {
  scope: string; activity: number;
  stage: 'checking' | 'ready' | 'linking' | 'unknown';
  inventory?: NativeGoogleLinkStatus;
  notice?: string;
};
type ProviderAttempt = {
  scope: string;
  client: NativeGoogleAccountLinkClient;
  transaction: NativeGoogleLinkTransaction;
  credential?: string;
  cancelled?: boolean;
  failed?: boolean;
  timeout?: ReturnType<typeof setTimeout>;
};
const appIsVisible = () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive';

/** Hide before callbacks can act, including a blur/focus pair batched in one render. */
function activityStore(navigation: React.ContextType<typeof NavigationContext>, hide: (reason: 'app' | 'route') => void) {
  let appActive = appIsVisible();
  let focused = navigation?.isFocused?.() !== false;
  let snapshot: Activity = { visible: appActive && focused, epoch: 0 };
  const actual = () => appActive && focused && appIsVisible() && navigation?.isFocused?.() !== false;
  return {
    getSnapshot() {
      const visible = actual();
      if (visible !== snapshot.visible) {
        if (!visible) hide(navigation?.isFocused?.() === false ? 'route' : 'app');
        snapshot = { visible, epoch: snapshot.epoch + 1 };
      }
      return snapshot;
    },
    subscribe(listener: () => void) {
      const publish = (reason: 'app' | 'route') => {
        const visible = actual();
        if (!visible) hide(reason);
        snapshot = { visible, epoch: snapshot.epoch + 1 };
        listener();
      };
      const app = AppState.addEventListener('change', state => { appActive = state === 'active'; publish('app'); });
      const blur = navigation?.addListener('blur', () => { focused = false; publish('route'); });
      const focus = navigation?.addListener('focus', () => { focused = true; publish('route'); });
      return () => { app.remove(); blur?.(); focus?.(); };
    },
  };
}

/** N19/N20, using the current account inventory rather than cached login hints. */
export function CampusGoogleLink({ onReturnToAccount }: { onReturnToAccount?: () => void } = {}) {
  useThemeVersion();
  const auth = useNuniSession();
  const navigation = React.useContext(NavigationContext);
  const mounted = useRef(true);
  const generation = useRef(0);
  const operation = useRef<{ scope: string; activity: number; generation: number } | null>(null);
  const provider = useRef<ProviderAttempt | null>(null);
  const clearProvider = () => {
    const previous = provider.current;
    provider.current = null;
    if (previous) { previous.credential = undefined; clearTimeout(previous.timeout); }
  };
  const invalidate = () => { ++generation.current; operation.current = null; };
  const activitySource = useMemo(() => activityStore(navigation, reason => {
    invalidate();
    // The system credential sheet may make the app inactive. Only that explicitly
    // opened sheet can resume; leaving this route always abandons its credential.
    if (reason === 'route') clearProvider();
  }), [navigation]);
  const activity = useSyncExternalStore(activitySource.subscribe, activitySource.getSnapshot, activitySource.getSnapshot);
  const session = auth.session;
  const ready = !!session && !auth.loading && !auth.error && !auth.pendingLogout &&
    session.expiresAt > Date.now() && typeof auth.isSessionCurrent === 'function' &&
    auth.isSessionCurrent(session.platformAccountId, session.context);
  const scope = ready ? JSON.stringify([session.platformAccountId, session.context, session.expiresAt]) : '';
  const latest = useRef({ auth, scope, activity });
  if (latest.current.scope !== scope) { invalidate(); clearProvider(); }
  latest.current = { auth, scope, activity };
  const live = (expected = scope) => {
    const current = latest.current;
    const currentSession = current.auth.session;
    return mounted.current && !!expected && current.scope === expected && activitySource.getSnapshot().visible &&
      !current.auth.loading && !current.auth.pendingLogout && !current.auth.error && !!currentSession &&
      currentSession.expiresAt > Date.now() && current.auth.isSessionCurrent(currentSession.platformAccountId, currentSession.context);
  };
  const client = useMemo(() => scope && session ? createNativeGoogleAccountLink({
    accountId: session.platformAccountId, context: session.context, expiresAt: session.expiresAt,
    isCurrent: () => live(scope),
    request: (path, context, input) => latest.current.auth.request(path, context, input),
  }) : null, [scope, session?.expiresAt, activitySource]);
  const [model, setModel] = useState<Model | null>(null);
  const [compact, setCompact] = useState(false);
  const [, updateExpiry] = useState(0);
  const visibleModel = model?.scope === scope && model.activity === activity.epoch ? model : null;
  const display = useRef(visibleModel);
  display.current = visibleModel;
  const owns = (token: NonNullable<typeof operation.current>) => operation.current === token &&
    generation.current === token.generation && latest.current.activity.epoch === token.activity && live(token.scope);
  const begin = (stage: Model['stage']) => {
    if (!client || operation.current || !live() || activitySource.getSnapshot().epoch !== activity.epoch) return null;
    const token = { scope, activity: activity.epoch, generation: ++generation.current };
    operation.current = token;
    setModel({ scope, activity: activity.epoch, stage });
    return token;
  };
  const publishInventory = (token: NonNullable<typeof operation.current>, inventory: NativeGoogleLinkStatus, notice?: string) => {
    if (owns(token)) setModel({ scope: token.scope, activity: token.activity, stage: 'ready', inventory, notice });
  };
  const unknown = (token: NonNullable<typeof operation.current>) => {
    if (owns(token)) { setCompact(false); setModel({ scope: token.scope, activity: token.activity, stage: 'unknown' }); }
  };
  const release = (token: NonNullable<typeof operation.current>) => { if (operation.current === token) operation.current = null; };
  async function readStatus() {
    const token = begin('checking');
    if (!token || !client) return;
    try { publishInventory(token, await client.status()); }
    catch { unknown(token); }
    finally { release(token); }
  }
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; invalidate(); clearProvider(); };
  }, []);
  useEffect(() => {
    invalidate();
    setCompact(false);
    if (scope && activity.visible) {
      if (provider.current?.scope === scope && provider.current.client === client) void continueProvider();
      else { clearProvider(); void readStatus(); }
    }
    return invalidate;
    // Each visible account generation starts with a read; a state update is not a new query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, activity.epoch, client]);
  useEffect(() => {
    if (!ready || !session) return;
    const timer = setTimeout(() => { invalidate(); clearProvider(); updateExpiry(value => value + 1); }, Math.max(0, session.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [ready, session?.expiresAt]);

  // A provider return can outlive an inactive/active render. It must use the latest
  // foreground generation and freshly read inventory before any single completion.
  const continueProviderRef = useRef<() => Promise<void>>(async () => {});
  continueProviderRef.current = continueProvider;
  async function continueProvider() {
    const attempt = provider.current;
    if (!attempt || attempt.scope !== scope || attempt.client !== client || !live()) return;
    const token = begin('linking');
    if (!token) return;
    try {
      const inventory = await attempt.client.status();
      if (!owns(token) || provider.current !== attempt) return;
      if (inventory.methods.includes('google') || inventory.googleLink !== 'available') {
        clearProvider(); publishInventory(token, inventory); return;
      }
      if (attempt.transaction.expiresAt <= Date.now()) { clearProvider(); unknown(token); return; }
      if (attempt.failed) { clearProvider(); unknown(token); return; }
      if (attempt.cancelled) {
        clearProvider();
        await attempt.client.cancel(attempt.transaction);
        if (owns(token)) publishInventory(token, await attempt.client.status(), '已取消選擇 Google 帳號。');
        return;
      }
      if (!attempt.credential) return; // The system chooser still owns this attempt.
      const credential = attempt.credential;
      clearProvider(); // From dispatch onward, only status may reconcile an uncertain result.
      await attempt.client.complete(attempt.transaction, credential);
      if (!owns(token)) return;
      const confirmed = await attempt.client.status();
      if (!confirmed.methods.includes('google')) { unknown(token); return; }
      publishInventory(token, confirmed, 'Google 帳號已綁定。');
    } catch (failure) {
      if (!owns(token)) return;
      clearProvider();
      if (failure instanceof NuniError && failure.code === 'GOOGLE_LINK_CONFLICT') {
        try { publishInventory(token, await attempt.client.status(), '這個 Google 帳號無法綁定，請選擇另一個。'); }
        catch { unknown(token); }
      } else unknown(token);
    } finally { release(token); }
  }

  async function link() {
    if (!client || display.current !== visibleModel || visibleModel?.stage !== 'ready' ||
      visibleModel.inventory?.googleLink !== 'available' || visibleModel.inventory.methods.includes('google') ||
      provider.current || !getGoogleCredentialCapability().available) return;
    const token = begin('linking');
    if (!token) return;
    setCompact(false);
    try {
      const transaction = await client.start();
      if (!owns(token)) return;
      const attempt: ProviderAttempt = { scope, client, transaction };
      provider.current = attempt;
      attempt.timeout = setTimeout(() => {
        if (provider.current !== attempt) return;
        clearProvider(); invalidate();
        setModel({ scope, activity: activitySource.getSnapshot().epoch, stage: 'unknown' });
      }, Math.max(0, transaction.expiresAt - Date.now()));
      release(token);
      try { attempt.credential = await requestGoogleCredential(transaction.clientId, transaction.nonce); }
      catch (failure) {
        if (provider.current !== attempt) return;
        if (failure instanceof NuniGoogleError && failure.code === 'CANCELLED') attempt.cancelled = true;
        else attempt.failed = true;
      }
      if (provider.current !== attempt) { attempt.credential = undefined; return; }
      await continueProviderRef.current();
    } catch {
      if (owns(token)) unknown(token);
    } finally { release(token); }
  }

  if (!scope || !activity.visible || !live()) return null;
  const stage = visibleModel?.stage ?? 'checking';
  const inventory = stage === 'ready' ? visibleModel?.inventory : undefined;
  const linked = !!inventory?.methods.includes('google');
  const capability = getGoogleCredentialCapability();
  const copy = { color: aiTokens.text, fontSize: 16, lineHeight: 26 };
  const card = { marginHorizontal: 0, marginBottom: 0, padding: 16, borderRadius: 14, borderWidth: 1 };
  const button = { alignSelf: 'stretch' as const, minHeight: 48, borderRadius: 14 };
  const row = (label: string, value: string) => <View style={{ flexDirection: 'row', gap: 12 }}>
    <Text style={{ ...copy, flex: 184 }}>{label}</Text>
    <Text style={{ color: aiTokens.text, fontSize: 15, lineHeight: 24, fontWeight: '500', flex: 122 }}>{value}</Text>
  </View>;
  const retry = () => {
    if (display.current !== visibleModel || !live()) return;
    void readStatus();
  };
  return <View testID="campus-google-link" style={{ gap: 16 }}>
    <Text accessibilityRole="header" style={{ color: aiTokens.text, fontSize: 20, lineHeight: 30, fontWeight: '700' }}>
      {stage === 'unknown' && !compact ? '確認 Google 綁定' : '綁定 Google'}
    </Text>
    {stage === 'unknown' && !compact ? <AICard title="綁定狀態" style={card}>
      <View style={{ gap: 12 }}>
        <StatusBadge warning>尚未確認結果</StatusBadge>
        <Text style={copy}>請重新讀取綁定狀態，再決定是否重試。</Text>
        <AIButton label="重新確認綁定" style={button} onPress={retry} />
        <AIButton label="返回帳號設定" variant="ghost" style={button} onPress={() => {
          if (display.current !== visibleModel || !live()) return;
          setCompact(true); onReturnToAccount?.();
        }} />
      </View>
    </AICard> : <AICard title="目前 nuni 帳號" style={card}>
      <View style={{ gap: 12 }}>
        {inventory ? <>
          {row('登入方式', ({ google: 'Google', apple: 'Apple', tronclass: 'TronClass' })[inventory.currentMethod])}
          {row('Google', linked ? '已綁定' : '尚未綁定')}
          {linked ? <StatusBadge>已綁定</StatusBadge> : null}
        </> : null}
        {stage === 'checking' || stage === 'linking' ? <View accessibilityRole="progressbar"
          accessibilityLabel={stage === 'linking' ? '正在綁定 Google 帳號' : '正在確認綁定狀態'}>
          <ActivityIndicator color={aiTokens.ai} />
          <Text style={copy}>{stage === 'linking' ? '正在綁定 Google 帳號…' : '正在確認綁定狀態…'}</Text>
        </View> : null}
        {visibleModel?.notice ? <Text accessibilityLiveRegion="polite" style={copy}>{visibleModel.notice}</Text> : null}
        {inventory && !linked && inventory.googleLink !== 'available' ? <Text style={copy}>
          {inventory.googleLink === 'reauth-required' ? '請重新登入目前的 nuni 帳號後再綁定。'
            : inventory.googleLink === 'restricted' ? '這個帳號目前不能綁定 Google。' : '目前無法綁定 Google 帳號。'}
        </Text> : null}
        {inventory?.googleLink === 'available' && !linked ? <>
          {!capability.available ? <Text style={copy}>這個 App 版本無法選擇 Google 帳號，請更新 App。</Text> : null}
          <AIButton label="選擇 Google 帳號並綁定" accessibilityLabel="綁定 Google 帳號" style={button} disabled={!capability.available} onPress={() => void link()} />
        </> : null}
        {stage === 'unknown' ? <StatusBadge warning>尚未確認結果</StatusBadge> : null}
        {(stage === 'ready' && (linked || inventory?.googleLink !== 'available')) || stage === 'unknown'
          ? <AIButton label="重新確認綁定" variant="ghost" style={button} onPress={retry} /> : null}
      </View>
    </AICard>}
  </View>;
}

function StatusBadge({ children, warning = false }: { children: string; warning?: boolean }) {
  return <View style={{ alignSelf: 'flex-start', borderRadius: 999,
    backgroundColor: warning ? aiTokens.warningSoft : aiTokens.successSoft, paddingHorizontal: 12, paddingVertical: 4 }}>
    <Text style={{ color: warning ? aiTokens.warning : aiTokens.success, fontSize: 13, lineHeight: 22 }}>{children}</Text>
  </View>;
}
