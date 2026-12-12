import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import { getPublicSchoolInfo } from '@campus/shared/src/publicSchoolInfo';
import { getSchoolTronClassEntry } from '@campus/shared/src/schoolLearningPlatforms';
import { isProvidenceSchoolId, toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { useI18n } from '../i18n';
import { useAuth } from '../state/auth';
import { useNuniSession } from '../state/nuniSession';
import { useSchool } from '../state/school';
import { useI18n } from '../i18n';
import { SchoolBrowsingControl } from '../components/SchoolBrowsingControl';
import { CampusSessionGoogleLink } from './tronclass/CampusAccountEntry';
import { CampusTimetable } from './tronclass/CampusTimetable';
import { TodayTimetablePanel } from '../components/TodayTimetablePanel';
import { WorkspaceStart } from '../components/WorkspaceStart';
import {
  getSchoolLoginAvailabilityState,
  loadSchoolLoginProviderKinds,
} from '../services/schoolLoginAvailability';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import { safeNavigate } from '../utils/safeNavigate';
import { theme } from '../ui/theme';
import { pageTitleFont } from '../ui/styles';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import type { PreAuthStackParamList } from './preAuthTypes';

/*
 * 訪客與只登入 nuni 帳號時，四個分頁的首頁（「助理」沿用 ExploreScreen，「我的」沿用 LoginLanding）。
 * 這些畫面只放公開內容、本機資料與 nuni 帳號內容；學校資料一律由學校 session 守門。
 * 校方課表與課務由 CampusTimetable 核對 TronClass 登入工作階段後顯示。
 */

type Navigation = Parameters<typeof safeNavigate>[0];

function usePlatformReady() {
  const platform = useNuniSession();
  const ready = !!platform.session && !platform.loading && !platform.error && !platform.pendingLogout;
  return { platform, ready };
}

function useBrowsingSchool() {
  const { school, selectionReady } = useSchool();
  return { school, selectionReady, hasSchool: selectionReady !== false && Boolean(school.id) };
}

function Row({
  testID,
  title,
  detail,
  onPress,
  divider,
}: {
  testID?: string;
  title: string;
  detail?: string;
  onPress: () => void;
  divider?: boolean;
}) {
  const s = useThemeStyleSheet(createStyles);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={detail}
      onPress={onPress}
      style={({ pressed }) => [s.row, divider && s.rowDivider, pressed && s.pressed]}
    >
      <View style={s.rowCopy}>
        <Text style={s.rowTitle}>{title}</Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={theme.colors.muted} />
    </Pressable>
  );
}

type SchoolConnectionState =
  | { kind: 'restoring' }
  | { kind: 'expired' }
  | { kind: 'other-school'; schoolId: string; schoolName?: string }
  | { kind: 'no-school' }
  | { kind: 'checking' }
  | { kind: 'available' }
  | { kind: 'error' }
  | { kind: 'unavailable' };

/**
 * 「連接學校帳號」說明與入口。只決定要顯示哪個入口；真正的學校資料仍只在
 * hasReadySchoolSession 成立、App 換成學校殼層後才會載入，授權由伺服器把關。
 */
export function SchoolConnectionCard({
  navigation,
  feature,
  testID = 'school-connection-card',
}: {
  navigation: Navigation;
  /** 需要學校連線的內容，例如「學校課表、成績與學業總覽」。 */
  feature: string;
  testID?: string;
}) {
  const s = useThemeStyleSheet(createStyles);
  const auth = useAuth();
  const { school, schoolId, setSelection } = useSchool();
  const { hasSchool } = useBrowsingSchool();
  const [, refreshProviders] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (!hasSchool) return;
    let active = true;
    const pending = loadSchoolLoginProviderKinds(school.id);
    refreshProviders((revision) => revision + 1);
    void pending.then(() => {
      if (active) refreshProviders((revision) => revision + 1);
    });
    return () => {
      active = false;
    };
  }, [hasSchool, school.id, attempt]);

  const accountSchoolId =
    auth.user && auth.profile && auth.profile.uid === auth.user.uid
      ? toPublicSchoolId(auth.profile.schoolId)
      : null;
  let state: SchoolConnectionState;
  if (auth.loading || auth.profileLoading) state = { kind: 'restoring' };
  else if (auth.tokenExpired && !!auth.user && !auth.user.isAnonymous) state = { kind: 'expired' };
  else if (accountSchoolId && accountSchoolId !== toPublicSchoolId(schoolId))
    state = { kind: 'other-school', schoolId: accountSchoolId, schoolName: getPublicSchoolInfo(accountSchoolId)?.name };
  else if (!hasSchool) state = { kind: 'no-school' };
  else {
    const availability = getSchoolLoginAvailabilityState(school.id);
    state =
      availability === 'available'
        ? { kind: 'available' }
        : availability === 'error'
          ? { kind: 'error' }
          : availability === 'unavailable'
            ? { kind: 'unavailable' }
            : { kind: 'checking' };
  }

  const signInAgain = async () => {
    setSigningOut(true);
    try {
      // 與學校連線過期提示相同：有未同步的離線資料時先詢問。
      await auth.signOutWithWarning();
    } finally {
      setSigningOut(false);
    }
  };

  const importAction = (
    <Pressable
      testID="school-connection-import"
      accessibilityRole="button"
      onPress={() => safeNavigate(navigation, 'PersonalImport', { kind: 'timetable' })}
      style={({ pressed }) => [s.secondaryAction, pressed && s.pressed]}
    >
      <Text style={s.secondaryActionText}>匯入課表、成績或活動</Text>
    </Pressable>
  );

  let detail: React.ReactNode = null;
  switch (state.kind) {
    case 'restoring':
    case 'checking':
      detail = (
        <Text style={s.status}>
          {state.kind === 'restoring' ? '正在確認學校連線…' : '正在確認學校登入方式…'}
        </Text>
      );
      break;
    case 'expired':
      detail = (
        <>
          <Text style={s.body}>
            {ACCOUNT_TERMS.schoolConnection}已過期，學校資料先鎖住；重新登入學校帳號後即可繼續。
          </Text>
          <Pressable
            testID="school-connection-sign-in-again"
            accessibilityRole="button"
            accessibilityState={{ disabled: signingOut, busy: signingOut }}
            disabled={signingOut}
            onPress={() => void signInAgain()}
            style={({ pressed }) => [s.primaryButton, (pressed || signingOut) && s.pressed]}
          >
            <Text style={s.primaryButtonText}>重新登入學校帳號</Text>
          </Pressable>
        </>
      );
      break;
    case 'other-school':
      detail = (
        <>
          <Text style={s.body}>
            {state.schoolName
              ? `你連接的是${state.schoolName}的學校帳號。學校資料只在瀏覽${state.schoolName}時顯示。`
              : '你連接的學校帳號不屬於目前瀏覽的學校。學校資料只在瀏覽帳號所屬學校時顯示。'}
          </Text>
          {state.schoolName ? (
            <Pressable
              testID="school-connection-switch-school"
              accessibilityRole="button"
              onPress={() =>
                setSelection({ schoolId: state.schoolId, code: '', schoolName: state.schoolName! })
              }
              style={({ pressed }) => [s.primaryButton, pressed && s.pressed]}
            >
              <Text style={s.primaryButtonText}>切換至{state.schoolName}</Text>
            </Pressable>
          ) : null}
        </>
      );
      break;
    case 'no-school':
      detail = (
        <>
          <Text style={s.body}>先選擇要瀏覽的學校，再確認能否連接學校帳號。</Text>
          <View style={s.control}>
            <SchoolBrowsingControl compact />
          </View>
        </>
      );
      break;
    case 'available':
      detail = (
        <Pressable
          testID="school-connect-start"
          accessibilityRole="button"
          onPress={() => safeNavigate(navigation, 'SSOLogin')}
          style={({ pressed }) => [s.primaryButton, pressed && s.pressed]}
        >
          <Text style={s.primaryButtonText}>連接學校帳號</Text>
        </Pressable>
      );
      break;
    case 'error':
      detail = (
        <>
          <Text accessibilityRole="alert" style={s.body}>
            暫時無法確認學校登入方式，可以稍後再試，或先手動匯入。
          </Text>
          <Pressable
            testID="school-connection-retry"
            accessibilityRole="button"
            onPress={() => setAttempt((value) => value + 1)}
            style={({ pressed }) => [s.secondaryAction, pressed && s.pressed]}
          >
            <Text style={s.secondaryActionText}>重新確認學校登入</Text>
          </Pressable>
          {importAction}
        </>
      );
      break;
    case 'unavailable':
      detail = (
        <>
          <Text style={s.body}>
            {school.name}目前尚未開放學校帳號登入。可以先手動匯入課表、成績或活動，不必提供校務密碼。
          </Text>
          {importAction}
        </>
      );
      break;
  }

  return (
    <View testID={testID} style={s.card}>
      <Text accessibilityRole="header" style={s.cardHeading}>
        連接學校帳號
      </Text>
      <Text style={s.body}>
        {feature}需要連接學校帳號後才能使用。{ACCOUNT_TERMS.platformAccount}與公開服務不受影響。
      </Text>
      {detail}
    </View>
  );
}

function PageHeading({ title }: { title: string }) {
  const s = useThemeStyleSheet(createStyles);
  const { school, hasSchool } = useBrowsingSchool();
  return (
    <View style={s.hero}>
      {hasSchool ? <Text style={s.contextLine}>{school.name}</Text> : null}
      <Text accessibilityRole="header" style={s.heading}>
        {title}
      </Text>
    </View>
  );
}

type HomeProps<Route extends keyof PreAuthStackParamList> = NativeStackScreenProps<
  PreAuthStackParamList,
  Route
>;

/** 「今天」：今天的課表、個人行事曆與公開公告活動。 */
export function PublicTodayHomeScreen({ navigation }: HomeProps<'PublicTodayHome'>) {
  const s = useThemeStyleSheet(createStyles);
  const { language } = useI18n();
  const { platform, ready: platformReady } = usePlatformReady();
  const { school, selectionReady, hasSchool } = useBrowsingSchool();
  const session = platform.session;
  const isSessionCurrent = platform.isSessionCurrent;
  const openCoursework = useCallback(
    (prompt: string) => {
      if (session && session.expiresAt > Date.now() && isSessionCurrent(session.platformAccountId, session.context)) {
        safeNavigate(navigation, 'NuniTimetableAssistant', { prompt });
      }
    },
    [session, isSessionCurrent, navigation],
  );

  return (
    <SafeAreaView testID="public-today" edges={['top', 'left', 'right']} style={s.page}>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <View style={s.control}>
          <SchoolBrowsingControl compact />
        </View>
        <PageHeading title={language === 'en' ? 'Today' : '今天'} />
        <View style={s.list}>
          <Row title={language === 'en' ? 'Ask Nuni' : '問 nuni'} testID="public-today-ask" onPress={() => safeNavigate(navigation, platformReady ? 'NuniTimetableAssistant' : 'AIChat')} />
          <Row title={language === 'en' ? 'Settings' : '設定'} testID="public-today-settings" onPress={() => safeNavigate(navigation, 'DeviceSettings')} />
        </View>
        {selectionReady && <>
          <CampusSessionGoogleLink schoolId={school.id} />
          <CampusTimetable schoolId={school.id} />
        </>}
        {!platformReady ? (
          <View style={s.notice} testID="public-today-account">
            <Text
              style={s.rowTitle}
              accessibilityHint="登入後，課程與作業、課表助理會出現在「課務」。"
            >
              {ACCOUNT_TERMS.platformAccount}與學校帳號都在「我的」
            </Text>
            <Pressable
              testID="public-today-open-me"
              accessibilityRole="button"
              onPress={() => safeNavigate(navigation, 'PublicMe')}
              style={({ pressed }) => [s.secondaryAction, pressed && s.pressed]}
            >
              <Text style={s.secondaryActionText}>前往「我的」</Text>
            </Pressable>
          </View>
        ) : null}
        {hasSchool ? (
          <View style={s.section}>
            <TodayTimetablePanel
              assistantAccountId={platformReady ? session?.platformAccountId : undefined}
              onAskCoursework={platformReady ? openCoursework : undefined}
              eventAction={
                platformReady && session
                  ? {
                      accountId: session.platformAccountId,
                      expiresAt: session.expiresAt,
                      open: (eventId, eventScope) => {
                        const current = platform.session;
                        if (current && platform.isSessionCurrent(current.platformAccountId, current.context))
                          safeNavigate(navigation, 'PersonalCalendar', { eventId, eventScope });
                      },
                    }
                  : undefined
              }
              onOpenImport={() => safeNavigate(navigation, 'PersonalImport', { kind: 'timetable' })}
              onOpenTimetable={(term) =>
                safeNavigate(navigation, 'PersonalTimetable', term ? { term } : undefined)
              }
            />
          </View>
        ) : null}
        <View style={s.section}>
          <Text accessibilityRole="header" style={s.sectionTitle}>
            行事曆與校園消息
          </Text>
          <View style={s.list}>
            <Row testID="public-today-appearance" title={language === 'en' ? 'Appearance and language' : '外觀與語言'} onPress={() => safeNavigate(navigation, 'DeviceSettings')} />
            <Row testID="public-today-calendar" title="個人行事曆" onPress={() => safeNavigate(navigation, 'PersonalCalendar')} />
            <Row
              testID="public-today-announcements"
              title="公開公告"
              divider
              onPress={() => safeNavigate(navigation, '公告總覽')}
            />
            <Row
              testID="public-today-events"
              title="校園活動"
              divider
              onPress={() => safeNavigate(navigation, '活動總覽')}
            />
            <Row
              testID="public-today-community"
              title={language === 'en' ? 'Community' : '交流'}
              divider
              onPress={() => safeNavigate(navigation, 'PublicConnectHome')}
            />
          </View>
        </View>
        <View style={s.section}>
          <WorkspaceStart
            navigation={navigation}
            scope={JSON.stringify([
              session?.platformAccountId,
              session?.context,
              platform.pendingLogout,
              platform.error,
              school.id,
              selectionReady,
            ])}
            assistantRoute={platformReady ? 'NuniTimetableAssistant' : 'AIChat'}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

/** 「課務」包含 TronClass 課程、nuni 課程工作區、課表助理和個人課表。 */
export function PublicLearnHomeScreen({ navigation }: HomeProps<'PublicLearnHome'>) {
  const s = useThemeStyleSheet(createStyles);
  const { platform, ready: platformReady } = usePlatformReady();
  const { school, selectionReady, hasSchool } = useBrowsingSchool();
  const tronClass = hasSchool ? getSchoolTronClassEntry(school.id, school.name) : null;
  const campusLogin = selectionReady && platformReady && !!platform.session?.courseworkRevision &&
    (!hasSchool || isProvidenceSchoolId(school.id));
  const hasWorkspace = isTronClassDataFetchEnabled('student-workspace') &&
    (campusLogin || (!!tronClass && isProvidenceSchoolId(school.id)));

  return (
    <SafeAreaView testID="public-learn" edges={['top', 'left', 'right']} style={s.page}>
      <ScrollView contentContainerStyle={s.content}>
        <PageHeading title="課務" />
        {hasWorkspace && <CampusTimetable schoolId={school.id} view="coursework" />}
        <View style={s.section}>
          <Text accessibilityRole="header" style={s.sectionTitle}>
            {ACCOUNT_TERMS.dailyWork}
          </Text>
          <View style={s.list}>
            <Row
              testID="public-learn-workspace"
              title={ACCOUNT_TERMS.dailyWork}
              detail={
                platformReady
                  ? '查看 nuni 課程、作業與公告'
                  : `登入${ACCOUNT_TERMS.platformAccount}後使用`
              }
              onPress={() => safeNavigate(navigation, 'NuniWorkspace', { tab: 'courses' })}
            />
            {platformReady ? (
              <Row
                testID="public-learn-assistant"
                title="課業助理"
                detail="問今天的課與作業"
                divider
                onPress={() => safeNavigate(navigation, 'NuniTimetableAssistant')}
              />
            ) : null}
            {hasWorkspace ? (
              <>
                <Row
                  testID="public-learn-tronclass"
                  title="在 nuni 連接靜宜玩課雲"
                  detail="使用靜宜 TronClass 帳號登入後查看課程。"
                  divider
                  onPress={() => safeNavigate(navigation, 'TronClassWorkspace')}
                />
                <Row
                  testID="public-learn-tronclass-attendance"
                  title="TronClass 點名"
                  divider
                  onPress={() => safeNavigate(navigation, 'TronClassWorkspace', { tab: 'attendance' })}
                />
              </>
            ) : null}
          </View>
        </View>
        <View style={s.section}>
          <Text accessibilityRole="header" style={s.sectionTitle}>
            我的課表
          </Text>
          <View style={s.list}>
            <Row testID="public-learn-timetable" title="我的課表" onPress={() => safeNavigate(navigation, 'PersonalTimetable')} />
            <Row
              testID="public-learn-import"
              title="匯入課表、成績或活動"
              detail="支援 HTML、截圖、PDF、CSV，不必提供校務密碼。"
              divider
              onPress={() => safeNavigate(navigation, 'PersonalImport', { kind: 'timetable' })}
            />
            <Row
              testID="public-learn-calendar"
              title="個人行事曆"
              divider
              onPress={() => safeNavigate(navigation, 'PersonalCalendar')}
            />
            <Row
              testID="public-learn-catalog"
              title="課綱查詢"
              divider
              onPress={() => safeNavigate(navigation, 'CourseCatalog')}
            />
          </View>
        </View>
        <View style={s.section}>
          <SchoolConnectionCard navigation={navigation}
            feature={campusLogin ? '學業總覽與校內課程群組' : '學校課表、成績、學業總覽與校內課程群組'} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

/** 平台交流不需要先連接學校帳號；校園公告與活動沿用各目的頁的校園範圍。 */
export function PublicConnectHomeScreen({ navigation }: HomeProps<'PublicConnectHome'>) {
  const s = useThemeStyleSheet(createStyles);
  const { language } = useI18n();
  const english = language === 'en';
  const open = (path: string) => Linking.openURL('https://nuni.tw' + path).catch(() =>
    Alert.alert(english ? 'Could not open the page' : '無法開啟頁面'));
  return (
    <SafeAreaView testID="public-connect" edges={['top', 'left', 'right']} style={s.page}>
      <ScrollView contentContainerStyle={s.content}>
        <PageHeading title={english ? 'Community' : '交流'} />
        <View style={s.list}>
          <Row testID="public-connect-board" title={english ? 'Campus board' : '交流看板'} onPress={() => void open('/connect')} />
          <Row testID="public-connect-dms" title={english ? 'Platform messages' : '平台訊息'} onPress={() => void open('/dms?inbox=platform')} />
          <Row testID="public-connect-notifications" title={english ? 'Notifications' : '通知'} onPress={() => void open('/messages?inbox=platform')} />
        </View>
        <View style={s.section}>
          <Text accessibilityRole="header" style={s.sectionTitle}>
            不必登入也能看
          </Text>
          <View style={s.list}>
            <Row
              testID="public-connect-announcements"
              title="公開公告"
              onPress={() => safeNavigate(navigation, '公告總覽')}
            />
            <Row
              testID="public-connect-events"
              title="校園活動"
              divider
              onPress={() => safeNavigate(navigation, '活動總覽')}
            />
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

/** 公開殼層開啟需要學校連線的頁面（例如學校深層連結）時的替代說明，不顯示任何學校內容。 */
export function SchoolConnectionScreen({ navigation, route }: HomeProps<'SchoolConnection'>) {
  const s = useThemeStyleSheet(createStyles);
  return (
    <ScrollView testID="school-connection-required" style={s.page} contentContainerStyle={s.content}>
      <SchoolConnectionCard navigation={navigation} feature={route.params?.feature ?? '這個頁面'} />
    </ScrollView>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    content: {
      paddingHorizontal: 22,
      paddingTop: 12,
      paddingBottom: 32,
      width: '100%',
      maxWidth: 640,
      alignSelf: 'center',
    },
    control: { marginTop: 4 },
    hero: { paddingTop: 20, paddingBottom: 8 },
    contextLine: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '500',
      marginBottom: 6,
    },
    heading: {
      fontFamily: pageTitleFont,
      color: theme.colors.text,
      fontSize: 32,
      fontWeight: '700',
      lineHeight: 42,
      letterSpacing: -0.7,
    },
    notice: {
      marginTop: 16,
      padding: 14,
      borderRadius: 10,
      backgroundColor: theme.colors.surface2,
    },
    section: { marginTop: 24 },
    sectionTitle: {
      color: theme.colors.text,
      fontSize: 17,
      lineHeight: 24,
      fontWeight: '700',
      letterSpacing: -0.2,
      paddingBottom: 8,
    },
    list: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
    },
    row: {
      minHeight: 52,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 2,
    },
    rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.border },
    rowCopy: { flex: 1, minWidth: 0 },
    rowTitle: { color: theme.colors.text, fontSize: 15, fontWeight: '600', lineHeight: 22 },
    card: {
      marginTop: 16,
      padding: 16,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    cardHeading: { color: theme.colors.text, fontSize: 18, lineHeight: 26, fontWeight: '700' },
    body: { color: theme.colors.textSecondary, fontSize: 14, lineHeight: 23, marginTop: 8 },
    status: { color: theme.colors.muted, fontSize: 13, lineHeight: 20, marginTop: 10 },
    primaryButton: {
      backgroundColor: theme.colors.accent,
      minHeight: 48,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 18,
      paddingVertical: 12,
      borderRadius: 8,
      marginTop: 14,
    },
    primaryButtonText: { color: theme.colors.onAccent, fontSize: 15, fontWeight: '600', textAlign: 'center' },
    secondaryAction: {
      minHeight: 44,
      justifyContent: 'center',
      paddingVertical: 10,
      paddingHorizontal: 14,
      marginTop: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    secondaryActionText: { color: theme.colors.accent, fontSize: 14, fontWeight: '600', textAlign: 'center' },
    pressed: { opacity: 0.7 },
  });
