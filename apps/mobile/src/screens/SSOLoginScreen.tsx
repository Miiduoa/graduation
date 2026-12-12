import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation, type NavigationProp } from '@react-navigation/native';

import { PROVIDENCE_UNIVERSITY_SCHOOL_ID } from '@campus/shared/src';
import {
  PU_ECAMPUS_DATA_PAUSED_CODE,
  PU_ECAMPUS_DATA_PAUSED_MESSAGE,
} from '@campus/shared/src/puEcampusDataPolicy';
import {
  TEACHER_LMS_UNAVAILABLE_COPY,
  isTeacherLmsUnavailableNotice,
} from '@campus/shared/src/schoolLogin';

import { useSchool } from '../state/school';
import { finishLoginReturn, parseLoginReturnTo } from '../utils/loginReturn';
import { signInWithStudentId, type LoginProgress } from '../services/studentIdAuth';
import {
  ACCOUNT_SWITCH_PENDING_OFFLINE_DATA,
  ACCOUNT_SWITCH_PENDING_OFFLINE_DATA_MESSAGE,
} from '../services/accountSwitch';
import type { SchoolSyncItem, SchoolSyncSummary } from '../services/schoolSyncSummary';
import {
  SCHOOL_LOGIN_BIND_HINT,
  getSchoolLoginAvailabilityState,
  isSchoolLoginEntryAvailable,
  loadSchoolLoginProviderKinds,
} from '../services/schoolLoginAvailability';
import { SchoolBrowsingControl } from '../components/SchoolBrowsingControl';
import { Screen } from '../ui/components';
import {
  ActionButton,
  FieldInput,
  FieldPicker,
  PageTitle,
  StatePanel,
  SummaryCard,
  SummaryRow,
  kitType,
} from '../ui/kit';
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

export type SSOLoginRouteParams = {
  returnTo?: string;
  /** `expired`: the school session ran out (M04 重新登入). */
  reason?: 'expired';
  /** Title of the task the person returns to, shown only when it is real. */
  taskTitle?: string;
};

type SSOLoginScreenProps = {
  navigation?: {
    goBack?: () => void;
    navigate?: (screen: string, params?: Record<string, unknown>) => void;
  };
  route?: { params?: SSOLoginRouteParams };
};

type LoginAttempt = { provider: 'school' | 'platform' };

/** Sync item state → the word shown on the confirmed card (never a success claim for missing data). */
export function syncItemStatusLabel(state: SchoolSyncItem['state']): string {
  switch (state) {
    case 'received':
      return '已更新';
    case 'empty':
      return '無資料';
    case 'disabled':
      return '尚未開通';
    default:
      return '未更新';
  }
}

/** 「登入並回到…」 label by return route; falls back to 「登入」. */
function returnLoginLabel(returnTo?: string): string {
  if (!returnTo || !parseLoginReturnTo(returnTo)) return '登入';
  if (/assignment|homework/i.test(returnTo)) return '登入並回到作業';
  if (/course|learn|classroom/i.test(returnTo)) return '登入並回到課務';
  return '登入並回到原頁面';
}

export function SSOLoginScreen(props: SSOLoginScreenProps) {
  const { school } = useSchool();
  const [pickingSchool, setPickingSchool] = useState(false);
  return (
    <>
      <SchoolLoginContent
        key={school.id}
        school={school}
        onPickSchool={() => setPickingSchool(true)}
        {...props}
      />
      {pickingSchool ? (
        <SchoolBrowsingControl
          destination={{
            title: '學校登入',
            onChoose: () => setPickingSchool(false),
            onCancel: () => setPickingSchool(false),
          }}
        />
      ) : null}
    </>
  );
}

function SchoolLoginContent(
  props: SSOLoginScreenProps & {
    school: ReturnType<typeof useSchool>['school'];
    onPickSchool: () => void;
  },
) {
  const { school, onPickSchool } = props;
  const styles = useThemeStyleSheet(createStyles);
  const haptics = useHaptics();
  const passwordInput = useRef<TextInput>(null);
  const routeNavigation = useNavigation<NavigationProp<Record<string, undefined>>>();
  const nav = props?.navigation ?? routeNavigation;
  const params = props.route?.params;
  const expired = params?.reason === 'expired';
  const hasReturnTarget = !!parseLoginReturnTo(params?.returnTo);

  const [schoolLoginState, setSchoolLoginState] = useState(
    getSchoolLoginAvailabilityState(school.id),
  );
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0);
  const schoolLoginAvailable =
    !!school.id && schoolLoginState === 'available' && isSchoolLoginEntryAvailable(school.id);
  const checkingSchoolLogin = schoolLoginState === 'unknown' || schoolLoginState === 'loading';

  const [studentIdInput, setStudentIdInput] = useState('');
  const [studentPwInput, setStudentPwInput] = useState('');
  const [step, setStep] = useState<LoginStep>('idle');
  const [stageDetail, setStageDetail] = useState('確認學校帳號');
  const [error, setError] = useState<string | null>(null);
  const [syncSummary, setSyncSummary] = useState<SchoolSyncSummary | null>(null);
  const [identityLine, setIdentityLine] = useState('');
  const [leavingForPlatform, setLeavingForPlatform] = useState(false);
  const mounted = useRef(true);
  const activeAttempt = useRef<LoginAttempt | null>(null);
  const successTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const continuedAttempt = useRef<LoginAttempt | null>(null);
  // With a screen reader the confirmation is read aloud; leaving on a timer would cut it off
  // (WCAG 2.2.1), so the person continues with 開始使用 instead.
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
    return () => {
      active = false;
    };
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
    finishLoginReturn(nav, params?.returnTo);
  }

  useFocusEffect(
    useCallback(() => {
      if (activeAttempt.current?.provider === 'platform') {
        activeAttempt.current = null;
        setLeavingForPlatform(false);
      }
    }, []),
  );

  const openGoogleSignIn = () => {
    if (!nav.navigate || !beginAttempt('platform')) return;
    setLeavingForPlatform(true);
    nav.navigate('GoogleSignIn');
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
      setIdentityLine(
        [result.displayName, result.department].filter((part) => !!part?.trim()).join('・'),
      );
      setSyncSummary(result.syncSummary ?? null);
      setStudentPwInput('');
      haptics.success();
      AccessibilityInfo.announceForAccessibility(
        result.syncSummary?.incomplete
          ? `登入完成，${greeting}。部分資料尚未取得。`
          : `登入完成，${greeting}`,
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
      setStep('error');
    }
  };

  const isBusy =
    step === 'authenticating' ||
    step === 'syncingCampus' ||
    step === 'syncingTronClass' ||
    step === 'linking';

  const formLocked = isBusy || leavingForPlatform || step === 'success';

  if (step === 'success') {
    // M03 校園身分已確認: the form is gone; only server-confirmed results are listed.
    const rows = [
      { label: '學校帳號', value: '已登入' },
      ...(syncSummary?.items ?? []).map((item) => ({
        label: item.title,
        value: syncItemStatusLabel(item.state),
        tone: item.state === 'received' || item.state === 'empty' ? undefined : ('warning' as const),
      })),
    ];
    return (
      <Screen noPadding>
        <ScrollView
          testID="sso-login-confirmed"
          style={styles.scroll}
          contentContainerStyle={styles.content}
          accessibilityLiveRegion="polite"
        >
          <PageTitle title="校園身分已確認" />
          <SummaryCard testID="school-identity-card">
            <View accessible={false} importantForAccessibility="no-hide-descendants">
              <Ionicons name="checkmark-circle" size={36} color={theme.colors.accent} />
            </View>
            <Text style={styles.identitySchool}>{schoolName}</Text>
            {identityLine ? <Text style={styles.identityName}>{identityLine}</Text> : null}
            <View style={styles.identityRows}>
              {rows.map((row) => (
                <SummaryRow key={row.label} {...row} />
              ))}
            </View>
          </SummaryCard>
          <ActionButton
            label={hasReturnTarget ? '回到原任務' : '開始使用'}
            onPress={() => {
              const attempt = activeAttempt.current;
              if (attempt) continueAfterLogin(attempt);
            }}
          />
        </ScrollView>
      </Screen>
    );
  }

  const primaryLabel = isBusy
    ? '登入中…'
    : step === 'error'
      ? '重新登入'
      : returnLoginLabel(params?.returnTo);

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
        <PageTitle title={expired ? '重新登入' : '登入 nuni'} />

        {expired ? (
          <StatePanel
            kind="unavailable"
            testID="school-session-expired"
            title="學校連線已過期"
            message={params?.taskTitle ? `重新登入後，回到${params.taskTitle}。` : undefined}
          />
        ) : null}

        <Text accessibilityRole="header" style={styles.heading}>
          學校帳號
        </Text>

        <FieldPicker
          testID="school-login-school"
          label="學校"
          value={schoolName || undefined}
          placeholder="選擇學校"
          onPress={formLocked || expired ? undefined : onPickSchool}
        />

        {schoolLoginAvailable ? (
          <View style={styles.fields}>
            <FieldInput
              testID="student-id-input"
              label="帳號"
              value={studentIdInput}
              onChangeText={setStudentIdInput}
              placeholder="輸入學號或教職員帳號"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              textContentType="username"
              returnKeyType="next"
              onSubmitEditing={() => passwordInput.current?.focus()}
              disabled={formLocked}
            />
            <FieldInput
              ref={passwordInput}
              testID="student-password-input"
              label="密碼"
              secure
              value={studentPwInput}
              onChangeText={setStudentPwInput}
              placeholder="輸入密碼"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="current-password"
              textContentType="password"
              returnKeyType="done"
              disabled={formLocked}
              error={step === 'error' && error ? error : undefined}
            />

            {isBusy ? (
              <View
                testID="school-login-progress"
                style={styles.statusCard}
                accessible
                accessibilityRole="progressbar"
                accessibilityLabel={`登入處理中，${stageDetail}`}
                accessibilityState={{ busy: true }}
                accessibilityLiveRegion="polite"
              >
                <ActivityIndicator color={theme.colors.accent} />
                <View style={styles.statusContent}>
                  <Text style={styles.statusTitle}>正在確認身分</Text>
                  <Text style={styles.statusLine}>{stageDetail}</Text>
                </View>
              </View>
            ) : null}

            <ActionButton
              label={primaryLabel}
              onPress={handleStudentIdLogin}
              loading={isBusy}
              disabled={formLocked || !studentIdInput.trim() || !studentPwInput.trim()}
            />
          </View>
        ) : !school.id ? null : schoolLoginState === 'error' ? (
          <StatePanel
            kind="error"
            testID="school-login-availability"
            title="無法確認學校登入方式"
            message="目前無法取得登入設定"
            primaryAction={{
              label: '重新確認學校登入',
              onPress: () => {
                if (!formLocked) setAvailabilityAttempt((attempt) => attempt + 1);
              },
            }}
          />
        ) : checkingSchoolLogin ? (
          <StatePanel kind="loading" title="確認學校登入方式" />
        ) : (
          <StatePanel
            kind="unavailable"
            testID="school-login-availability"
            title="學校連線尚未開放"
          >
            <ActionButton
              variant="ghost"
              label="匯入課表或成績"
              accessibilityHint={SCHOOL_LOGIN_BIND_HINT}
              onPress={() => nav.navigate?.('PersonalImport')}
              disabled={formLocked}
            />
          </StatePanel>
        )}

        {expired ? null : (
          <ActionButton
            variant={step === 'error' ? 'ghost' : 'secondary'}
            label={step === 'error' ? '其他登入方式' : '使用 Google 登入'}
            onPress={openGoogleSignIn}
            disabled={formLocked}
          />
        )}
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
      paddingTop: theme.space.md,
      gap: 20,
      paddingBottom: theme.space.xl,
    },
    heading: { ...kitType.heading, color: theme.colors.text },
    fields: { gap: 16 },
    identitySchool: { ...kitType.heading, color: theme.colors.text },
    identityName: { ...kitType.label, color: theme.colors.text },
    identityRows: { gap: 8, paddingTop: 4 },
    statusCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 16,
      borderRadius: 16,
      backgroundColor: theme.colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.border,
    },
    statusContent: { flex: 1, minWidth: 0, gap: 2 },
    statusTitle: { ...kitType.label, color: theme.colors.text },
    statusLine: { ...kitType.small, color: theme.colors.textSecondary },
  });
