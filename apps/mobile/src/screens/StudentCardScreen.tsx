import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { safeNavigate } from '../utils/safeNavigate';
import { ActionButton, EntryRow, PageTitle, SummaryCard } from '../ui/kit';
import { Ionicons } from '@expo/vector-icons';
import QRCode from 'react-native-qrcode-svg';
import type { User } from 'firebase/auth';
import {
  readServerVerifiedTronClassSchoolAccount,
  readVerifiedTronClassSchoolAccount,
  subscribeVerifiedTronClassSchoolAccount,
} from '@campus/shared/src/tronClassSchoolSession';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import {
  getStudentCardService,
  maskStudentId,
  STUDENT_CARD_TTL_MS,
} from '@campus/shared/src/studentCard';
import { useAuth, type UserProfile } from '../state/auth';
import { useSchool } from '../state/school';
import {
  requestStudentCardCode,
  StudentCardUnavailable,
  type StudentCardCode,
} from '../services/studentCard';
import { isDemoUid } from '../services/demoSession';
import {
  beginStudentCardNfcPresentation,
  getStudentCardNfcCapabilities,
  StudentCardNfcError,
} from '../services/studentCardNfc';
import { StudentCardNfc } from '../components/StudentCardNfc';
import { AccountDemoStudentCard } from '../components/AccountDemoStudentCard';
import { useOptionalNuniSession } from '../state/nuniSession';
import { theme } from '../ui/theme';
import { pageTitleFont } from '../ui/styles';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../ui/navigationTheme';

type Icon = React.ComponentProps<typeof Ionicons>['name'];

// The physical-card face stays a fixed forest/ink surface so it reads as a credential in any theme.
const CARD = {
  face: '#163D34',
  ink: '#FFFDF7',
  muted: '#CFE3D7',
  rule: '#74978A',
};
// QR codes must stay dark on white, quiet zone included, regardless of theme.
const QR_INK = '#101A17';
const QR_PAPER = '#FFFFFF';

function Action({
  label,
  icon,
  onPress,
  secondary,
}: {
  label: string;
  icon: Icon;
  onPress: () => void;
  secondary?: boolean;
}) {
  const s = useThemeStyleSheet(createStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [s.button, secondary && s.secondary, pressed && s.pressed]}
    >
      <Ionicons name={icon} size={20} color={secondary ? theme.colors.text : theme.colors.onAccent} />
      <Text style={[s.buttonText, secondary && s.secondaryText]}>{label}</Text>
    </Pressable>
  );
}

function Presentation({
  user,
  schoolId,
  schoolName,
  studentId,
  mode,
  onClose,
}: {
  user: User;
  schoolId: string;
  schoolName: string;
  studentId: string;
  mode: 'number' | 'code' | 'nfc';
  onClose: () => void;
}) {
  const { width } = useWindowDimensions();
  const [code, setCode] = useState<StudentCardCode | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const [transport, setTransport] = useState<'qr' | 'nfc'>(mode === 'nfc' ? 'nfc' : 'qr');
  const [canPresentNfc, setCanPresentNfc] = useState(mode === 'nfc');
  const [nfcReady, setNfcReady] = useState(false);
  const [nfcError, setNfcError] = useState('');
  const [shown, setShown] = useState(false);
  const [nfcAttempt, setNfcAttempt] = useState(0);
  const openedAt = useRef(now);
  const s = useThemeStyleSheet(createStyles);
  const requestCode = mode !== 'number';
  useEffect(() => {
    if (!requestCode) return;
    let mounted = true;
    void getStudentCardNfcCapabilities()
      .then((capability) => {
        if (mounted) setCanPresentNfc(capability.canPresent && capability.enabled);
      })
      .catch(() => {
        if (mounted) setCanPresentNfc(false);
      });
    return () => {
      mounted = false;
    };
  }, [requestCode]);
  useEffect(() => {
    if (!requestCode) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setError('連線逾時，請收起後再試。');
    }, 15_000);
    void requestStudentCardCode(user, schoolId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setNow(Date.now());
          setCode(result);
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            reason instanceof StudentCardUnavailable ? reason.message : '無法連線，請收起後再試。',
          );
        }
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [requestCode, schoolId, user]);

  useEffect(() => {
    if (!shown || transport !== 'nfc' || !code) return;
    const controller = new AbortController();
    setNfcReady(false);
    setNfcError('');
    const frame = requestAnimationFrame(() => {
      void beginStudentCardNfcPresentation(code, controller.signal, () => {
        if (!controller.signal.aborted) {
          controller.abort();
          setNfcReady(false);
          setNfcError('感應已停止，請重新開啟或使用 QR Code。');
        }
      })
        .then(() => {
          if (!controller.signal.aborted) setNfcReady(true);
        })
        .catch((reason: unknown) => {
          if (!controller.signal.aborted)
            setNfcError(
              reason instanceof StudentCardNfcError
                ? reason.message
                : '無法開啟感應，請改用 QR Code。',
            );
        });
    });
    return () => {
      cancelAnimationFrame(frame);
      controller.abort();
    };
  }, [code, transport, shown, nfcAttempt]);

  const endsAt = code?.expiresAt ?? openedAt.current + STUDENT_CARD_TTL_MS;
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    const deadline = setTimeout(onClose, Math.max(0, endsAt - Date.now()));
    return () => {
      clearInterval(timer);
      clearTimeout(deadline);
    };
  }, [endsAt, onClose]);
  const seconds = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const visibleCode = requestCode && seconds > 0 ? code : null;
  return (
    <Modal
      visible
      onRequestClose={onClose}
      onShow={() => setShown(true)}
      testID="student-card-presentation"
      animationType="none"
      presentationStyle="fullScreen"
    >
      <SafeAreaView style={s.presentation} accessibilityViewIsModal onAccessibilityEscape={onClose}>
        <ScrollView contentContainerStyle={s.sheet}>
          <Text style={s.sheetSchool}>{schoolName}</Text>
          <Text accessibilityRole="header" style={s.sheetTitle}>
            {requestCode ? (transport === 'nfc' ? 'NFC 感應出示' : '學號驗證碼') : '出示學號'}
          </Text>
          {requestCode && !code && !error && (
            <ActivityIndicator accessibilityLabel="正在取得驗證碼" color={theme.colors.accent} />
          )}
          {error ? (
            <Text accessibilityRole="alert" style={s.sheetNote}>
              {error}
            </Text>
          ) : null}
          {visibleCode && transport === 'qr' ? (
            <View accessible accessibilityLabel="供對方掃描的限時學號驗證碼" style={s.qr}>
              <QRCode
                value={`https://nuni.tw/student-card/verify#${visibleCode.token}`}
                size={Math.max(120, Math.min(256, width - 88))}
                quietZone={16}
                color={QR_INK}
                backgroundColor={QR_PAPER}
              />
            </View>
          ) : null}
          {visibleCode && transport === 'nfc' && (
            <View style={s.nfcPresentation}>
              <Ionicons
                accessible={false}
                name={nfcError ? 'alert-circle-outline' : 'radio-outline'}
                size={56}
                color={nfcError ? theme.colors.danger : theme.colors.accent}
              />
              <Text accessibilityLiveRegion="polite" style={s.nfcTitle}>
                {nfcError ? '感應尚未開啟' : nfcReady ? '靠近對方手機' : '正在開啟感應…'}
              </Text>
              <Text accessibilityRole={nfcError ? 'alert' : undefined} style={s.sheetNote}>
                {nfcError || '請對方在 nuni 開啟「感應核對」，再靠近這支手機背面。'}
              </Text>
              {!nfcReady && !nfcError && (
                <ActivityIndicator color={theme.colors.accent} accessibilityLabel="正在開啟感應" />
              )}
              {nfcReady && (
                <View style={s.nfcStatusRow}>
                  <Ionicons
                    accessible={false}
                    name="checkmark-circle"
                    size={18}
                    color={theme.colors.success}
                  />
                  <Text style={s.nfcStatus}>感應出示已開啟</Text>
                </View>
              )}
              {nfcError && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setNfcAttempt((value) => value + 1)}
                  style={s.retryNfc}
                >
                  <Text style={s.retryText}>重新開啟感應</Text>
                </Pressable>
              )}
            </View>
          )}
          {(!requestCode || visibleCode) && (
            <>
              <Text style={s.number}>{code?.studentId ?? studentId}</Text>
              <Text style={s.sheetNote}>
                {requestCode
                  ? transport === 'nfc'
                    ? '請以對方手機顯示的核對結果為準。'
                    : '請對方掃描並核對學號末碼。每組驗證碼限用一次。'
                  : '個人檔案學號 · 未經校方核驗'}
              </Text>
              <Text style={s.countdown}>{seconds} 秒後收起</Text>
              {requestCode && (
                <View style={s.expiryTrack} accessible={false}>
                  <View
                    style={[s.expiryProgress, { width: `${Math.min(100, (seconds / 60) * 100)}%` }]}
                  />
                </View>
              )}
            </>
          )}
          {visibleCode && (canPresentNfc || transport === 'nfc') && (
            <View style={s.transports} accessibilityRole="tablist">
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: transport === 'nfc' }}
                onPress={() => setTransport('nfc')}
                style={[s.transport, transport === 'nfc' && s.transportSelected]}
              >
                <Text style={[s.transportText, transport === 'nfc' && s.transportTextSelected]}>
                  NFC 感應
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: transport === 'qr' }}
                onPress={() => setTransport('qr')}
                style={[s.transport, transport === 'qr' && s.transportSelected]}
              >
                <Text style={[s.transportText, transport === 'qr' && s.transportTextSelected]}>
                  QR Code
                </Text>
              </Pressable>
            </View>
          )}
        </ScrollView>
        <Pressable accessibilityRole="button" onPress={onClose} style={s.close}>
          <Text style={s.closeText}>收起學生證</Text>
        </Pressable>
      </SafeAreaView>
    </Modal>
  );
}

export default function StudentCardScreen({
  route,
}: { route?: { params?: { section?: string } } } = {}) {
  const auth = useAuth();
  const platform = useOptionalNuniSession();
  const { selectionReady, selection, school } = useSchool();
  const focused = useIsFocused();
  const s = useThemeStyleSheet(createStyles);
  const user = auth.user;
  const profile = auth.profile;
  const schoolId = toPublicSchoolId(selection.schoolId);
  const ready = selectionReady && !auth.loading && !auth.profileLoading && !platform?.loading;
  const platformSession =
    platform && !platform.pendingLogout && !platform.error ? platform.session : null;
  const verified = useSyncExternalStore(subscribeVerifiedTronClassSchoolAccount,
    readVerifiedTronClassSchoolAccount, readServerVerifiedTronClassSchoolAccount);
  const awaitingStudentRole = !!platformSession && !!verified && verified.schoolId === schoolId &&
    verified.scopeKey === JSON.stringify([platformSession.platformAccountId, platformSession.context]);
  let issue: string | undefined;
  if (!ready) issue = '正在確認帳號與學校…';
  else if (!user || user.isAnonymous || auth.tokenExpired) issue = awaitingStudentRole
    ? '學校帳號已驗證，校方尚未確認學生身分。' : '請先登入學校帳號。';
  else if (profile?.uid !== user.uid) issue = '目前無法讀取這個帳號的個人檔案。';
  else if (profile.role !== 'student') issue = '學生證僅提供學生帳號使用。';
  else if (
    !schoolId ||
    toPublicSchoolId(profile.schoolId) !== schoolId ||
    toPublicSchoolId(school.id) !== schoolId
  )
    issue = '請切回帳號所屬的學校，再開啟學生證。';
  if (!focused) return null;
  const regularCard =
    issue || !user || !profile || !schoolId ? (
      <ScrollView style={s.page} contentContainerStyle={s.content}>
        <PageTitle title="學生證" />
        <Text style={s.body}>{issue}</Text>
        {ready && <StudentCardNfc key={JSON.stringify([user?.uid, schoolId])} />}
        {ready && schoolId && <OfficialService key={schoolId} schoolId={schoolId} />}
      </ScrollView>
    ) : (
      <Wallet
        key={JSON.stringify([user.uid, school.id, profile.studentId])}
        user={user}
        profile={profile}
        schoolId={schoolId}
        schoolName={school.name}
        nfcFirst={route?.params?.section === 'nfc'}
      />
    );
  if (ready && platformSession && schoolId) {
    return (
      <AccountDemoStudentCard
        key={JSON.stringify([platformSession.platformAccountId, platformSession.context, schoolId])}
        accountId={platformSession.platformAccountId}
        context={platformSession.context}
        schoolId={schoolId}
        sessionExpiresAt={platformSession.expiresAt}
        request={platform!.bffRequest}
        fallback={regularCard}
        footer={<OfficialService schoolId={schoolId} />}
      />
    );
  }
  return regularCard;
}

function Wallet({
  user,
  profile,
  schoolId,
  schoolName,
  nfcFirst,
}: {
  nfcFirst: boolean;
  user: User;
  profile: UserProfile;
  schoolId: string;
  schoolName: string;
}) {
  const s = useThemeStyleSheet(createStyles);
  const navigation = useNavigation();
  const bottom = useTabBarContentBottomPadding();
  const [show, setShow] = useState<'number' | 'code' | 'nfc' | null>(null);
  const close = React.useCallback(() => setShow(null), []);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') close();
    });
    return () => {
      sub.remove();
    };
  }, [close]);
  const studentId = profile.studentId?.trim() ?? '';
  // School login may use "<student ID> 同學" when no name is returned.
  const name = profile.displayName?.trim();
  const safeName =
    name && !(studentId && name.toLowerCase().includes(studentId.toLowerCase()))
      ? name
      : '持卡學生';
  const demo = isDemoUid(user.uid) || user.uid.startsWith('test-');
  const department = profile.department?.trim();
  // A shortcut may bring the controls into view but never starts a reader or issues a token.
  const nfc = <StudentCardNfc onPresent={demo ? undefined : () => setShow('nfc')} />;
  return (
    <ScrollView style={s.page} contentContainerStyle={[s.content, { paddingBottom: bottom }]}>
      <PageTitle title="學生證" />
      {nfcFirst ? nfc : null}
      <View
        style={s.card}
        testID="student-card-face"
        accessibilityLabel={demo ? '示範帳號的學生證' : undefined}
      >
        <View style={s.cardIssuer}>
          <Text style={s.cardWordmark}>nuni</Text>
          <Text style={s.cardKind}>校園身分</Text>
        </View>
        <View style={s.cardHolder}>
          <View style={s.cardAvatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Ionicons name="person-outline" size={28} color={CARD.ink} />
          </View>
          <View style={s.cardHolderCopy}>
            <Text style={s.cardName}>{safeName}</Text>
            <Text style={s.cardSchool}>{schoolName}</Text>
          </View>
        </View>
        {department ? <Text style={s.cardDepartment}>{department}</Text> : null}
        <View style={s.cardFoot}>
          <Text style={s.cardLabel}>學號</Text>
          <Text style={s.masked} accessibilityLabel={studentId ? '學號已隱藏' : '未提供學號'}>
            {studentId ? maskStudentId(studentId) : '未提供學號'}
          </Text>
        </View>
      </View>
      <View style={s.section}>
        {!demo ? (
          <ActionButton
            label="出示 QR 身分碼"
            icon="qr-code-outline"
            accessibilityHint="切換 App 會自動收起"
            onPress={() => setShow('code')}
          />
        ) : null}
        {studentId ? (
          <ActionButton
            variant={demo ? 'primary' : 'secondary'}
            label="出示學號"
            icon="expand-outline"
            onPress={() => setShow('number')}
          />
        ) : null}
      </View>
      <SummaryCard
        title="驗證方式"
        testID="student-card-verification"
        rows={[
          ...(!demo ? [{ label: '身分碼效期', value: `${Math.round(STUDENT_CARD_TTL_MS / 1000)} 秒` }] : []),
          { label: '完整學號', value: '出示時才顯示' },
        ]}
      />
      <EntryRow
        testID="student-card-privacy"
        icon="shield-checkmark-outline"
        name="驗證與隱私設定"
        onPress={() => {
          safeNavigate(navigation, 'PrivacyData');
        }}
      />
      {nfcFirst ? null : nfc}
      <OfficialService schoolId={schoolId} />
      {show && (
        <Presentation
          user={user}
          schoolId={schoolId}
          schoolName={schoolName}
          studentId={studentId}
          mode={show}
          onClose={close}
        />
      )}
    </ScrollView>
  );
}

function OfficialService({ schoolId }: { schoolId: string }) {
  const s = useThemeStyleSheet(createStyles);
  const [linkError, setLinkError] = useState(false);
  const service = getStudentCardService(
    schoolId,
    Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web',
  );
  if (!service) return null;
  return (
    <View style={s.section}>
      <Text accessibilityRole="header" style={s.title}>
        校方學生證服務
      </Text>
      <Text style={s.body}>{service.detail}</Text>
      <Action
        label={service.name}
        icon="open-outline"
        secondary
        onPress={() => {
          setLinkError(false);
          void Linking.openURL(service.url).catch(() => setLinkError(true));
        }}
      />
      {linkError && (
        <Text accessibilityRole="alert" style={s.body}>
          無法開啟校方網站，請稍後再試。
        </Text>
      )}
    </View>
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { backgroundColor: theme.colors.bg },
    content: { width: '100%', maxWidth: 560, alignSelf: 'center', padding: 20, gap: 28 },
    card: {
      backgroundColor: CARD.face,
      borderRadius: 20,
      padding: 20,
      gap: 16,
    },
    cardIssuer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    cardWordmark: { color: CARD.ink, fontSize: 22, lineHeight: 30, fontWeight: '700' },
    cardKind: { color: CARD.muted, fontSize: 12, lineHeight: 18 },
    cardHolder: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    cardAvatar: {
      width: 48,
      height: 48,
      borderRadius: 24,
      borderWidth: 1,
      borderColor: CARD.rule,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cardHolderCopy: { flex: 1, minWidth: 0 },
    cardName: { color: CARD.ink, fontSize: 22, lineHeight: 30, fontWeight: '700' },
    cardSchool: { color: CARD.muted, fontSize: 16, lineHeight: 24, fontWeight: '500' },
    cardDepartment: { color: CARD.ink, fontSize: 16, lineHeight: 24, fontWeight: '500' },
    cardFoot: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 12,
    },
    cardLabel: { color: CARD.muted, fontSize: 13 },
    masked: {
      color: CARD.ink,
      fontSize: 18,
      fontVariant: ['tabular-nums'],
      letterSpacing: 1.8,
    },
    section: { gap: 12 },
    title: { color: theme.colors.text, fontSize: 19, fontWeight: '700' },
    body: { color: theme.colors.textSecondary, fontSize: 15, lineHeight: 23 },
    button: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
      minHeight: 50,
      padding: 12,
      borderRadius: theme.radius.lg,
      backgroundColor: theme.colors.accent,
    },
    buttonText: { color: theme.colors.onAccent, fontSize: 16, fontWeight: '600', flexShrink: 1 },
    secondary: {
      backgroundColor: 'transparent',
      borderColor: theme.colors.text,
      borderWidth: 1,
    },
    secondaryText: { color: theme.colors.text },
    pressed: { opacity: 0.78 },
    presentation: { flex: 1, backgroundColor: theme.colors.bg },
    sheet: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24 },
    sheetSchool: {
      color: theme.colors.text,
      fontFamily: pageTitleFont,
      fontSize: 22,
      textAlign: 'center',
      fontWeight: '700',
    },
    sheetTitle: { color: theme.colors.textSecondary, fontSize: 15, textAlign: 'center' },
    qr: {
      backgroundColor: QR_PAPER,
      borderRadius: theme.radius.sm,
      borderWidth: 1,
      borderColor: theme.colors.border,
      marginVertical: 4,
    },
    number: {
      color: theme.colors.text,
      maxWidth: '100%',
      fontSize: 32,
      fontWeight: '700',
      textAlign: 'center',
      fontVariant: ['tabular-nums'],
    },
    sheetNote: { color: theme.colors.textSecondary, fontSize: 15, lineHeight: 22, textAlign: 'center' },
    countdown: { color: theme.colors.textSecondary, fontSize: 14, fontVariant: ['tabular-nums'] },
    expiryTrack: {
      width: 120,
      height: 3,
      backgroundColor: theme.colors.border,
      borderRadius: 2,
      overflow: 'hidden',
    },
    expiryProgress: { height: '100%', backgroundColor: theme.colors.accent },
    nfcPresentation: { alignItems: 'center', gap: 14, paddingVertical: 12 },
    nfcTitle: { color: theme.colors.text, fontSize: 26, fontWeight: '700', textAlign: 'center' },
    nfcStatusRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    nfcStatus: { color: theme.colors.success, fontSize: 14, fontWeight: '600' },
    retryNfc: {
      minHeight: 44,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: theme.radius.lg,
      borderWidth: 1,
      borderColor: theme.colors.text,
      alignItems: 'center',
      justifyContent: 'center',
    },
    retryText: { color: theme.colors.text, fontWeight: '600', fontSize: 14 },
    transports: {
      flexDirection: 'row',
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.border,
      marginTop: 8,
    },
    transport: {
      minHeight: 44,
      minWidth: 108,
      paddingHorizontal: 16,
      paddingVertical: 12,
      alignItems: 'center',
      justifyContent: 'center',
      borderBottomWidth: 2,
      borderBottomColor: 'transparent',
    },
    transportSelected: { borderBottomColor: theme.colors.accent },
    transportText: { color: theme.colors.textSecondary, fontWeight: '600', fontSize: 14 },
    transportTextSelected: { color: theme.colors.text },
    close: {
      backgroundColor: theme.colors.accent,
      minHeight: 50,
      borderRadius: theme.radius.lg,
      alignItems: 'center',
      justifyContent: 'center',
      marginHorizontal: 24,
      marginVertical: 12,
      padding: 12,
    },
    closeText: { color: theme.colors.onAccent, fontWeight: '600', fontSize: 16 },
  });
