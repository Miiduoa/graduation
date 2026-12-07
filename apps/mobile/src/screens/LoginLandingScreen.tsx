import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { guestCampusServices } from './guestCampusServices';
import { safeNavigate } from '../utils/safeNavigate';
import { theme } from '../ui/theme';
import { pageTitleFont } from '../ui/styles';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useNuniSession } from '../state/nuniSession';
import { useSchool } from '../state/school';
import { SchoolBrowsingControl } from '../components/SchoolBrowsingControl';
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

export default function LoginLandingScreen() {
  const navigation = useNavigation();
  const auth = useNuniSession();
  const { school, selectionReady } = useSchool();
  const s = useThemeStyleSheet(createStyles);
  const [showWorkEntries, setShowWorkEntries] = useState(false);
  const [, refreshProviders] = useState(0);
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0);
  const hasSchool = selectionReady !== false && Boolean(school.id);
  const schoolEntry = hasSchool && isSchoolLoginEntryAvailable(school.id);
  const schoolLoginState = hasSchool ? getSchoolLoginAvailabilityState(school.id) : 'unavailable';
  const checkingSchoolLogin = schoolLoginState === 'unknown' || schoolLoginState === 'loading';
  const platformReady = !!auth.session && !auth.loading && !auth.error && !auth.pendingLogout;
  const [classCue, setClassCue] = useState<LandingClassCue | null>(null);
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
      // School work is verified by the school login; this landing only links to the web page.
      case 'school':
        void openStaffLogin('/teacher');
        return;
      case 'platform':
        void openStaffLogin('/admin');
        return;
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
      ? '確認 Google 帳號'
      : auth.pendingLogout
        ? '處理未完成的登出'
        : auth.error
          ? '查看登入問題'
          : '登入或建立帳號';
  const schoolSignIn = (
    <Pressable
      testID="school-login-start"
      accessibilityRole="button"
      style={({ pressed }) => [s.secondaryAction, pressed && s.rowPressed]}
      onPress={() => safeNavigate(navigation, 'SSOLogin')}
    >
      <Text style={s.secondaryActionText}>使用學校帳號登入</Text>
    </Pressable>
  );
  const catalogTronClass = hasSchool ? getSchoolTronClassEntry(school.id, school.name) : null;
  const tronClassEntry =
    catalogTronClass && webViewShouldAllowRequestUrl(catalogTronClass.url) ? catalogTronClass : null;
  const hasWorkspace = !!catalogTronClass && isProvidenceSchoolId(school.id) && isTronClassDataFetchEnabled('student-workspace');
  // Keep the active account or its recovery first until the platform confirms a guest.
  const guest = !auth.session && !auth.loading && !auth.error && !auth.pendingLogout;
  const workspaceFirst = guest && hasWorkspace;
  const portalFirst = guest && !hasWorkspace && !!tronClassEntry;
  const schoolFirst = guest && schoolEntry && !workspaceFirst && !portalFirst;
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

  const publicServices = (
    [
      ['Map', '校園地圖'],
      ['Library', '圖書館'],
      ['SchoolInfo', '學校資訊'],
      ['StudentCard', '數位學生證', '出示學生證，或核對對方的校園身分'],
      ['BusSchedule', '公車查詢'],
      ['公告總覽', '公開公告'],
      ['活動總覽', '校園活動'],
      ['CourseCatalog', '課綱查詢'],
      ['Health', '校園健康'],
      ['Dormitory', '宿舍服務', '設備問題僅存為個人備忘'],
      ['Career', '職涯資訊'],
    ] as const
  ).filter(([route]) => platformReady || !guestCampusServices.some((service) => service.route === route));

  const workspaceAction = hasWorkspace && (
    <>
      <Pressable
        testID="school-tronclass-connect"
        accessibilityRole="button"
        style={({ pressed }) => workspaceFirst
          ? [s.primaryButton, pressed && s.primaryButtonPressed]
          : [s.secondaryAction, pressed && s.rowPressed]}
        onPress={() => safeNavigate(navigation, 'TronClassWorkspace')}
      >
        <Text style={workspaceFirst ? s.primaryButtonText : s.secondaryActionText}>在 nuni 連接靜宜玩課雲</Text>
      </Pressable>
      <Text style={s.note}>
        {workspaceFirst
          ? '需登入 nuni 並連接靜宜帳號。'
          : '需連接自己的靜宜帳號。'}
      </Text>
    </>
  );
  const portalAction = tronClassEntry && (
    <>
      <Pressable
        testID="school-tronclass-open"
        accessibilityRole="link"
        accessibilityLabel={`開啟學校官方 ${tronClassEntry.label}`}
        style={({ pressed }) => portalFirst
          ? [s.primaryButton, pressed && s.primaryButtonPressed]
          : [s.secondaryAction, pressed && s.rowPressed]}
        onPress={() => void openTronClass()}
      >
        <Text style={portalFirst ? s.primaryButtonText : s.secondaryActionText}>開啟學校官方 {tronClassEntry.label} →</Text>
      </Pressable>
      <Text style={s.note}>在校方網站登入，不會同步到 nuni 或綁定 Google 帳號。</Text>
      {tronClassOpenFailed && (
        <Text accessibilityRole="alert" style={s.note} testID="school-tronclass-open-failed">
          無法開啟學校網站，請稍後再試。
        </Text>
      )}
    </>
  );
  const primaryTronClassAction = workspaceFirst ? workspaceAction : portalFirst && portalAction;
  const schoolPanel = hasSchool ? (
    <View style={s.flatSection}>
      <Text accessibilityRole="header" style={s.sectionTitle}>
        {schoolEntry && !schoolFirst ? '學校帳號與資料' : '匯入學校資料'}
      </Text>
      <Text style={s.body} testID={schoolEntry ? undefined : 'school-login-hint'}>
        {schoolEntry
          ? '手動匯入免登入學校；校方資料連線與平台帳號分開確認。'
          : schoolLoginState === 'error'
            ? '暫時無法確認學校登入方式，仍可手動匯入。'
            : checkingSchoolLogin
              ? '正在確認學校登入方式…'
              : '尚未開放學號登入，可手動匯入。'}
      </Text>
      {schoolLoginState === 'error' ? (
        <Pressable
          testID="school-login-check-retry"
          accessibilityRole="button"
          style={({ pressed }) => [s.secondaryAction, pressed && s.rowPressed]}
          onPress={() => setAvailabilityAttempt((attempt) => attempt + 1)}
        >
          <Text style={s.secondaryActionText}>重新確認學校登入</Text>
        </Pressable>
      ) : null}
      {schoolEntry && !schoolFirst ? schoolSignIn : null}
      {!workspaceFirst && workspaceAction}
      {!portalFirst && portalAction}
      <SchoolPortalImportEntry
        onOpenRecords={(kind) => safeNavigate(navigation, 'PersonalImport', { kind })}
      />
      <Pressable
        testID="school-import-start"
        accessibilityRole="button"
        accessibilityLabel="匯入課表、成績或活動"
        style={({ pressed }) => [s.secondaryAction, pressed && s.rowPressed]}
        onPress={() => safeNavigate(navigation, 'PersonalImport', { kind: 'timetable' })}
      >
        <Text style={s.secondaryActionText}>匯入課表、成績或活動 →</Text>
      </Pressable>
      <Text style={s.note}>支援 HTML、截圖、PDF、CSV，匯入前可預覽，不必提供校務密碼。</Text>
    </View>
  ) : null;
  return (
    <SafeAreaView testID="login-landing" style={s.page}>
      <ScrollView
        testID="login-landing-scroll"
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        nestedScrollEnabled={false}
      >
        <View style={s.masthead}>
          <Text style={s.brand}>nuni</Text>
          <View style={s.mastheadActions}>
            <Pressable
              testID="platform-workspace-start"
              accessibilityRole="button"
              accessibilityLabel="開啟課程與作業"
              onPress={() => safeNavigate(navigation, 'NuniWorkspace', { tab: 'courses' })}
              style={({ pressed }) => [s.headerAction, pressed && s.rowPressed]}
            >
              <Text style={s.headerActionText}>課程與作業</Text>
            </Pressable>
          </View>
        </View>

        <View style={s.hero}>
          {hasSchool && <Text style={s.contextLine}>{school.name}</Text>}
          <Text accessibilityRole="header" style={s.heading}>
            {platformReady ? '我的校園' : '校園服務'}
          </Text>
          {primaryTronClassAction || (
            <Text style={s.lead}>
              {platformReady
                ? '查看課表、處理作業或追蹤訂單。'
                : schoolFirst
                  ? '先驗證學校帳號，也可以使用 Google 帳號進入平台。'
                  : hasSchool
                    ? '校園公開資訊免登入。'
                    : '免登入，可先選擇校園服務。'}
            </Text>
          )}
          {currentClassCue ? (
            <View style={s.classCue}>
              <Text accessibilityRole="header" style={s.cardHeading}>nuni 課堂提醒</Text>
              <Text style={s.body}>{currentClassCue.summary}</Text>
              <Text style={s.note}>依據這個帳號在本機儲存的課表</Text>
              <Pressable accessibilityRole="button" onPress={currentClassCue.open}
                accessibilityHint="開啟 nuni 助理並填好問題，送出時會重新核對課表。"
                style={({ pressed }) => [s.secondaryAction, pressed && s.rowPressed]}>
                <Text style={s.secondaryActionText}>{currentClassCue.actionLabel}</Text>
              </Pressable>
            </View>
          ) : null}
          <WorkspaceStart navigation={navigation}
            scope={JSON.stringify([auth.session?.platformAccountId, auth.session?.context, auth.pendingLogout, auth.error, school.id, selectionReady])}
            assistantRoute={platformReady ? 'NuniTimetableAssistant' : 'AIChat'} />

          {!platformReady && (
            <View style={s.guestIndex}>
              {guestCampusServices.map(({ route, title, icon }, index) => (
                <Pressable
                  key={route}
                  testID={`public-${route}`}
                  accessibilityRole="button"
                  accessibilityLabel={title}
                  style={({ pressed }) => [
                    s.guestRow,
                    index > 0 && s.rowDivider,
                    pressed && s.rowPressed,
                  ]}
                  onPress={() => safeNavigate(navigation, route)}
                >
                  <Ionicons
                    name={icon}
                    size={18}
                    color={theme.colors.accent}
                    accessibilityElementsHidden
                  />
                  <Text style={s.guestRowTitle}>{title}</Text>
                  <Text style={s.rowArrow} accessibilityElementsHidden>→</Text>
                </Pressable>
              ))}
            </View>
          )}

          {platformReady && (
            <Pressable
              accessibilityRole="button"
              onPress={() => safeNavigate(navigation, 'NuniTimetableAssistant')}
              style={({ pressed }) => [s.secondaryAction, s.heroAssistantAction, pressed && s.rowPressed]}
            >
              <Text style={s.secondaryActionText}>開啟課表助理</Text>
              <Ionicons name="chevron-forward" size={16} color={theme.colors.accent} />
            </Pressable>
          )}
        </View>
        {platformReady && (work.roles.length > 0 || work.failed) ? (
          <View style={s.flatSection} testID="account-work">
            <Text accessibilityRole="header" style={s.sectionTitle}>{ACCOUNT_TERMS.workSection}</Text>
            {work.roles.length > 0 ? (
              <View style={s.dividedList}>
                {work.roles.map((role, index) => {
                  const web = role.id === 'platform' || role.id === 'school';
                  const label = web ? `${role.label}（網頁）` : role.label;
                  const detail = role.nextStep ?? role.summary;
                  return (
                    <Pressable
                      key={role.id}
                      testID={`account-work-${role.id}`}
                      accessibilityRole={web ? 'link' : 'button'}
                      accessibilityLabel={`${label}，${detail}`}
                      accessibilityHint={role.actionLabel}
                      onPress={() => openWork(role)}
                      style={({ pressed }) => [s.listRow, index > 0 && s.rowDivider, pressed && s.rowPressed]}
                    >
                      <View style={s.rowCopy}>
                        <Text style={s.rowTitle}>{label}</Text>
                        <Text style={s.rowDetail}>{detail}</Text>
                      </View>
                      <Ionicons
                        name={web ? 'open-outline' : 'chevron-forward'}
                        size={16}
                        color={theme.colors.muted}
                      />
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            {work.failed ? (
              <View style={s.alertBox}>
                <Text accessibilityRole="alert" style={s.alertText}>{ACCOUNT_TERMS.workLookupFailed}</Text>
                <Text style={s.note}>{ACCOUNT_TERMS.workLookupFailedHint}</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={work.retry}
                  style={({ pressed }) => [s.secondaryAction, pressed && s.rowPressed]}
                >
                  <Text style={s.secondaryActionText}>{ACCOUNT_TERMS.workLookupRetry}</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}
        {schoolFirst && (
          <View style={s.flatSection}>
            <Text accessibilityRole="header" style={s.sectionTitle}>學校帳號</Text>
            {schoolSignIn}
          </View>
        )}

        <View style={s.accountCard}>
          <View style={s.accountCardBody}>
            <View
              testID="login-google-account"
              collapsable={false}
              accessible
              accessibilityRole="header"
              accessibilityLabel={ACCOUNT_TERMS.platformAccount}
            >
              <Text accessible={false} style={s.cardHeading}>
                {ACCOUNT_TERMS.platformAccount}
              </Text>
            </View>
            {!platformReady && (
              <Text style={s.body}>{ACCOUNT_TERMS.platformAccountHint}</Text>
            )}
            {auth.pendingLogout || auth.error ? (
              <View style={s.alertBox}>
                <Text accessibilityRole="alert" style={s.alertText}>
                  {auth.pendingLogout
                    ? '上次登出還沒完成，請先完成登出再使用其他帳號。'
                    : auth.error}
                </Text>
              </View>
            ) : null}
            <Pressable
              testID="login-start"
              accessibilityRole="button"
              accessibilityLabel={accountActionLabel}
              style={({ pressed }) => [s.primaryButton, pressed && s.primaryButtonPressed]}
              onPress={() =>
                platformReady
                  ? safeNavigate(navigation, 'NuniWorkspace', { tab: 'courses' })
                  : safeNavigate(navigation, 'NuniWorkspace')
              }
            >
              <Text accessible={false} style={s.primaryButtonText}>
                {accountActionLabel}
              </Text>
            </Pressable>
            {platformReady ? (
              <View style={s.accountTaskList}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => safeNavigate(navigation, 'NuniWorkspace', { tab: 'food' })}
                  style={({ pressed }) => [s.listRow, pressed && s.rowPressed]}
                >
                  <View style={s.rowCopy}>
                    <Text style={s.rowTitle}>點餐與訂單</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={theme.colors.muted} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => safeNavigate(navigation, 'NuniWorkspace', { tab: 'account' })}
                  style={({ pressed }) => [s.listRow, s.rowDivider, pressed && s.rowPressed]}
                >
                  <View style={s.rowCopy}>
                    <Text style={s.rowTitle}>帳號與資格</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={theme.colors.muted} />
                </Pressable>
              </View>
            ) : null}
            {accessGuide.length > 0 ? (
              <View style={s.workGuide}>
                <Pressable
                  testID="account-work-guide"
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showWorkEntries }}
                  onPress={() => setShowWorkEntries((open) => !open)}
                  style={({ pressed }) => [s.workGuideToggle, pressed && s.rowPressed]}
                >
                  <Text style={s.headerActionMuted}>{ACCOUNT_TERMS.workAccessGuide}</Text>
                  <Ionicons
                    name={showWorkEntries ? 'chevron-up' : 'chevron-down'}
                    size={14}
                    color={theme.colors.muted}
                  />
                </Pressable>
                {showWorkEntries ? (
                  <View style={s.dividedList}>
                    {accessGuide.map((entry, index) => {
                      const title = 'webPath' in entry ? `${entry.title}（網頁）` : entry.title;
                      return (
                        <Pressable
                          key={entry.id}
                          accessibilityRole={'webPath' in entry ? 'link' : 'button'}
                          accessibilityLabel={title}
                          accessibilityHint={entry.detail}
                          onPress={() => openGuide(entry)}
                          style={({ pressed }) => [s.listRow, index > 0 && s.rowDivider, pressed && s.rowPressed]}
                        >
                          <View style={s.rowCopy}>
                            <Text style={s.rowTitle}>{title}</Text>
                            <Text style={s.rowDetail}>{entry.detail}</Text>
                          </View>
                          <Ionicons
                            name={'webPath' in entry ? 'open-outline' : 'chevron-forward'}
                            size={16}
                            color={theme.colors.muted}
                          />
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={TRONCLASS_LOGIN_DIRECTORY.label}
          accessibilityHint={TRONCLASS_LOGIN_DIRECTORY.description}
          onPress={() => void openTronClassDirectory()}
          style={({ pressed }) => [s.directoryRow, pressed && s.rowPressed]}
        >
          <View style={s.rowCopy}>
            <Text style={s.rowTitle}>{TRONCLASS_LOGIN_DIRECTORY.label}</Text>
            {!tronClassEntry ? <Text style={s.rowDetail}>官網登入不會同步課程到 nuni。</Text> : null}
          </View>
          <Ionicons name="open-outline" size={17} color={theme.colors.muted} />
        </Pressable>
        {platformReady && hasSchool ? (
          <View style={s.sectionBlock}>
            <TodayTimetablePanel
              assistantAccountId={auth.session?.platformAccountId}
              onAskCoursework={openCoursework}
              onLandingCue={setClassCue}
              eventAction={auth.session ? {
                accountId: auth.session.platformAccountId,
                expiresAt: auth.session.expiresAt,
                open: (eventId, eventScope) => {
                  const session = auth.session;
                  if (session && auth.isSessionCurrent(session.platformAccountId, session.context))
                    safeNavigate(navigation, 'PersonalCalendar', { eventId, eventScope });
                },
              } : undefined}
              onOpenImport={() => safeNavigate(navigation, 'PersonalImport', { kind: 'timetable' })}
              onOpenTimetable={(term) =>
                safeNavigate(navigation, 'PersonalTimetable', term ? { term } : undefined)
              }
            />
            <Pressable
              testID="public-PersonalCalendar"
              accessibilityRole="button"
              accessibilityLabel="個人行事曆"
              style={({ pressed }) => [s.directoryRow, pressed && s.rowPressed]}
              onPress={() => safeNavigate(navigation, 'PersonalCalendar')}
            >
              <View style={s.rowCopy}>
                <Text style={s.rowTitle}>個人行事曆</Text>
              </View>
              <Text style={s.rowArrow} accessibilityElementsHidden>→</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={s.schoolControlWrap}>
          <SchoolBrowsingControl />
        </View>

        <View style={s.flatSection}>
          <Pressable
            testID="platform-lost-found-start"
            accessibilityRole="button"
            accessibilityLabel="開啟平台失物招領"
            accessibilityHint="需登入 Google 帳號"
            style={({ pressed }) => [s.secondaryAction, pressed && s.rowPressed]}
            onPress={() => safeNavigate(navigation, 'PlatformLostFound')}
          >
            <Text style={s.secondaryActionText}>失物招領 →</Text>
          </Pressable>
          <Text style={s.note}>需登入 Google 帳號</Text>
        </View>
        {schoolPanel}
        {hasSchool && (
          <View style={s.directorySection}>
            <View style={s.sectionHeaderRow}>
              <Text accessibilityRole="header" style={s.sectionTitle}>
                學校公開資訊
              </Text>
            </View>
            <View style={s.dividedList}>
              {publicServices.map(([route, title, detail], index) => (
                <Pressable
                  key={route}
                  testID={`public-${route}`}
                  accessibilityRole="button"
                  accessibilityLabel={title}
                  accessibilityHint={detail}
                  style={({ pressed }) => [
                    s.directoryRow,
                    index > 0 && s.rowDivider,
                    pressed && s.rowPressed,
                  ]}
                  onPress={() => safeNavigate(navigation, route)}
                >
                  <View style={s.rowCopy}>
                    <Text style={s.rowTitle}>{title}</Text>
                    {detail ? <Text style={s.rowDetail}>{detail}</Text> : null}
                  </View>
                  <Text
                    style={s.rowArrow}
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                  >
                    →
                  </Text>
                </Pressable>
              ))}
            </View>
            {!platformReady ? (
              <View style={s.guestPlannerWrap}>
                <TodayTimetablePanel
                  onOpenImport={() => safeNavigate(navigation, 'PersonalImport', { kind: 'timetable' })}
                  onOpenTimetable={(term) =>
                    safeNavigate(navigation, 'PersonalTimetable', term ? { term } : undefined)
                  }
                />
                <Pressable
                  testID="public-PersonalCalendar"
                  accessibilityRole="button"
                  accessibilityLabel="個人行事曆"
                  style={({ pressed }) => [s.directoryRow, s.rowDivider, pressed && s.rowPressed]}
                  onPress={() => safeNavigate(navigation, 'PersonalCalendar')}
                >
                  <View style={s.rowCopy}>
                    <Text style={s.rowTitle}>個人行事曆</Text>
                  </View>
                  <Text style={s.rowArrow} accessibilityElementsHidden>→</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        )}

        <View style={s.demoSection}>
          <Pressable
            testID="oral-exam-demo-start"
            accessibilityRole="button"
            accessibilityLabel="開啟口試示範工作區"
            style={({ pressed }) => [s.quietLinkButton, pressed && s.rowPressed]}
            onPress={() => safeNavigate(navigation, 'OralExamDemo')}
          >
            <Text style={s.quietLinkText}>口試示範工作區 →</Text>
          </Pressable>
          <Text style={s.note}>使用本機示範資料，不會寫入正式資料庫。</Text>
        </View>

      </ScrollView>
    </SafeAreaView>
  );
}

const createStyles = () =>
  StyleSheet.create({
    classCue: { gap: 6, padding: 14, borderRadius: 10, backgroundColor: theme.colors.accentSoft },
    workGuide: { gap: 6, marginTop: 4 },
    workGuideToggle: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      alignSelf: 'flex-start',
    },
    page: { flex: 1, backgroundColor: theme.colors.bg },
    content: {
      paddingHorizontal: 22,
      paddingTop: 12,
      paddingBottom: 96,
      flexGrow: 1,
      width: '100%',
      maxWidth: 640,
      alignSelf: 'center',
    },
    masthead: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
    },
    brand: {
      color: theme.colors.text,
      letterSpacing: -0.5,
      fontWeight: '700',
      fontSize: 19,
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
      gap: 4,
      minHeight: 44,
      paddingHorizontal: 8,
      borderRadius: 6,
    },
    headerActionText: {
      color: theme.colors.accent,
      fontSize: 13,
      fontWeight: '600',
    },
    headerActionMuted: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      fontWeight: '500',
    },
    hero: {
      paddingTop: 28,
      paddingBottom: 24,
    },
    contextLine: {
      color: theme.colors.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '500',
      marginBottom: 8,
    },
    heading: {
      fontFamily: pageTitleFont,
      color: theme.colors.text,
      fontSize: 32,
      fontWeight: '700',
      lineHeight: 42,
      letterSpacing: -0.7,
    },
    lead: {
      color: theme.colors.muted,
      fontSize: 14,
      lineHeight: 23,
      marginTop: 10,
    },
    guestIndex: {
      marginTop: 20,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
    },
    guestRow: {
      minHeight: 54,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 2,
    },
    guestRowTitle: {
      flex: 1,
      color: theme.colors.text,
      fontSize: 16,
      lineHeight: 23,
      fontWeight: '600',
    },
    heroAssistantAction: {
      marginTop: 18,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    accountCard: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    accountCardBody: { paddingVertical: 18 },
    cardHeading: {
      color: theme.colors.text,
      fontSize: 19,
      lineHeight: 27,
      fontWeight: '700',
      letterSpacing: -0.2,
    },
    body: {
      color: theme.colors.textSecondary,
      fontSize: 14,
      lineHeight: 23,
      marginTop: 8,
    },
    note: {
      color: theme.colors.muted,
      fontSize: 12,
      lineHeight: 19,
      marginTop: 8,
    },
    alertBox: {
      marginTop: 12,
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
    primaryButton: {
      backgroundColor: theme.colors.accent,
      minHeight: 50,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 18,
      paddingVertical: 14,
      borderRadius: 8,
      marginTop: 18,
    },
    primaryButtonPressed: {
      backgroundColor: theme.colors.accentHover,
    },
    primaryButtonText: {
      color: theme.colors.onAccent,
      textAlign: 'center',
      fontSize: 15,
      fontWeight: '600',
    },
    accountTaskList: {
      marginTop: 14,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    sectionBlock: {
      marginTop: 22,
    },
    schoolControlWrap: {
      marginTop: 20,
    },
    flatSection: {
      marginTop: 28,
      paddingTop: 20,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
      gap: 6,
    },
    directorySection: {
      marginTop: 28,
      paddingTop: 20,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    sectionHeaderRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: 8,
      paddingBottom: 8,
    },
    sectionTitle: {
      color: theme.colors.text,
      fontSize: 17,
      lineHeight: 24,
      fontWeight: '700',
      letterSpacing: -0.2,
    },
    dividedList: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    listRow: {
      minHeight: 52,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 12,
    },
    directoryRow: {
      minHeight: 52,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      paddingVertical: 13,
      paddingHorizontal: 2,
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    rowCopy: {
      flex: 1,
      minWidth: 0,
    },
    rowTitle: {
      color: theme.colors.text,
      fontSize: 15,
      fontWeight: '600',
      lineHeight: 22,
    },
    rowDetail: {
      color: theme.colors.muted,
      fontSize: 13,
      lineHeight: 20,
      marginTop: 2,
    },
    rowArrow: {
      color: theme.colors.accent,
      fontSize: 18,
    },
    secondaryAction: {
      minHeight: 46,
      alignSelf: 'stretch',
      justifyContent: 'center',
      paddingVertical: 11,
      paddingHorizontal: 14,
      marginTop: 8,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface,
    },
    secondaryActionText: {
      color: theme.colors.accent,
      textAlign: 'center',
      fontSize: 14,
      fontWeight: '600',
    },
    guestPlannerWrap: {
      marginTop: 18,
    },
    demoSection: {
      marginTop: 28,
      paddingTop: 18,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    quietLinkButton: {
      minHeight: 44,
      alignSelf: 'flex-start',
      justifyContent: 'center',
      paddingVertical: 8,
      paddingHorizontal: 2,
      marginTop: 4,
    },
    quietLinkText: {
      color: theme.colors.accent,
      fontSize: 14,
      fontWeight: '600',
    },
    rowPressed: {
      backgroundColor: theme.colors.surfaceInteractive,
    },
  });
