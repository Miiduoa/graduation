import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CommonActions, NavigationContext } from '@react-navigation/native';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  membershipStateLabel,
  existingSchoolAccountRequestMessage,
  parseNuniMemberships,
  type NuniMembership,
  validateMembershipRequestInput,
  parseMembershipRequestReceipt,
  membershipReceiptMessage,
  type NuniMembershipRequest,
} from '@campus/shared/src/nuniAccount';
import { NuniError } from '@campus/shared/src/nuni';
import { hasAdmittedTronClassSchoolSession, readVerifiedTronClassSchoolAccount, readServerVerifiedTronClassSchoolAccount, subscribeVerifiedTronClassSchoolAccount } from '@campus/shared/src/tronClassSchoolSession';
import { useAuth } from '../state/auth';
import { SchoolSessionOwnerContext } from '../state/schoolSessionOwner';
import { useNuniSession } from '../state/nuniSession';
import {
  NuniDraftProvider, NuniDraftScopeStore, useNuniDraftScope, useNuniDraftState, type NuniDraftScope,
} from '../state/nuniDrafts';
import { clearAllFoodPendingForAccount } from '../state/foodPersistence';
import { useOptionalSchool } from '../state/school';
import { isCampusAccountLoginAvailable } from '../services/schoolLoginAvailability';
import type { NativeCampusCredentials } from '../services/nuniClient';
import { getGoogleCredentialCapability } from '../services/nuniGoogle';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { theme } from '../ui/theme';
import { pageTitleFont } from '../ui/styles';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { Checkbox } from '../ui/FormComponents';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { useHaptics } from '../ui/haptics';
import type { PreAuthStackParamList } from './preAuthTypes';
import { NuniCourses } from './nuni/NuniCourses';
import { NuniMerchant } from './nuni/NuniMerchant';
import { NuniFood } from './nuni/NuniFood';
import { safeNavigate } from '../utils/safeNavigate';
import { CampusGoogleLink } from './tronclass/CampusGoogleLink';
import { tronClassWorkspaceReturnPath } from '../utils/tronClassWorkspaceEntry';

type Tab = 'courses' | 'food' | 'merchant' | 'account';

function Action({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const s = useThemeStyleSheet(createStyles);
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.button, pressed && !disabled && s.buttonPressed, disabled && s.disabled]}
    >
      <Text style={s.buttonText}>{label}</Text>
    </ActionPressable>
  );
}

function CampusCredentials({ submit }: { submit: (input: NativeCampusCredentials) => void }) {
  const s = useThemeStyleSheet(createStyles);
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const consentLabel = '我同意使用本人的 TronClass 帳號登入 nuni，並連接我的課務資料。';
  return (
    <View style={s.panel}>
      <Text accessibilityRole="header" style={s.title}>靜宜大學 TronClass</Text>
      <TextInput accessibilityLabel="TronClass 帳號" placeholder="TronClass 帳號" value={account}
        onChangeText={value => { setAccount(value); setConsent(false); }}
        autoCapitalize="none" autoCorrect={false} autoComplete="username" maxLength={100} style={s.input} />
      <TextInput accessibilityLabel="TronClass 密碼" placeholder="密碼" value={password}
        onChangeText={setPassword} secureTextEntry autoComplete="current-password" maxLength={1024} style={s.input} />
      <Checkbox checked={consent} onChange={setConsent} label={consentLabel} />
      <Action label="使用 TronClass 登入" disabled={!account.trim() || !password || !consent}
        onPress={() => {
          if (!account.trim() || !password || !consent) return;
          setPassword('');
          submit({ account: account.trim(), password, consent: true });
        }} />
    </View>
  );
}

function GoogleBinding({ context }: { context: string }) {
  const auth = useNuniSession();
  const s = useThemeStyleSheet(createStyles);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [linked, setLinked] = useState(false);
  const mounted = useRef(true);
  const pending = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const link = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      const result = await auth.linkGoogle(context);
      if (!mounted.current) return;
      if (result === 'already-linked' || result === 'linked') {
        setLinked(true);
        setMessage('已綁定 Google，可以使用同一個 Google 帳號登入 nuni。');
      } else if (result === 'reauth-required') {
        setMessage('請重新使用 TronClass 登入，再回到這裡綁定 Google。');
      } else if (result !== 'cancelled') {
        setMessage('這個帳號目前無法綁定 Google。');
      }
    } catch (failure) {
      if (mounted.current) setMessage(failure instanceof NuniError && failure.status === 409
        ? '無法綁定這個 Google 帳號，請確認帳號後再試。' : '目前無法確認 Google 綁定狀態，請稍後再試。');
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  if (!getGoogleCredentialCapability().available) return null;
  return (
    <View style={s.panel}>
      <Text accessibilityRole="header" style={s.title}>Google 帳號</Text>
      {message ? <Text accessibilityLiveRegion="polite" style={s.body}>{message}</Text> : null}
      {!linked && <Action label={busy ? '正在確認 Google 帳號…' : '綁定 Google 帳號'}
        disabled={busy} onPress={() => void link()} />}
    </View>
  );
}

function MembershipRequest({
  onConfirmed,
  disabled,
  otherSchool,
}: {
  onConfirmed: () => void;
  disabled: boolean;
  otherSchool: boolean;
}) {
  const auth = useNuniSession();
  const context = auth.session!.context;
  const s = useThemeStyleSheet(createStyles);
  const [email, setEmail] = useNuniDraftState('membership-request:email', '');
  const [savedPending, setSavedPending] = useNuniDraftState<NuniMembershipRequest | null>(
    'membership-request:pending',
    null,
  );
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(!!savedPending);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState('');
  const pending = useRef<NuniMembershipRequest | null>(savedPending);
  const sending = useRef(false);
  const mounted = useRef(true);
  const allowed = useRef(!disabled);
  allowed.current = !disabled;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const send = async () => {
    if (sending.current || !mounted.current || !allowed.current) return;
    let input = pending.current;
    if (!input) {
      try {
        input = validateMembershipRequestInput({ claimedEmail: email });
        const existing = existingSchoolAccountRequestMessage(input, otherSchool);
        if (existing) {
          setError(existing);
          return;
        }
      } catch {
        setError('請輸入完整的學校配發信箱。');
        return;
      }
    }
    pending.current = input;
    setSavedPending(input);
    sending.current = true;
    setBusy(true);
    setError('');
    setReceipt('');
    try {
      const result = parseMembershipRequestReceipt(
        await auth.request('memberships', context, input),
      );
      if (!mounted.current) return;
      pending.current = null;
      setSavedPending(null);
      setRetry(false);
      setEmail('');
      setReceipt(membershipReceiptMessage(result));
      onConfirmed();
    } catch (failure) {
      if (!mounted.current) return;
      if (
        !retry &&
        failure instanceof NuniError &&
        failure.status >= 400 &&
        failure.status < 500 &&
        failure.status !== 408 &&
        failure.code !== 'SESSION_CHANGED'
      ) {
        pending.current = null;
        setSavedPending(null);
        setRetry(false);
        setError(
          failure.code === 'MEMBERSHIP_CLAIM_INVALID'
            ? '這個信箱無法對應目前合作的學校，請確認學校配發的信箱，或聯絡該校管理者。'
            : '這次申請未被接受，請確認信箱與登入狀態後重試。',
        );
      } else {
        setRetry(true);
        setError('尚未確認送出結果。已保留這次信箱，請重試確認；重試不會建立重複的學校資格。');
      }
    } finally {
      sending.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  return (
    <View style={s.panel}>
      <Text accessibilityRole="header" style={s.title}>
        {otherSchool ? '申請其他學校資格' : '申請學校資格'}
      </Text>
      <TextInput
        accessibilityLabel="學校配發信箱"
        placeholder="name@school.edu.tw"
        value={email}
        onChangeText={setEmail}
        editable={!busy && !retry && !disabled}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        autoComplete="email"
        style={s.input}
      />
      {error ? (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      ) : null}
      {receipt ? (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {receipt}
        </Text>
      ) : null}
      <Action
        label={busy ? '正在送出…' : retry ? '重試確認申請' : otherSchool ? '申請其他學校資格' : '申請學校資格'}
        disabled={disabled || busy || (!retry && !email.trim())}
        onPress={() => void send()}
      />
    </View>
  );
}

function Account({ onLogout }: { onLogout: () => void }) {
  const accountScroll = useRef<ScrollView>(null);
  const auth = useNuniSession();
  const school = useAuth();
  const schoolScope = React.useContext(SchoolSessionOwnerContext);
  const verifiedAccount = React.useSyncExternalStore(subscribeVerifiedTronClassSchoolAccount,
    readVerifiedTronClassSchoolAccount, readServerVerifiedTronClassSchoolAccount);
  const context = auth.session!.context;
  const request = auth.request;
  const s = useThemeStyleSheet(createStyles);
  const [memberships, setMemberships] = useState<NuniMembership[] | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [linkError, setLinkError] = useState('');
  const [membershipSessionExpired, setMembershipSessionExpired] = useState(false);
  const hasVerifiedSchool = !membershipSessionExpired && !auth.loading && !auth.error &&
    !auth.pendingLogout && !school.loading && hasAdmittedTronClassSchoolSession(school.user, schoolScope);
  const hasUnconfirmedSchool = !membershipSessionExpired && !auth.loading && !auth.error &&
    !auth.pendingLogout && !school.loading && !!schoolScope && verifiedAccount?.scopeKey === schoolScope;
  const hasLinkedSchool = hasVerifiedSchool || hasUnconfirmedSchool;
  const session = auth.session!;
  const nativeGoogleLink = typeof session.expiresAt === 'number' && Number.isFinite(session.expiresAt) &&
    session.expiresAt > Date.now();

  useEffect(() => {
    let current = true;
    setMemberships(null);
    setError('');
    void request('memberships', context)
      .then(parseNuniMemberships)
      .then((value) => {
        if (current) {
          setMemberships(value);
          setMembershipSessionExpired(false);
        }
      })
      .catch((failure) => {
        if (current) {
          if (failure instanceof NuniError && (failure.status === 401 || failure.code === 'SESSION_CHANGED'))
            setMembershipSessionExpired(true);
          setError('目前無法確認學校資格，請重新讀取。');
        }
      });
    return () => {
      current = false;
    };
  }, [context, request, revision]);

  const openWeb = async (path: '/classroom/account' | '/admin' | '/admin#audit') => {
    setLinkError('');
    try {
      await Linking.openURL(`https://nuni.tw${path}`);
    } catch {
      setLinkError('無法開啟網頁，請稍後重試。');
    }
  };

  return (
    <ScrollView ref={accountScroll} contentContainerStyle={s.content}>
      <Text accessibilityRole="header" style={s.heading}>
        我的帳號
      </Text>
      <Text style={s.body}>App 和網頁版使用同一個 nuni 帳號，就會讀取相同的課程與資格。</Text>
      <View style={s.panel}>
        <Text accessibilityRole="header" style={s.title}>
          學校資格
        </Text>
        {hasLinkedSchool && (
          <View style={s.membership} accessibilityLabel="已驗證的學校帳號">
            <Text style={s.title}>靜宜大學</Text>
            <Text style={s.body}>{hasVerifiedSchool ? '學校帳號已登入・已驗證' : '學校帳號已驗證'}</Text>
            {!hasVerifiedSchool && <Text style={s.body}>學生／教師資格待確認</Text>}
          </View>
        )}
        {error ? (
          <>
            <Text accessibilityRole="alert" style={s.error}>
              {error}
            </Text>
            <Action label="重新讀取學校資格" onPress={() => setRevision((value) => value + 1)} />
          </>
        ) : memberships === null ? (
          <View accessibilityRole="progressbar" accessibilityLabel="正在讀取學校資格">
            <ActivityIndicator color={theme.colors.accent} />
            <Text style={s.body}>正在讀取學校資格…</Text>
          </View>
        ) : memberships.length === 0 ? (
          hasLinkedSchool ? null : <Text style={s.body}>目前沒有學校資格紀錄。</Text>
        ) : (
          memberships.map((membership) => (
            <View key={membership.membershipId} style={s.membership}>
              <Text style={s.title}>{membership.campusName}</Text>
              <Text style={s.body}>{membershipStateLabel(membership.state)}</Text>
            </View>
          ))
        )}
        <Action label="在網頁查看學校資格" onPress={() => void openWeb('/classroom/account')} />
      </View>
      {nativeGoogleLink ? (
        <CampusGoogleLink key={context} onReturnToAccount={() => accountScroll.current?.scrollTo({ y: 0, animated: false })} />
      ) : (
        <GoogleBinding key={context} context={context} />
      )}
      <MembershipRequest
        disabled={!!error || memberships === null}
        otherSchool={hasLinkedSchool}
        onConfirmed={() => setRevision((value) => value + 1)}
      />
      {auth.session!.isPlatformOperator ? (
        <View style={s.panel}>
          <Text accessibilityRole="header" style={s.title}>
            平台管理
          </Text>
          <Text style={s.body}>管理學校接入、服務狀態與檢舉。私人課程仍依課程成員資格授權。</Text>
          <Action label="開啟網頁管理工作台" onPress={() => void openWeb('/admin')} />
          <Action label="查閱操作紀錄" onPress={() => void openWeb('/admin#audit')} />
        </View>
      ) : null}
      {linkError ? (
        <Text accessibilityRole="alert" style={s.error}>
          {linkError}
        </Text>
      ) : null}
      <Text style={s.note}>
        {hasLinkedSchool ? '登出將結束本次 nuni 與校園登入，不會解除帳號連結。' : '網頁版會另外確認瀏覽器中的登入狀態。'}
      </Text>
      <Action label="登出帳號" onPress={onLogout} />
    </ScrollView>
  );
}

function SignedInWorkspace({
  onLogout,
  initialTab,
  entryTarget,
  courseAccountChanged,
  initialWorkspaceId,
  initialAssignmentId,
  initialMaterialId,
}: {
  onLogout: () => void;
  initialTab?: Tab;
  entryTarget?: PreAuthStackParamList['NuniWorkspace'];
  courseAccountChanged: boolean;
  initialWorkspaceId?: string;
  initialAssignmentId?: string;
  initialMaterialId?: string;
}) {
  const s = useThemeStyleSheet(createStyles);
  const [tab, setTab] = useNuniDraftState<Tab>('workspace:tab', 'courses');
  const navigation = React.useContext(NavigationContext);
  const subscribeToFocus = React.useCallback((listener: () => void) => {
    if (!navigation) return () => {};
    const focus = navigation.addListener('focus', listener);
    const blur = navigation.addListener('blur', listener);
    return () => { focus(); blur(); };
  }, [navigation]);
  const isFocused = React.useCallback(() => navigation?.isFocused() ?? true, [navigation]);
  const focused = React.useSyncExternalStore(subscribeToFocus, isFocused, isFocused);
  useLayoutEffect(() => {
    // React Navigation replaces params for a new explicit entry, even when its
    // tab matches a previous entry. Reapply that intent before paint; ordinary
    // tab changes and same-route renders keep the user's current work intact.
    if (initialTab && ['courses', 'food', 'merchant', 'account'].includes(initialTab))
      setTab(initialTab);
  }, [entryTarget, initialTab, setTab]);
  return (
    <View testID="nuni-workspace" style={s.page}>
      <View accessibilityRole="tablist" style={s.tabs}>
        {(
          [
            ['courses', '課程'],
            ['food', '點餐'],
            ['merchant', '店家'],
            ['account', '帳號'],
          ] as const
        ).map(([key, label]) => (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: tab === key }}
            onPress={() => setTab(key)}
            style={({ pressed }) => [s.tab, tab === key && s.selectedTab, pressed && s.tabPressed]}
          >
            <Text style={[s.tabText, tab === key && s.selectedTabText]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {navigation ? (
        <Pressable accessibilityRole="button" accessibilityLabel="探索這個工作區的 nuni 用法"
          onPress={() => safeNavigate(navigation, 'Explore', { workContext: tab === 'merchant' ? 'merchant' : 'student' })}
          style={s.exploreEntry}>
          <Text style={s.exploreEntryText}>探索更多用法</Text>
        </Pressable>
      ) : null}
      {tab === 'food' ? <NuniFood /> : null}
      {tab === 'courses' && isTronClassDataFetchEnabled('student-workspace') ? <View style={s.courseAction}>
        <Action label="開啟靜宜玩課雲" onPress={() => safeNavigate(navigation, 'TronClassWorkspace')} />
      </View> : null}
      <View
        style={[s.page, tab !== 'courses' && s.hidden]}
        accessibilityElementsHidden={tab !== 'courses'}
        importantForAccessibility={tab === 'courses' ? 'auto' : 'no-hide-descendants'}
      >
        {courseAccountChanged && (
          <Text accessibilityRole="alert" style={s.scopeNotice}>
            已切換 nuni 帳號，請從目前帳號的課程重新選擇作業。
          </Text>
        )}
        {/* A second Workspace can be pushed above this route by the assistant.
            Rebuild course editors from the shared draft and fresh server data
            on return, so a hidden old editor cannot overwrite newer input. */}
        {focused ? (
          <NuniCourses
            active={tab === 'courses'}
            initialWorkspaceId={initialWorkspaceId}
            initialAssignmentId={initialAssignmentId}
            initialMaterialId={initialMaterialId}
          />
        ) : null}
      </View>
      <View
        style={[s.page, tab !== 'merchant' && s.hidden]}
        accessibilityElementsHidden={tab !== 'merchant'}
        importantForAccessibility={tab === 'merchant' ? 'auto' : 'no-hide-descendants'}
      >
        {tab === 'merchant' ? <NuniMerchant /> : null}
      </View>
      <View
        style={[s.page, tab !== 'account' && s.hidden]}
        accessibilityElementsHidden={tab !== 'account'}
        importantForAccessibility={tab === 'account' ? 'auto' : 'no-hide-descendants'}
      >
        <Account onLogout={onLogout} />
      </View>
    </View>
  );
}

export function NuniWorkspaceScreen({
  route,
}: {
  route?: {
    params?: PreAuthStackParamList['NuniWorkspace'];
  };
} = {}) {
  const auth = useNuniSession();
  const haptics = useHaptics();
  const s = useThemeStyleSheet(createStyles);
  const params = route?.params;
  const courseAccountChanged = params?.assistantAccountId !== undefined &&
    params.assistantAccountId !== auth.session?.platformAccountId;
  const target = courseAccountChanged ? undefined : params;
  const navigation = React.useContext(NavigationContext);
  const campusCourseLogin = useRef(false);
  const courseHome = (!target?.tab || target.tab === 'courses') &&
    !target?.workspaceId && !target?.assignmentId && !target?.materialId;
  const tronClassEntry = target?.returnTo === 'TronClassWorkspace' && isTronClassDataFetchEnabled('student-workspace');
  const tronClassAttendanceEntry = tronClassEntry && target?.tronClassTab === 'attendance';
  const selectedSchool = useOptionalSchool();
  const latestSelection = useRef(selectedSchool);
  useLayoutEffect(() => { latestSelection.current = selectedSchool; }, [selectedSchool]);
  const campusEligible = isTronClassDataFetchEnabled('student-workspace') && !auth.session &&
    (!selectedSchool || (selectedSchool.selectionReady && (!selectedSchool.schoolId || selectedSchool.schoolId === 'pu')));
  const [campusReady, setCampusReady] = useState(false);
  const [campusChecked, setCampusChecked] = useState(false);
  useEffect(() => {
    let active = true;
    setCampusReady(false);
    setCampusChecked(false);
    if (campusEligible) {
      void isCampusAccountLoginAvailable().catch(() => false).then(ready => {
        if (active) { setCampusReady(ready); setCampusChecked(true); }
      });
    }
    return () => { active = false; };
  }, [campusEligible]);
  const campusPrimary = campusEligible && campusReady;
  const identity = useRef({ key: '', epoch: 0 });
  const identityKey = auth.session
    ? JSON.stringify([auth.session.platformAccountId, auth.session.context])
    : '';
  if (identity.current.key !== identityKey) {
    identity.current.key = identityKey;
    // Keep logout feedback visible while signed out, but never carry it into a
    // new login (including the same account with a new session context).
    if (identityKey) identity.current.epoch += 1;
  }
  const epoch = identity.current.epoch;
  const [actionState, setActionState] = useState({ epoch, label: '', error: '' });
  const action = actionState.epoch === epoch ? actionState.label : '';
  const actionError = actionState.epoch === epoch ? actionState.error : '';
  const resumeTronClass = (tronClassEntry || (campusCourseLogin.current && courseHome)) && !!auth.session && !auth.loading &&
    !auth.pendingLogout && !auth.error && !action && !actionError;
  useEffect(() => {
    if (!resumeTronClass || !navigation) return;
    const resume = () => {
      campusCourseLogin.current = false;
      const { index, routes } = navigation.getState();
      if (routes[index - 1]?.name === 'TronClassWorkspace') {
        navigation.goBack();
      } else {
        navigation.dispatch(CommonActions.setParams({ returnTo: undefined, tronClassTab: undefined }));
        safeNavigate(navigation, 'TronClassWorkspace', tronClassAttendanceEntry ? { tab: 'attendance' } : undefined);
      }
    };
    if (navigation.isFocused()) resume();
    else return navigation.addListener('focus', resume);
  }, [navigation, resumeTronClass, tronClassAttendanceEntry]);
  const active = useRef<{ epoch: number; id: number } | null>(null);
  const nextOperation = useRef(0);
  const mounted = useRef(true);
  const sessionDrafts = useNuniDraftScope();
  const localDrafts = useRef<NuniDraftScopeStore | null>(null);
  if (!localDrafts.current) localDrafts.current = new NuniDraftScopeStore();
  const draftStore = sessionDrafts ?? localDrafts.current;
  const drafts = useRef<NuniDraftScope | null>(null);
  const cleanupError = (ownerEpoch: number) => {
    if (!mounted.current || identity.current.epoch !== ownerEpoch) return;
    setActionState((previous) => ({
      epoch: ownerEpoch,
      label: previous.epoch === ownerEpoch ? previous.label : '',
      error: '已停止使用這個帳號，但未能清除裝置上的訂餐重試紀錄。',
    }));
  };
  // An unexpired same-account foreground refresh keeps the verified session mounted.
  // Confirmed logout, expiry or a changed account still drop the in-memory draft scope.
  if (auth.pendingLogout || (!auth.session && !auth.loading && !auth.error)) {
    draftStore.clear();
    if (drafts.current) {
      const accountId = drafts.current.accountId;
      drafts.current = null;
      void clearAllFoodPendingForAccount(accountId).catch(() => {
        cleanupError(epoch);
      });
    }
  }
  if (auth.session && !auth.loading && !auth.pendingLogout && !auth.error && !action) {
    drafts.current = draftStore.forAccount(auth.session.platformAccountId);
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      localDrafts.current?.clear();
    };
  }, []);
  const run = async (label: string, operation: () => Promise<unknown>) => {
    if (active.current?.epoch === epoch || !mounted.current) return;
    const id = ++nextOperation.current;
    active.current = { epoch, id };
    setActionState({ epoch, label, error: '' });
    try {
      await operation();
    } catch {
      if (mounted.current && identity.current.epoch === epoch && active.current?.id === id)
        setActionState({ epoch, label, error: '操作未完成，請確認連線後重試。' });
    } finally {
      if (active.current?.id === id) {
        active.current = null;
        if (mounted.current && identity.current.epoch === epoch)
          setActionState((previous) => ({ ...previous, label: '' }));
      }
    }
  };
  const logout = () => {
    const accountId = drafts.current?.accountId ?? auth.session?.platformAccountId;
    draftStore.clear();
    drafts.current = null;
    void run('正在登出…', async () => {
      // Revoke authentication immediately. Slow or unavailable device storage
      // must not postpone logout; both promises get rejection handlers together.
      const logoutResult = auth.logout();
      const cleanup = accountId ? clearAllFoodPendingForAccount(accountId) : Promise.resolve();
      const [session, storage] = await Promise.allSettled([logoutResult, cleanup]);
      if (session.status === 'rejected') throw session.reason;
      if (storage.status === 'rejected') cleanupError(epoch);
    });
  };
  const merchantEntry = target?.tab === 'merchant';
  const foodEntry = target?.tab === 'food';
  const accountEntry = target?.tab === 'account';
  const openWeb = () => {
    const path = tronClassEntry
      ? `/classroom/login?returnUrl=${encodeURIComponent(tronClassWorkspaceReturnPath(tronClassAttendanceEntry ? 'attendance' : undefined))}`
      : merchantEntry
        ? '/merchant'
        : target?.tab === 'courses'
          ? '/classroom/login'
          : foodEntry
            ? '/login?returnUrl=%2Ffood'
            : accountEntry
              ? '/login?returnUrl=%2Fclassroom%2Faccount'
              : '/login';
    void run('正在開啟網頁…', () => Linking.openURL(`https://nuni.tw${path}`));
  };
  if (auth.loading || action)
    return (
      <View
        testID="nuni-workspace"
        style={s.center}
        accessibilityRole="progressbar"
        accessibilityLabel={action || '正在確認 nuni 帳號'}
      >
        <ActivityIndicator color={theme.colors.accent} />
        <Text style={s.body}>{action || '正在確認 nuni 帳號…'}</Text>
      </View>
    );
  if (auth.pendingLogout || auth.error || actionError)
    return (
      <View testID="nuni-workspace" style={s.center}>
        <Text accessibilityRole="header" style={s.heading}>
          {auth.pendingLogout ? '登出尚未完成' : '目前無法確認登入狀態'}
        </Text>
        <Text accessibilityRole="alert" style={s.error}>
          {auth.error || actionError || '請重試以結束這次登入。'}
        </Text>
        <Action
          label={auth.pendingLogout ? '重試登出' : '重新確認登入狀態'}
          onPress={auth.pendingLogout ? logout : () => void run('正在確認…', auth.refresh)}
        />
        <Text style={s.note}>也可以使用網頁版；網頁會另外確認瀏覽器的登入狀態。</Text>
        <Action label="開啟網頁版登入" onPress={openWeb} />
      </View>
    );
  if (resumeTronClass)
    return <ActivityIndicator accessibilityLabel="正在返回靜宜玩課雲" />;
  if (auth.session)
    return (
      <NuniDraftProvider cache={drafts.current!.cache}>
        <SignedInWorkspace
          key={`${auth.session.platformAccountId}:${auth.session.context}:${drafts.current!.revision}`}
          onLogout={logout}
          initialTab={courseAccountChanged ? 'courses' : target?.tab}
          entryTarget={target}
          courseAccountChanged={courseAccountChanged}
          initialWorkspaceId={target?.workspaceId}
          initialAssignmentId={target?.assignmentId}
          initialMaterialId={target?.materialId}
        />
      </NuniDraftProvider>
    );
  const capability = getGoogleCredentialCapability();
  return (
    <ScrollView testID="nuni-workspace" contentContainerStyle={s.content}>
      <Text accessibilityRole="header" style={s.heading}>
        登入或建立帳號
      </Text>
      {campusPrimary ? (
        <CampusCredentials submit={input => void run('正在登入 TronClass…', async () => {
          campusCourseLogin.current = courseHome;
          if ((await auth.signIn(input)) !== 'signed-in' || !mounted.current) return;
          const browsing = latestSelection.current;
          if (browsing?.selectionReady && !browsing.schoolId) {
            browsing.setSelection({ schoolId: 'pu', code: 'PU' });
          }
          haptics.success();
        })} />
      ) : campusEligible && !campusChecked ? (
        <ActivityIndicator accessibilityLabel="正在確認 TronClass 登入方式" />
      ) : (
        <Text style={s.body}>App 和網頁版使用同一個 Google 帳號。首次使用 Google 繼續時會建立帳號；再次登入會回到原本的帳號。</Text>
      )}
      <View style={s.panel}>
        <Text style={s.title}>
          {tronClassEntry ? '靜宜玩課雲' : merchantEntry ? '店家進駐與門市管理' : foodEntry ? '點餐與訂單' : accountEntry ? '帳號與資格' : '從你的課程開始'}
        </Text>
        <Text style={s.body}>
          {tronClassEntry
            ? '登入後會回到靜宜玩課雲查看課程。'
            : merchantEntry
              ? '新店家可在登入後申請進駐。門市負責人請用原申請帳號查進度或管理門市。店員請向負責人確認登入方式。'
              : foodEntry
                ? '登入後回到點餐頁；可用服務依店家實際開放狀態顯示。'
                : accountEntry
                  ? '登入後查看你的學校資格、申請進度與帳號設定。'
                  : '學生可加入老師的課程與繳交作業。教師可建立課程，或進入獲授權的課班。'}
        </Text>
        {capability.available ? (
          <Action
            label={campusPrimary ? '已綁定 Google？使用 Google 登入' : '使用 Google 繼續'}
            onPress={() =>
              void run('正在登入…', async () => {
                // Success is felt only once the provider has verified and stored the session.
                if ((await auth.signIn()) === 'signed-in' && mounted.current) haptics.success();
              })
            }
          />
        ) : (
          <>
            <Text style={s.body}>
              這個 App 版本目前無法使用 Google 登入，請更新 App 或使用網頁版。
            </Text>
            <Action label="開啟網頁版登入" onPress={openWeb} />
          </>
        )}
      </View>
    </ScrollView>
  );
}

const createStyles = () =>
  StyleSheet.create({
    exploreEntry: { minHeight: 44, paddingHorizontal: 20, paddingVertical: 10, alignSelf: 'flex-end', justifyContent: 'center' },
    exploreEntryText: { color: theme.colors.accent, fontSize: 14, lineHeight: 22 },
    page: { flex: 1, backgroundColor: theme.colors.bg },
    content: { flexGrow: 1, padding: 24, gap: 18, paddingBottom: 48 },
    scopeNotice: { paddingHorizontal: 20, paddingTop: 8, color: theme.colors.text, fontSize: 14, lineHeight: 22 },
    center: {
      flex: 1,
      backgroundColor: theme.colors.bg,
      justifyContent: 'center',
      padding: 28,
      gap: 18,
    },
    heading: { fontFamily: pageTitleFont, color: theme.colors.text, fontSize: 26, lineHeight: 36, fontWeight: '600' },
    title: { color: theme.colors.text, fontSize: 17, lineHeight: 25, fontWeight: '600' },
    body: { color: theme.colors.textSecondary, fontSize: 15, lineHeight: 24 },
    note: { color: theme.colors.muted, fontSize: 13, lineHeight: 22 },
    error: { color: theme.colors.danger, fontSize: 15, lineHeight: 24 },
    input: {
      minHeight: 48,
      borderWidth: 1,
      borderColor: theme.colors.muted,
      borderRadius: 8,
      padding: 12,
      color: theme.colors.text,
      backgroundColor: theme.colors.bg,
      fontSize: 16,
    },
    panel: {
      paddingTop: 16,
      gap: 14,
      borderTopWidth: 1,
      borderTopColor: theme.colors.border,
    },
    membership: {
      gap: 4,
      paddingVertical: 12,
      borderTopWidth: 1,
      borderTopColor: theme.colors.border,
    },
    button: {
      minHeight: 48,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: theme.colors.accent,
      borderRadius: 8,
      padding: 14,
    },
    buttonPressed: { backgroundColor: theme.colors.accentHover },
    buttonText: { color: theme.colors.onAccent, fontSize: 15, fontWeight: '600' },
    disabled: { opacity: 0.5 },
    tabs: {
      flexDirection: 'row',
      paddingHorizontal: 12,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.border,
    },
    tab: {
      flex: 1,
      minHeight: 48,
      justifyContent: 'center',
      alignItems: 'center',
      borderBottomWidth: 2,
      borderBottomColor: 'transparent',
    },
    selectedTab: { borderBottomColor: theme.colors.accent },
    tabPressed: { backgroundColor: theme.colors.surfaceInteractive },
    tabText: { color: theme.colors.textSecondary, fontSize: 15 },
    selectedTabText: { color: theme.colors.text, fontWeight: '600' },
    courseAction: { paddingHorizontal: 16, paddingVertical: 8 },
    hidden: { display: 'none' },
  });
