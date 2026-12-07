import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation, type NavigationProp } from '@react-navigation/native';

import { PROVIDENCE_UNIVERSITY_SCHOOL_ID } from '@campus/shared/src';
import {
  isPuEcampusDataFetchEnabled,
  PU_ECAMPUS_DATA_PAUSED_CODE,
  PU_ECAMPUS_DATA_PAUSED_MESSAGE,
} from '@campus/shared/src/puEcampusDataPolicy';
import {
  TEACHER_LMS_UNAVAILABLE_COPY,
  isTeacherLmsUnavailableNotice,
} from '@campus/shared/src/schoolLogin';

import { useSchool } from '../state/school';
import { finishLoginReturn } from '../utils/loginReturn';
import { safeNavigate } from '../utils/safeNavigate';
import { signInWithStudentId, type LoginProgress } from '../services/studentIdAuth';
import {
  ACCOUNT_SWITCH_PENDING_OFFLINE_DATA,
  ACCOUNT_SWITCH_PENDING_OFFLINE_DATA_MESSAGE,
} from '../services/accountSwitch';
import { isTronClassDataFetchEnabled } from '../services/tronClassDataEnabled';
import type { SchoolSyncSummary } from '../services/schoolSyncSummary';
import {
  SCHOOL_LOGIN_BIND_HINT,
  getSchoolLoginAvailabilityState,
  isSchoolLoginEntryAvailable,
  loadSchoolLoginProviderKinds,
} from '../services/schoolLoginAvailability';
import { Screen, Button } from '../ui/components';
import { SchoolPortalImportEntry } from '../components/SchoolPortalImport';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useHaptics } from '../ui/haptics';

/** How long the confirmed state stays before continuing; longer when some data is missing. */
export const SCHOOL_LOGIN_CONTINUE_DELAY_MS = 1200;
export const SCHOOL_LOGIN_CONTINUE_DELAY_INCOMPLETE_MS = 4000;

type LoginStep =
  | 'idle'
  | 'authenticating'
  | 'syncingCampus'
  | 'syncingTronClass'
  | 'linking'
  | 'success'
  | 'error';

type SSOLoginScreenProps = {
  navigation?: {
    goBack?: () => void;
    navigate?: (screen: string, params?: Record<string, unknown>) => void;
  };
  route?: { params?: { returnTo?: string } };
};

type LoginAttempt = { provider: 'school' | 'platform' };

function LoginSection({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children?: React.ReactNode;
}) {
  const styles = useThemeStyleSheet(createStyles);
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>
          {title}
        </Text>
        {subtitle ? <Text style={styles.note}>{subtitle}</Text> : null}
      </View>
      {children}
    </View>
  );
}

export function SSOLoginScreen(props: SSOLoginScreenProps) {
  const { school } = useSchool();
  return <SchoolLoginContent key={school.id} school={school} {...props} />;
}

function SchoolLoginContent(
  props: SSOLoginScreenProps & { school: ReturnType<typeof useSchool>['school'] },
) {
  const { school } = props;
  const styles = useThemeStyleSheet(createStyles);
  const haptics = useHaptics();
  const passwordInput = useRef<TextInput>(null);
  const routeNavigation = useNavigation<NavigationProp<Record<string, undefined>>>();
  const nav = props?.navigation ?? routeNavigation;

  const [schoolLoginState, setSchoolLoginState] = useState(
    getSchoolLoginAvailabilityState(school.id),
  );
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0);
  const schoolLoginAvailable = schoolLoginState === 'available' && isSchoolLoginEntryAvailable(school.id);
  const checkingSchoolLogin = schoolLoginState === 'unknown' || schoolLoginState === 'loading';

  const [studentIdInput, setStudentIdInput] = useState('');
  const [studentPwInput, setStudentPwInput] = useState('');
  const [step, setStep] = useState<LoginStep>('idle');
  const [stageDetail, setStageDetail] = useState('確認學校帳號');
  const [error, setError] = useState<string | null>(null);
  const [isRetryable, setIsRetryable] = useState(false);
  const [syncSummary, setSyncSummary] = useState<SchoolSyncSummary | null>(null);
  const [welcome, setWelcome] = useState('');
  const [leavingForPlatform, setLeavingForPlatform] = useState(false);
  const mounted = useRef(true);
  const activeAttempt = useRef<LoginAttempt | null>(null);
  const successTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const continuedAttempt = useRef<LoginAttempt | null>(null);
  // With a screen reader the confirmation is read aloud; leaving on a timer would cut it off
  // (WCAG 2.2.1), so the person continues with 繼續 instead.
  const screenReaderOn = useRef(false);

  useEffect(() => {
    let active = true;
    Promise.resolve(AccessibilityInfo.isScreenReaderEnabled?.()).then(
      (enabled) => {
        if (active) screenReaderOn.current = enabled === true;
      },
      () => undefined,
    );
    const subscription = AccessibilityInfo.addEventListener?.('screenReaderChanged', (enabled) => {
      screenReaderOn.current = enabled;
    });
    return () => {
      active = false;
      subscription?.remove();
    };
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Authentication may still finish; only this screen's callbacks are invalidated.
      activeAttempt.current = null;
      if (successTimer.current !== null) clearTimeout(successTimer.current);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const pending = loadSchoolLoginProviderKinds(school.id);
    setSchoolLoginState(getSchoolLoginAvailabilityState(school.id));
    void pending.then(() => {
      if (active) setSchoolLoginState(getSchoolLoginAvailabilityState(school.id));
    });
    return () => { active = false; };
  }, [school.id, availabilityAttempt]);

  function beginAttempt(provider: LoginAttempt['provider']) {
    if (!mounted.current || activeAttempt.current) return null;
    const attempt: LoginAttempt = { provider };
    activeAttempt.current = attempt;
    return attempt;
  }

  function isCurrent(attempt: LoginAttempt) {
    return mounted.current && activeAttempt.current === attempt;
  }

  /** Leaves the confirmed screen once, and only for the attempt that is still current. */
  function continueAfterLogin(attempt: LoginAttempt) {
    if (successTimer.current !== null) {
      clearTimeout(successTimer.current);
      successTimer.current = null;
    }
    if (!isCurrent(attempt) || continuedAttempt.current === attempt) return;
    continuedAttempt.current = attempt;
    void import('../services/companionEngine')
      .then((m) => m.recordCompanionFeatureSignal('sso_login'))
      .catch(() => undefined);
    finishLoginReturn(nav, props.route?.params?.returnTo);
  }

  useFocusEffect(
    useCallback(() => {
      if (activeAttempt.current?.provider === 'platform') {
        activeAttempt.current = null;
        setLeavingForPlatform(false);
      }
    }, []),
  );

  const openPlatformAccount = () => {
    if (!nav.navigate || !beginAttempt('platform')) return;
    setLeavingForPlatform(true);
    nav.navigate('NuniWorkspace');
  };

  const schoolName = school.name;

  const stepLabels: Record<LoginStep, string> = {
    idle: '等待登入',
    authenticating: '確認學校帳號',
    syncingCampus: '同步 E 校園資料',
    syncingTronClass: '同步課程資料',
    linking: '連上學校帳號',
    success: '登入完成',
    error: '登入失敗',
  };

  const handleStudentIdLogin = async () => {
    if (
      !schoolLoginAvailable ||
      school.id !== PROVIDENCE_UNIVERSITY_SCHOOL_ID ||
      !studentIdInput.trim() ||
      !studentPwInput.trim()
    )
      return;
    const attempt = beginAttempt('school');
    if (!attempt) return;
    setError(null);
    setSyncSummary(null);
    setIsRetryable(false);
    setStep('authenticating');
    setStageDetail('確認學校帳號');

    const onProgress = (progressStep: LoginProgress, detail?: string) => {
      if (!isCurrent(attempt)) return;
      setStep(progressStep);
      const detailCopy: Record<string, string> = {
        'TronClass 暫時無法連線': '玩課雲暫時無法連線',
        '已略過 LMS（TronClass）連線': '此版本尚未開啟課程平台連線',
        'E校園暫時無法連線，使用 TronClass 資料': 'E 校園尚未連線，課程平台仍可使用',
      };
      setStageDetail((detail && detailCopy[detail]) || stepLabels[progressStep]);
    };

    try {
      const result = await signInWithStudentId({
        studentId: studentIdInput,
        password: studentPwInput,
        schoolId: school.id,
        schoolName,
        onProgress,
      });

      // 登入服務已在完成前要求帳號層重新讀取角色；這個畫面可能已隨導覽切換卸載，不在這裡讀取。
      if (!isCurrent(attempt)) return;
      // Both the school provider and the profile refresh have answered: only now is it a success.
      const deptLabel = result.department ? `（${result.department}）` : '';
      const greeting = `歡迎，${result.displayName}${deptLabel}`;
      setStep('success');
      setWelcome(greeting);
      setSyncSummary(result.syncSummary ?? null);
      setStudentPwInput('');
      haptics.success();
      AccessibilityInfo.announceForAccessibility(
        result.syncSummary?.incomplete ? `登入完成，${greeting}。部分資料尚未取得。` : `登入完成，${greeting}`,
      );
      successTimer.current = setTimeout(
        () => {
          successTimer.current = null;
          if (!screenReaderOn.current) continueAfterLogin(attempt);
        },
        result.syncSummary?.incomplete
          ? SCHOOL_LOGIN_CONTINUE_DELAY_INCOMPLETE_MS
          : SCHOOL_LOGIN_CONTINUE_DELAY_MS,
      );
    } catch (loginError) {
      if (!isCurrent(attempt)) return;
      activeAttempt.current = null;
      console.warn('Student ID login error:', loginError);
      setStudentPwInput('');
      const message = loginError instanceof Error ? loginError.message : '';
      const code =
        loginError && typeof loginError === 'object' && 'code' in loginError
          ? String((loginError as { code?: unknown }).code || '')
          : '';
      setError(
        isTeacherLmsUnavailableNotice(message)
          ? TEACHER_LMS_UNAVAILABLE_COPY
          : code === PU_ECAMPUS_DATA_PAUSED_CODE || message === PU_ECAMPUS_DATA_PAUSED_MESSAGE
            ? PU_ECAMPUS_DATA_PAUSED_MESSAGE
            : code === ACCOUNT_SWITCH_PENDING_OFFLINE_DATA
              ? ACCOUNT_SWITCH_PENDING_OFFLINE_DATA_MESSAGE
              : '學校帳號登入未完成，請確認帳號密碼與網路連線後重試。',
      );
      setIsRetryable(true);
      setStep('error');
    }
  };

  const handleRetry = () => {
    if (!mounted.current || activeAttempt.current) return;
    setStep('idle');
    setStageDetail('確認學校帳號');
    setError(null);
    setIsRetryable(false);
  };

  const isBusy =
    step === 'authenticating' ||
    step === 'syncingCampus' ||
    step === 'syncingTronClass' ||
    step === 'linking';

  const formLocked = isBusy || leavingForPlatform || step === 'success';

  return (
    <Screen noPadding>
      <ScrollView
        testID="sso-login-form"
        style={styles.scroll}
        contentContainerStyle={styles.content}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View style={styles.intro}>
          <Text style={styles.schoolName}>{schoolName}</Text>
          <Text accessibilityRole="header" style={styles.heading}>
            從你的課程開始。
          </Text>
          <Text style={styles.body}>只有讀取個人校務資料，才需要連線學校帳號。</Text>
        </View>

        {schoolLoginAvailable ? (
          <LoginSection title="學校帳號登入" subtitle="使用靜宜 E 校園帳號與密碼">
            <View style={styles.fields}>
              <View style={styles.field}>
                <Text nativeID="student-id-label" style={styles.label}>
                  學號
                </Text>
                <TextInput
                  testID="student-id-input"
                  accessibilityLabel="學號"
                  accessibilityLabelledBy="student-id-label"
                  value={studentIdInput}
                  onChangeText={setStudentIdInput}
                  placeholder="輸入 E 校園帳號"
                  placeholderTextColor={theme.colors.muted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="username"
                  textContentType="username"
                  returnKeyType="next"
                  onSubmitEditing={() => passwordInput.current?.focus()}
                  editable={!formLocked}
                  style={styles.input}
                />
              </View>
              <View style={styles.field}>
                <Text nativeID="student-password-label" style={styles.label}>
                  密碼
                </Text>
                <TextInput
                  ref={passwordInput}
                  testID="student-password-input"
                  accessibilityLabel="密碼"
                  accessibilityLabelledBy="student-password-label"
                  value={studentPwInput}
                  onChangeText={setStudentPwInput}
                  placeholder="輸入 E 校園密碼"
                  placeholderTextColor={theme.colors.muted}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="current-password"
                  textContentType="password"
                  returnKeyType="done"
                  editable={!formLocked}
                  style={styles.input}
                />
              </View>
              <Button
                text={isBusy ? '登入中…' : '使用學號登入'}
                kind="primary"
                onPress={handleStudentIdLogin}
                disabled={formLocked || !studentIdInput.trim() || !studentPwInput.trim()}
              />
              <View style={styles.sourceGuide}>
                <Text style={styles.sourceTitle}>本次可讀取的資料</Text>
                <Text style={styles.note}>
                  {isPuEcampusDataFetchEnabled()
                    ? 'E 校園提供課表、歷年成績與學分紀錄，讀取結果會逐項顯示。'
                    : 'E 校園目前暫停讀取課表、歷年成績與學分紀錄。'}
                </Text>
                <Text style={styles.note}>
                  {isTronClassDataFetchEnabled()
                    ? '玩課雲連線成功後會顯示課程清單的讀取結果。作業與教材需要另外讀取。'
                    : '此版本尚未開啟玩課雲課程連線。'}
                </Text>
              </View>
            </View>
          </LoginSection>
        ) : (
          <LoginSection title={schoolLoginState === 'error'
            ? '無法確認學校登入方式'
            : checkingSchoolLogin ? '確認學校登入方式' : '學校連線尚未開放'}>
            <Text style={styles.body}>
              {schoolLoginState === 'error'
                ? '目前無法取得登入設定，請確認網路後重試。'
                : checkingSchoolLogin
                  ? '正在確認所選學校的登入方式，請稍候。'
                  : SCHOOL_LOGIN_BIND_HINT}
            </Text>
            {schoolLoginState === 'error' ? (
              <Button
                text="重新確認學校登入"
                kind="secondary"
                onPress={() => setAvailabilityAttempt((attempt) => attempt + 1)}
                disabled={formLocked}
              />
            ) : null}
          </LoginSection>
        )}

        {isBusy ? (
          <View
            style={styles.status}
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={`登入處理中，${stageDetail}`}
            accessibilityState={{ busy: true }}
            accessibilityLiveRegion="polite"
          >
            <ActivityIndicator color={theme.colors.accent} />
            <View style={styles.statusContent}>
              <Text style={styles.statusTitle}>{stageDetail}</Text>
              <Text style={styles.note}>正在讀取學校資料，請保持網路連線。</Text>
            </View>
          </View>
        ) : null}

        {step === 'error' && error ? (
          <View style={styles.errorPanel}>
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
              {error}
            </Text>
            {isRetryable ? <Button text="重新嘗試" onPress={handleRetry} kind="secondary" /> : null}
          </View>
        ) : null}

        {step === 'success' ? (
          <View style={styles.resultPanel} accessibilityLiveRegion="polite">
            <View style={styles.resultHeading}>
              <Ionicons name="checkmark-circle" size={24} color={theme.colors.success} />
              <View style={styles.statusContent}>
                <Text style={styles.statusTitle}>登入完成</Text>
                {welcome ? <Text style={styles.body}>{welcome}</Text> : null}
                {syncSummary ? (
                  <Text style={styles.note}>
                    {syncSummary.incomplete
                      ? '部分資料尚未取得，可先查看已完成的項目。'
                      : '本次資料讀取結果'}
                  </Text>
                ) : null}
              </View>
            </View>
            {syncSummary?.items.map((item) => (
              <View key={item.key} style={styles.resultRow}>
                <Ionicons
                  name={
                    item.state === 'received' || item.state === 'empty'
                      ? 'checkmark-circle-outline'
                      : 'time-outline'
                  }
                  size={20}
                  color={
                    item.state === 'received' || item.state === 'empty'
                      ? theme.colors.success
                      : theme.colors.muted
                  }
                />
                <View style={styles.statusContent}>
                  <Text style={styles.label}>
                    {item.title} · {item.source}
                  </Text>
                  <Text style={styles.note}>{item.detail}</Text>
                </View>
              </View>
            ))}
            <Button
              text="繼續"
              kind="primary"
              accessibilityLabel="繼續，離開登入頁"
              onPress={() => {
                const attempt = activeAttempt.current;
                if (attempt) continueAfterLogin(attempt);
              }}
            />
          </View>
        ) : null}

        <SchoolPortalImportEntry
          disabled={formLocked}
          onOpenRecords={(kind) => safeNavigate(nav, 'PersonalImport', { kind })}
        />

        <LoginSection
          title="不用學校帳號，也能匯入"
          subtitle="讀取你自己下載的校務資料"
        >
          <Text style={styles.note}>
            可匯入學校網頁 HTML 存檔、課表截圖、PDF、CSV；先選表格核對再儲存，不必提供校務密碼。
          </Text>
          <Button
            text="匯入課表、成績或活動"
            kind="secondary"
            onPress={() => nav.navigate?.('PersonalImport')}
            disabled={formLocked}
          />
        </LoginSection>

        <LoginSection title="Google 帳號" subtitle="和網頁版使用同一個帳號">
          <Button
            text="用 Google 帳號登入"
            kind="secondary"
            onPress={openPlatformAccount}
            disabled={formLocked}
          />
          <Text style={styles.note}>
            用於加入課程、繳交作業與校園社群。學校課表與成績仍需連線學校帳號。
          </Text>
        </LoginSection>
        <Text style={styles.note}>已同步的資料可離線查看，更新內容時仍需網路連線。</Text>
      </ScrollView>
    </Screen>
  );
}

const createStyles = () =>
  StyleSheet.create({
    scroll: { flex: 1 },
    content: {
      width: '100%',
      maxWidth: 560,
      alignSelf: 'center',
      paddingHorizontal: theme.layout.screenHorizontalPadding,
      paddingTop: theme.layout.contentPaddingTop,
      gap: theme.layout.sectionGap,
      paddingBottom: theme.space.xl,
    },
    intro: { gap: theme.space.sm, paddingVertical: theme.space.md },
    schoolName: { ...theme.typography.label, color: theme.colors.textSecondary },
    section: {
      gap: theme.space.md,
      paddingTop: theme.space.lg,
      borderTopWidth: 1,
      borderTopColor: theme.colors.border,
    },
    sectionHeader: { gap: theme.space.xs },
    sectionTitle: { ...theme.typography.h3, color: theme.colors.text },
    heading: { ...theme.typography.h1, color: theme.colors.text },
    body: { ...theme.typography.body, color: theme.colors.textSecondary },
    fields: { gap: theme.space.md },
    sourceGuide: { gap: theme.space.xs, paddingTop: theme.space.xs },
    sourceTitle: { ...theme.typography.labelSmall, color: theme.colors.textSecondary },
    resultPanel: {
      gap: theme.space.md,
      paddingVertical: theme.space.md,
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor: theme.colors.border,
    },
    resultHeading: { flexDirection: 'row', alignItems: 'center', gap: theme.space.sm },
    resultRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: theme.space.sm,
      paddingTop: theme.space.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.border,
    },
    field: { gap: theme.space.xs },
    label: { ...theme.typography.label, color: theme.colors.text },
    input: {
      minHeight: 48,
      paddingHorizontal: theme.space.md,
      paddingVertical: theme.space.sm,
      borderWidth: 1,
      borderColor: theme.colors.muted,
      borderRadius: theme.radius.md,
      backgroundColor: theme.colors.bg,
      color: theme.colors.text,
      fontSize: 16,
    },
    note: { ...theme.typography.bodySmall, color: theme.colors.muted },
    status: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.space.md,
      paddingVertical: theme.space.md,
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor: theme.colors.border,
    },
    statusContent: { flex: 1, minWidth: 0, gap: theme.space.xs },
    statusTitle: { ...theme.typography.label, color: theme.colors.text },
    errorPanel: {
      gap: theme.space.md,
      paddingVertical: theme.space.md,
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor: theme.colors.danger,
    },
    error: { ...theme.typography.bodySmall, color: theme.colors.danger },
  });
