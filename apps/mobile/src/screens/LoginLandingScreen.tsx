import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { exploreCampusServices, guestCampusServices } from './guestCampusServices';
import { safeNavigate } from '../utils/safeNavigate';
import { theme } from '../ui/theme';
import { pageTitleFont } from '../ui/styles';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { ActionPressable } from '../ui/interactive/ActionPressable';
import { FadeIn, useAnimateNextLayout, useStagger } from '../ui/motion';
import { useNuniSession } from '../state/nuniSession';
import { useSchool } from '../state/school';
import { SchoolBrowsingControl } from '../components/SchoolBrowsingControl';
import { DisclosureChevron } from '../components/DisclosureChevron';
import { TodayTimetablePanel, type LandingClassCue } from '../components/TodayTimetablePanel';
import { SchoolPortalImportEntry } from '../components/SchoolPortalImport';
import { WorkspaceStart } from '../components/WorkspaceStart';
import {
  getSchoolLoginAvailabilityState,
  isSchoolLoginEntryAvailable,
  loadSchoolLoginProviderKinds,
} from '../services/schoolLoginAvailability';
import {
  getSchoolTronClassEntry,
  TRONCLASS_LOGIN_DIRECTORY,
} from '@campus/shared/src/schoolLearningPlatforms';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import {
  webBrowserOpenWithPuTronClassGate,
  webViewShouldAllowRequestUrl,
} from '../services/tronClassWebUiGate';
import {
  ACCOUNT_TERMS,
  accountWorkAccessGuideFor,
  type AccountWorkAccessGuideEntry,
  type AccountWorkRole,
} from '@campus/shared/src/accountWork';
import { useAccountWork } from '../hooks/useAccountWork';
import { useI18n } from '../i18n';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** Public services on the landing: the three guest shortcuts first, then the school directory. */
const landingServiceDetails: Partial<Record<string, string>> = {
  StudentCard: '出示學生證，或核對對方的校園身分',
  Dormitory: '設備問題僅存為個人備忘',
};
type LandingService = { route: string; title: string; icon: IconName };
const landingServices: readonly LandingService[] = [
  ...guestCampusServices,
  ...(['SchoolInfo', 'StudentCard', '公告總覽', '活動總覽', 'CourseCatalog', 'Health', 'Dormitory', 'Career'] as const)
    .map((route) => exploreCampusServices.find((service) => service.route === route)!),
];

async function openStaffLogin(path: string) {
  const url = `https://nuni.tw${path}`;
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert('無法開啟登入頁', `請使用瀏覽器開啟 ${url}`);
  }
}

async function openTronClassDirectory() {
  if (!(await webBrowserOpenWithPuTronClassGate(TRONCLASS_LOGIN_DIRECTORY.url))) {
    Alert.alert('無法開啟 TronClass 官網', `請使用瀏覽器開啟 ${TRONCLASS_LOGIN_DIRECTORY.url}`);
  }
}

type Styles = ReturnType<typeof createStyles>;

/** Full-width list row: colour-only press feedback, trailing chevron or ↗ for external links. */
function LandingRow({
  title,
  detail,
  icon,
  external = false,
  first = false,
  styles: s,
  ...props
}: Omit<React.ComponentProps<typeof ActionPressable>, 'style' | 'children'> & {
  title: string;
  detail?: string;
  icon?: IconName;
  external?: boolean;
  first?: boolean;
  styles: Styles;
}) {
  return (
    <ActionPressable
      accessibilityRole={external ? 'link' : 'button'}
      accessibilityLabel={title}
      accessibilityHint={detail}
      {...props}
      pressScale={1}
      style={({ pressed }) => [s.row, !first && s.rowDivider, pressed && s.rowPressed]}
    >
      {icon ? (
        <View style={s.rowIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Ionicons name={icon} size={18} color={theme.colors.accent} />
        </View>
      ) : null}
      <View style={s.rowCopy}>
        <Text style={s.rowTitle}>{title}</Text>
      </View>
      {external ? (
        <Text style={s.rowExternal} accessibilityElementsHidden importantForAccessibility="no">↗</Text>
      ) : (
        <Ionicons name="chevron-forward" size={16} color={theme.colors.muted} />
      )}
    </ActionPressable>
  );
}

export default function LoginLandingScreen() {
  const { language } = useI18n();
  const navigation = useNavigation();
  const auth = useNuniSession();
  const { school, selectionReady } = useSchool();
  const s = useThemeStyleSheet(createStyles);
  const stagger = useStagger();
  const animateLayout = useAnimateNextLayout();
  const [showMore, setShowMore] = useState(false);
  const [, refreshProviders] = useState(0);
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0);
  const hasSchool = selectionReady !== false && Boolean(school.id);
  const schoolEntry = hasSchool && isSchoolLoginEntryAvailable(school.id);
  const schoolLoginState = hasSchool ? getSchoolLoginAvailabilityState(school.id) : 'unavailable';
  const checkingSchoolLogin = schoolLoginState === 'unknown' || schoolLoginState === 'loading';
  const platformReady = !!auth.session && !auth.loading && !auth.error && !auth.pendingLogout;
  const [classCue, setClassCue] = useState<LandingClassCue | null>(null);
  const [showWorkEntries, setShowWorkEntries] = useState(false);
  const work = useAccountWork(auth);
  const teachingCourses = work.evidence?.teaching.status === 'ok' ? work.evidence.teaching.items : [];
  const accessGuide = accountWorkAccessGuideFor(platformReady ? work : { roles: [] });
  const openWork = (role: AccountWorkRole) => {
    switch (role.id) {
      case 'teaching':
        safeNavigate(
          navigation,
          'NuniWorkspace',
          teachingCourses.length === 1
            ? { tab: 'courses', workspaceId: teachingCourses[0].courseId }
            : { tab: 'courses' },
        );
        return;
      case 'merchant':
        safeNavigate(navigation, 'NuniWorkspace', { tab: 'merchant' });
        return;
      case 'school':
        void openStaffLogin('/teacher');
        return;
      case 'platform':
        void openStaffLogin('/admin');
        return;
      default: {
        const _never: never = role.id;
        return _never;
      }
    }
  };
  const openGuide = (entry: AccountWorkAccessGuideEntry) => {
    if ('webPath' in entry) void openStaffLogin(entry.webPath);
    else safeNavigate(navigation, 'NuniWorkspace', { tab: entry.id === 'merchant' ? 'merchant' : 'courses' });
  };
  const session = auth.session;
  const isSessionCurrent = auth.isSessionCurrent;
  const openCoursework = useCallback((prompt: string) => {
    if (session && session.expiresAt > Date.now() && isSessionCurrent(session.platformAccountId, session.context)) {
      safeNavigate(navigation, 'NuniTimetableAssistant', { prompt });
    }
  }, [session, isSessionCurrent, navigation]);
  const currentClassCue = platformReady && session && session.expiresAt > Date.now() && hasSchool &&
    classCue?.accountId === session.platformAccountId && classCue.schoolId === school.id ? classCue : null;
  const accountActionLabel = platformReady
    ? '回到我的課程'
    : auth.loading
      ? '確認登入帳號'
      : auth.pendingLogout
        ? '處理未完成的登出'
        : auth.error
          ? '查看登入問題'
          : '登入或建立帳號';
  const catalogTronClass = hasSchool ? getSchoolTronClassEntry(school.id, school.name) : null;
  const tronClassEntry =
    catalogTronClass && webViewShouldAllowRequestUrl(catalogTronClass.url) ? catalogTronClass : null;
  const hasWorkspace = !!catalogTronClass && isProvidenceSchoolId(school.id) && isTronClassDataFetchEnabled('student-workspace');
  // Only a settled guest gets the "sign in to nuni first" wording; recovery states keep theirs.
  const guest = !auth.session && !auth.loading && !auth.error && !auth.pendingLogout;
  const campusLoginAvailable = hasWorkspace || (
    selectionReady !== false && !school.id && isTronClassDataFetchEnabled('student-workspace')
  );
  const showCampusSignIn = guest && campusLoginAvailable;
  const campusCourses = platformReady && auth.session?.campusLogin && campusLoginAvailable;
  const openMyCourses = () => campusCourses
    ? safeNavigate(navigation, 'TronClassWorkspace')
    : safeNavigate(navigation, 'NuniWorkspace', { tab: 'courses' });
  // The school's course destination sits with the account actions; a second one waits under 更多入口.
  const courseAction = hasWorkspace ? 'workspace' : tronClassEntry ? 'portal' : null;
  const portalInMore = hasWorkspace && !!tronClassEntry;
  const tronClassOpenId = useRef(0);
  const [tronClassOpenFailed, setTronClassOpenFailed] = useState(false);
  useLayoutEffect(() => {
    setTronClassOpenFailed(false);
    return () => {
      tronClassOpenId.current += 1;
    };
  }, [school.id, tronClassEntry?.url]);
  async function openTronClass() {
    if (!tronClassEntry) return;
    const openId = ++tronClassOpenId.current;
    setTronClassOpenFailed(false);
    const opened = await webBrowserOpenWithPuTronClassGate(tronClassEntry.url);
    if (!opened && tronClassOpenId.current === openId) setTronClassOpenFailed(true);
  }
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
  }, [hasSchool, school.id, availabilityAttempt]);

  const services: readonly LandingService[] = hasSchool ? landingServices : platformReady ? [] : guestCampusServices;
  const portalNote = '在校方網站登入，不會同步到 nuni 或綁定 Google 帳號。';
  // Manual import needs a campus; without one the disclosure must not promise it.
  const moreSummary = hasSchool
    ? '匯入學校資料、失物招領'
    : '學校官網、失物招領';
  const portalFailure = tronClassOpenFailed ? (
    <Text accessibilityRole="alert" style={s.alertInline} testID="school-tronclass-open-failed">
      無法開啟學校網站，請稍後再試。
    </Text>
  ) : null;
  const zoneFootnote = courseAction === 'workspace'
    ? '以靜宜 TronClass 帳號查看課務。'
    : courseAction === 'portal'
      ? portalNote
      : null;
  const personalPlanner = (
    <View style={s.planner}>
      {platformReady ? (
        <TodayTimetablePanel
          assistantAccountId={auth.session?.platformAccountId}
          onAskCoursework={openCoursework}
          onLandingCue={setClassCue}
          eventAction={auth.session ? {
            accountId: auth.session.platformAccountId,
            expiresAt: auth.session.expiresAt,
            open: (eventId, eventScope) => {
              const current = auth.session;
              if (current && auth.isSessionCurrent(current.platformAccountId, current.context))
                safeNavigate(navigation, 'PersonalCalendar', { eventId, eventScope });
            },
          } : undefined}
          onOpenImport={() => safeNavigate(navigation, 'PersonalImport', { kind: 'timetable' })}
          onOpenTimetable={(term) =>
            safeNavigate(navigation, 'PersonalTimetable', term ? { term } : undefined)
          }
        />
      ) : (
        <TodayTimetablePanel
          onOpenImport={() => safeNavigate(navigation, 'PersonalImport', { kind: 'timetable' })}
          onOpenTimetable={(term) =>
            safeNavigate(navigation, 'PersonalTimetable', term ? { term } : undefined)
          }
        />
      )}
      <View style={s.list}>
        <LandingRow
          first
          styles={s}
          testID="public-PersonalCalendar"
          title="個人行事曆"
          accessibilityLabel="個人行事曆"
          icon="calendar-clear-outline"
          onPress={() => safeNavigate(navigation, 'PersonalCalendar')}
        />
      </View>
    </View>
  );

  return (
    <SafeAreaView testID="login-landing" style={s.page}>
      <View style={s.mastheadBar}>
        <View style={s.masthead}>
          <Text style={s.brand}>nuni</Text>
          <View style={s.mastheadActions}>
            <SchoolBrowsingControl variant="masthead" />
            <ActionPressable
              testID="platform-workspace-start"
              accessibilityRole="button"
              accessibilityLabel="開啟課程與作業"
              pressScale={1}
              onPress={openMyCourses}
              style={({ pressed }) => [s.headerAction, pressed && s.rowPressed]}
            >
              <Text style={s.headerActionText}>課程與作業</Text>
            </ActionPressable>
          </View>
        </View>
      </View>
      <ScrollView
        testID="login-landing-scroll"
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        nestedScrollEnabled={false}
      >
        {/* Zone 1 — the account: one primary action, the school's own entry beside it. */}
        <FadeIn {...stagger(0)} style={s.zone}>
          <Text accessibilityRole="header" style={s.heading}>
            {platformReady ? '我的校園' : '校園服務'}
          </Text>
          <View style={s.accountGroup}>
            <View
              testID="login-google-account"
              collapsable={false}
              accessible
              accessibilityRole="header"
              accessibilityLabel={showCampusSignIn ? '靜宜校園帳號' : ACCOUNT_TERMS.platformAccount}
              accessibilityHint={platformReady || showCampusSignIn ? undefined : ACCOUNT_TERMS.platformAccountHint}
            >
              <Text accessible={false} style={s.groupLabel}>
                {showCampusSignIn ? '靜宜校園帳號' : ACCOUNT_TERMS.platformAccount}
              </Text>
            </View>
            {auth.pendingLogout || auth.error ? (
              <View style={s.alertBox}>
                <Text accessibilityRole="alert" style={s.alertText}>
                  {auth.pendingLogout
                    ? '上次登出還沒完成，請先完成登出再使用其他帳號。'
                    : auth.error}
                </Text>
              </View>
            ) : null}
            <ActionPressable
              testID="login-start"
              accessibilityRole="button"
              accessibilityLabel={showCampusSignIn ? '使用 TronClass 登入' : accountActionLabel}
              style={({ pressed }) => [s.primaryButton, pressed && s.primaryPressed]}
              onPress={() =>
                platformReady
                  ? openMyCourses()
                  : showCampusSignIn ? safeNavigate(navigation, 'TronClassWorkspace') : safeNavigate(navigation, 'NuniWorkspace')
              }
            >
              <Text accessible={false} style={s.primaryButtonText}>
                {showCampusSignIn ? '使用 TronClass 登入' : accountActionLabel}
              </Text>
            </ActionPressable>
            {platformReady ? (
              <View style={s.list}>
                <LandingRow
                  first
                  styles={s}
                  title="點餐與訂單"
                  icon="restaurant-outline"
                  onPress={() => safeNavigate(navigation, 'NuniWorkspace', { tab: 'food' })}
                />
                <LandingRow
                  styles={s}
                  title="帳號與資格"
                  icon="person-circle-outline"
                  onPress={() => safeNavigate(navigation, 'NuniWorkspace', { tab: 'account' })}
                />
              </View>
            ) : null}
            {platformReady && (work.roles.length > 0 || work.failed) ? (
              <View testID="account-work">
                <Text accessibilityRole="header" style={[s.groupLabel, s.groupGap]}>
                  {ACCOUNT_TERMS.workSection}
                </Text>
                {work.roles.length > 0 ? (
                  <View style={s.list}>
                    {work.roles.map((role, index) => {
                      const web = role.id === 'platform' || role.id === 'school';
                      const label = web ? `${role.label}（網頁）` : role.label;
                      const detail = role.nextStep ?? role.summary;
                      return (
                        <LandingRow
                          key={role.id}
                          first={index === 0}
                          styles={s}
                          testID={`account-work-${role.id}`}
                          external={web}
                          title={label}
                          detail={detail}
                          accessibilityLabel={`${label}，${detail}`}
                          accessibilityHint={role.actionLabel}
                          icon={
                            role.id === 'teaching'
                              ? 'school-outline'
                              : role.id === 'merchant'
                                ? 'storefront-outline'
                                : role.id === 'school'
                                  ? 'business-outline'
                                  : 'shield-checkmark-outline'
                          }
                          onPress={() => openWork(role)}
                        />
                      );
                    })}
                  </View>
                ) : null}
                {work.failed ? (
                  <View style={s.alertBox}>
                    <Text
                      accessibilityRole="alert"
                      accessibilityHint={ACCOUNT_TERMS.workLookupFailedHint}
                      style={s.alertText}
                    >
                      {ACCOUNT_TERMS.workLookupFailed}
                    </Text>
                    <ActionPressable
                      accessibilityRole="button"
                      onPress={work.retry}
                      style={({ pressed }) => [s.secondaryButton, pressed && s.secondaryPressed]}
                    >
                      <Text style={s.secondaryButtonText}>{ACCOUNT_TERMS.workLookupRetry}</Text>
                    </ActionPressable>
                  </View>
                ) : null}
              </View>
            ) : null}
            {accessGuide.length > 0 ? (
              <View>
                <ActionPressable
                  testID="account-work-guide"
                  accessibilityRole="button"
                  accessibilityLabel={ACCOUNT_TERMS.workAccessGuide}
                  accessibilityState={{ expanded: showWorkEntries }}
                  pressScale={1}
                  style={({ pressed }) => [s.disclosure, pressed && s.rowPressed]}
                  onPress={() => {
                    animateLayout();
                    setShowWorkEntries((open) => !open);
                  }}
                >
                  <View style={s.rowCopy}>
                    <Text style={s.disclosureTitle}>{ACCOUNT_TERMS.workAccessGuide}</Text>
                  </View>
                  <DisclosureChevron expanded={showWorkEntries} color={theme.colors.textSecondary} size={16} />
                </ActionPressable>
                {showWorkEntries ? (
                  <View style={s.list}>
                    {accessGuide.map((entry, index) => {
                      const web = 'webPath' in entry;
                      const title = web ? `${entry.title}（網頁）` : entry.title;
                      return (
                        <LandingRow
                          key={entry.id}
                          first={index === 0}
                          styles={s}
                          external={web}
                          title={title}
                          detail={entry.detail}
                          accessibilityHint={entry.detail}
                          icon={
                            entry.id === 'teaching'
                              ? 'reader-outline'
                              : entry.id === 'merchant'
                                ? 'storefront-outline'
                                : entry.id === 'school'
                                  ? 'business-outline'
                                  : 'shield-checkmark-outline'
                          }
                          onPress={() => openGuide(entry)}
                        />
                      );
                    })}
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
          {/* Arrives after the timetable loads, so it sits below the primary action instead of pushing it. */}
          {currentClassCue ? (
            <View style={s.classCue}>
              <Text
                accessibilityRole="header"
                accessibilityHint="依據這個帳號在本機儲存的課表"
                style={s.classCueTitle}
              >
                nuni 課堂提醒
              </Text>
              <Text style={s.body}>{currentClassCue.summary}</Text>
              <ActionPressable
                accessibilityRole="button"
                onPress={currentClassCue.open}
                accessibilityHint="開啟 nuni 助理並填好問題，送出時會重新核對課表。"
                style={({ pressed }) => [s.secondaryButton, s.classCueAction, pressed && s.secondaryPressed]}
              >
                <Text style={s.secondaryButtonText}>{currentClassCue.actionLabel}</Text>
              </ActionPressable>
            </View>
          ) : null}

          {hasSchool ? (
            <View style={s.schoolSlot}>
              {schoolEntry ? (
                <ActionPressable
                  testID="school-login-start"
                  accessibilityRole="button"
                  accessibilityHint="學校帳號與 Google 帳號分開驗證。"
                  style={({ pressed }) => [s.secondaryButton, pressed && s.secondaryPressed]}
                  onPress={() => safeNavigate(navigation, 'SSOLogin')}
                >
                  <Text style={s.secondaryButtonText}>使用學校帳號登入</Text>
                </ActionPressable>
              ) : (
                <View style={s.statusLine}>
                  <Ionicons
                    name={schoolLoginState === 'error' ? 'alert-circle-outline' : 'information-circle-outline'}
                    size={16}
                    color={theme.colors.muted}
                  />
                  <Text
                    style={s.statusText}
                    testID="school-login-hint"
                    accessibilityLiveRegion="polite"
                    accessibilityHint={zoneFootnote ?? undefined}
                  >
                    {/* Manual import lives under 更多入口; the hint says where, not just that it exists. */}
                    {schoolLoginState === 'error'
                      ? '無法確認學校登入方式，可在「更多入口」手動匯入。'
                      : checkingSchoolLogin
                        ? '正在確認學校登入方式…'
                        : '尚未開放學號登入，可在「更多入口」手動匯入。'}
                  </Text>
                </View>
              )}
              {schoolLoginState === 'error' ? (
                <ActionPressable
                  testID="school-login-check-retry"
                  accessibilityRole="button"
                  style={({ pressed }) => [s.secondaryButton, pressed && s.secondaryPressed]}
                  onPress={() => setAvailabilityAttempt((attempt) => attempt + 1)}
                >
                  <Text style={s.secondaryButtonText}>重新確認學校登入</Text>
                </ActionPressable>
              ) : null}
              {courseAction === 'workspace' ? (
                <ActionPressable
                  testID="school-tronclass-connect"
                  accessibilityRole="button"
                  accessibilityHint={zoneFootnote ?? undefined}
                  style={({ pressed }) => [s.secondaryButton, pressed && s.secondaryPressed]}
                  onPress={() => safeNavigate(navigation, 'TronClassWorkspace')}
                >
                  <Text style={s.secondaryButtonText}>{campusCourses ? '查看 TronClass 課務' : '在 nuni 連接靜宜玩課雲'}</Text>
                </ActionPressable>
              ) : null}
              {courseAction === 'portal' && tronClassEntry ? (
                <ActionPressable
                  testID="school-tronclass-open"
                  accessibilityRole="link"
                  accessibilityLabel={`開啟學校官方 ${tronClassEntry.label}`}
                  accessibilityHint={portalNote}
                  style={({ pressed }) => [s.secondaryButton, pressed && s.secondaryPressed]}
                  onPress={() => void openTronClass()}
                >
                  <Text style={s.secondaryButtonText}>開啟學校官方 {tronClassEntry.label} ↗</Text>
                </ActionPressable>
              ) : null}
              {courseAction === 'portal' ? portalFailure : null}
            </View>
          ) : null}
        </FadeIn>

        {/* Zone 2 — what works without signing in (and the student's own day once signed in). */}
        <FadeIn {...stagger(1)} style={s.zone}>
          <Text accessibilityRole="header" style={s.sectionTitle}>
            {platformReady ? '校園服務' : '免登入可用'}
          </Text>
          <WorkspaceStart navigation={navigation}
            scope={JSON.stringify([auth.session?.platformAccountId, auth.session?.context, auth.pendingLogout, auth.error, school.id, selectionReady])}
            assistantRoute={platformReady ? 'NuniTimetableAssistant' : 'AIChat'} />
          {platformReady ? (
            <ActionPressable
              accessibilityRole="button"
              onPress={() => safeNavigate(navigation, 'NuniTimetableAssistant')}
              style={({ pressed }) => [s.secondaryButton, s.assistantButton, pressed && s.secondaryPressed]}
            >
              <Text style={s.secondaryButtonText}>開啟課表助理</Text>
              <Ionicons name="chevron-forward" size={16} color={theme.colors.accent} />
            </ActionPressable>
          ) : null}
          {platformReady && hasSchool ? personalPlanner : null}
          {services.length ? (
            <View style={s.list}>
              {services.map(({ route, title, icon }, index) => (
                <LandingRow
                  key={route}
                  first={index === 0}
                  styles={s}
                  testID={`public-${route}`}
                  title={title}
                  detail={landingServiceDetails[route]}
                  accessibilityHint={landingServiceDetails[route]}
                  icon={icon}
                  onPress={() => safeNavigate(navigation, route)}
                />
              ))}
            </View>
          ) : null}
          {!platformReady && hasSchool ? personalPlanner : null}
          <View style={s.list}>
            <LandingRow
              first
              styles={s}
              testID="public-appearance-settings"
              title={language === 'en' ? 'Appearance and language' : '外觀與語言'}
              icon="color-palette-outline"
              onPress={() => safeNavigate(navigation, 'DeviceSettings')}
            />
          </View>
        </FadeIn>

        {/* Zone 3 — everything else, one tap away. */}
        <FadeIn {...stagger(2)} style={s.zone}>
          <ActionPressable
            testID="login-more-entries"
            accessibilityRole="button"
            accessibilityLabel="更多入口"
            accessibilityHint={moreSummary}
            accessibilityState={{ expanded: showMore }}
            pressScale={1}
            style={({ pressed }) => [s.disclosure, pressed && s.rowPressed]}
            onPress={() => {
              animateLayout();
              setShowMore((open) => !open);
            }}
          >
            <View style={s.rowCopy}>
              <Text style={s.disclosureTitle}>更多入口</Text>
            </View>
            <DisclosureChevron expanded={showMore} color={theme.colors.textSecondary} size={16} />
          </ActionPressable>
          {showMore ? (
            <View style={s.moreBody}>
              <Text accessibilityRole="header" style={s.groupLabel}>學校資料</Text>
              <View style={s.list}>
                {hasSchool ? (
                  <LandingRow
                    first
                    styles={s}
                    testID="school-import-start"
                    title="匯入課表、成績或活動"
                    accessibilityLabel="匯入課表、成績或活動"
                    detail="支援 HTML、截圖、PDF、CSV，匯入前可預覽，不必提供校務密碼。"
                    icon="cloud-upload-outline"
                    onPress={() => safeNavigate(navigation, 'PersonalImport', { kind: 'timetable' })}
                  />
                ) : null}
                {portalInMore && tronClassEntry ? (
                  <LandingRow
                    styles={s}
                    external
                    testID="school-tronclass-open"
                    title={`開啟學校官方 ${tronClassEntry.label}`}
                    detail={portalNote}
                    icon="globe-outline"
                    onPress={() => void openTronClass()}
                  />
                ) : null}
                {portalInMore ? portalFailure : null}
                <LandingRow
                  first={!hasSchool}
                  styles={s}
                  external
                  title={TRONCLASS_LOGIN_DIRECTORY.label}
                  accessibilityHint={TRONCLASS_LOGIN_DIRECTORY.description}
                  detail={!tronClassEntry ? '官網登入不會同步課程到 nuni。' : undefined}
                  icon="school-outline"
                  onPress={() => void openTronClassDirectory()}
                />
              </View>
              {hasSchool ? (
                <View style={s.portalImport}>
                  <SchoolPortalImportEntry
                    onOpenRecords={(kind) => safeNavigate(navigation, 'PersonalImport', { kind })}
                  />
                </View>
              ) : null}

              <Text accessibilityRole="header" style={[s.groupLabel, s.groupGap]}>其他</Text>
              <View style={s.list}>
                <LandingRow
                  first
                  styles={s}
                  testID="platform-lost-found-start"
                  title="失物招領"
                  accessibilityLabel="開啟平台失物招領"
                  accessibilityHint="需登入 Google 帳號"
                  detail="需登入 Google 帳號"
                  icon="search-outline"
                  onPress={() => safeNavigate(navigation, 'PlatformLostFound')}
                />
                <LandingRow
                  styles={s}
                  testID="oral-exam-demo-start"
                  title="口試示範工作區"
                  accessibilityLabel="開啟口試示範工作區"
                  detail="使用本機示範資料，不會寫入正式資料庫。"
                  icon="flask-outline"
                  onPress={() => safeNavigate(navigation, 'OralExamDemo')}
                />
              </View>
            </View>
          ) : null}
        </FadeIn>
      </ScrollView>
    </SafeAreaView>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    mastheadBar: {
      backgroundColor: theme.colors.bg,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
      pointerEvents: 'box-none',
    },
    masthead: {
      width: '100%',
      maxWidth: 640,
      alignSelf: 'center',
      minHeight: 56,
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: theme.space.sm,
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      pointerEvents: 'box-none',
    },
    mastheadActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 4,
    },
    headerAction: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 44,
      paddingHorizontal: 8,
      borderRadius: theme.radius.sm,
    },
    headerActionText: {
      color: theme.colors.accent,
      fontSize: 13,
      fontWeight: '600',
    },
    brand: {
      color: theme.colors.text,
      letterSpacing: -0.5,
      fontWeight: '700',
      fontSize: 20,
    },
    content: {
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: theme.space.lg,
      paddingBottom: theme.space.xl,
      flexGrow: 1,
      width: '100%',
      maxWidth: 640,
      alignSelf: 'center',
    },
    zone: { marginBottom: theme.space.xl },
    heading: {
      fontFamily: pageTitleFont,
      color: theme.colors.text,
      ...theme.typography.largeTitle,
    },
    classCue: {
      marginTop: theme.space.md,
      gap: theme.space.xs,
      padding: theme.space.md,
      borderRadius: theme.radius.md,
      backgroundColor: theme.colors.accentSoft,
    },
    classCueTitle: { color: theme.colors.text, ...theme.typography.headline },
    classCueAction: { marginTop: theme.space.sm },
    accountGroup: { marginTop: theme.space.lg },
    groupLabel: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '600',
    },
    groupGap: { marginTop: theme.space.lg },
    body: {
      color: theme.colors.textSecondary,
      ...theme.typography.subhead,
      marginTop: theme.space.xs,
    },
    alertBox: {
      marginTop: theme.space.md,
      paddingLeft: 12,
      paddingVertical: 6,
      borderLeftWidth: 3,
      borderLeftColor: theme.colors.danger,
    },
    alertText: {
      color: theme.colors.danger,
      fontSize: 13,
      lineHeight: 20,
      fontWeight: '500',
    },
    alertInline: {
      color: theme.colors.danger,
      ...theme.typography.footnote,
      marginTop: theme.space.sm,
    },
    primaryButton: {
      backgroundColor: theme.colors.accent,
      minHeight: 50,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 18,
      paddingVertical: 14,
      borderRadius: theme.radius.md,
      marginTop: theme.space.md,
    },
    primaryPressed: { backgroundColor: theme.colors.accentHover },
    primaryButtonText: {
      color: theme.colors.onAccent,
      textAlign: 'center',
      fontSize: 16,
      lineHeight: 22,
      fontWeight: '600',
    },
    schoolSlot: {
      // Reserve one button height so the provider check never pushes zone 2 down.
      minHeight: 46 + theme.space.sm,
      justifyContent: 'center',
    },
    statusLine: {
      minHeight: 46,
      marginTop: theme.space.sm,
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.space.sm,
    },
    statusText: { flex: 1, color: theme.colors.textSecondary, ...theme.typography.footnote },
    secondaryButton: {
      minHeight: 46,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: theme.space.xs,
      paddingVertical: 11,
      paddingHorizontal: 14,
      marginTop: theme.space.sm,
      borderRadius: theme.radius.md,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    secondaryPressed: { backgroundColor: theme.colors.surfaceInteractive },
    secondaryButtonText: {
      color: theme.colors.accent,
      textAlign: 'center',
      fontSize: 15,
      lineHeight: 21,
      fontWeight: '600',
    },
    assistantButton: { justifyContent: 'space-between', marginTop: theme.space.md },
    sectionTitle: {
      color: theme.colors.text,
      ...theme.typography.title3,
      marginBottom: theme.space.sm,
    },
    planner: { marginTop: theme.space.md },
    list: {
      marginTop: theme.space.sm,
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
      paddingHorizontal: theme.space.xs,
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    rowPressed: { backgroundColor: theme.colors.surfaceInteractive },
    rowIcon: {
      width: 32,
      height: 32,
      borderRadius: theme.radius.sm,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.accentSoft,
    },
    rowCopy: { flex: 1, minWidth: 0 },
    rowTitle: {
      color: theme.colors.text,
      fontSize: 16,
      lineHeight: 22,
      fontWeight: '600',
    },
    rowDetail: {
      color: theme.colors.muted,
      ...theme.typography.footnote,
      marginTop: 2,
    },
    rowExternal: { color: theme.colors.muted, fontSize: 16, fontWeight: '600' },
    disclosure: {
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: theme.space.xs,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
    },
    disclosureTitle: { color: theme.colors.text, ...theme.typography.headline },
    moreBody: { paddingTop: theme.space.md },
    portalImport: { marginTop: theme.space.sm },
  });
