/**
 * 課堂點名 (Figma M13, states LA178/LA179/LA181/LA183/LA553/LA561/LA563/LA765/LA766/R795).
 *
 * Built on the real classroom attendance service (`joinLiveSession` + the server
 * receipt in `groups/{id}/liveSessions/{id}/attendance`). The teacher's code is a
 * long server token, so the code field is a single input rather than digit cells.
 * Success is only shown once the server receipt exists; the screen then replaces
 * itself with the result screen (M14).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Modal, ScrollView, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { getDb, getFunctionsInstance, isFirebaseMockMode } from '../../firebase';
import { useClassroomSession } from '../../hooks/useClassroomSession';
import {
  attendanceExpiryMillis,
  joinClassroomAttendance,
  readAttendanceQr,
} from '../../services/liveAttendance';
import { useAuth } from '../../state/auth';
import { theme } from '../../ui/theme';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import {
  ActionButton,
  ActionFooter,
  FieldInput,
  PageTitle,
  SectionHeading,
  StatePanel,
  StatusPill,
  SummaryCard,
  kitType,
} from '../../ui/kit';
import { safeNavigate } from '../../utils/safeNavigate';
import {
  CHECK_IN_ISSUE_COPY,
  checkInIssueKind,
  formatClock,
  type CheckInIssueKind,
} from './attendanceCopy';
import { AttendanceReceiptCard } from './AttendanceResultScreen';

type Params = { groupId?: unknown; groupName?: unknown; sessionId?: unknown };
type Props = {
  navigation?: any;
  route?: { params?: Params };
};

function text(value: unknown, max = 256): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export default function ClassCheckInScreen({ navigation, route }: Props) {
  useThemeVersion();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const auth = useAuth();
  const groupId = text(route?.params?.groupId);
  const sessionId = text(route?.params?.sessionId);
  const courseName = text(route?.params?.groupName, 120);
  const ready =
    focused && !isFirebaseMockMode() && !auth.loading && !auth.tokenExpired && !auth.tokenError;
  const { session, loading, isTeacher, canAttend, receipt, error, refresh } = useClassroomSession(
    getDb(),
    { groupId, sessionId, userId: auth.user?.uid, schoolId: auth.profile?.schoolId },
    auth.user,
    ready,
  );

  const [code, setCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [issue, setIssue] = useState<CheckInIssueKind | null>(null);
  const [scanning, setScanning] = useState(false);
  const [cameraDenied, setCameraDenied] = useState(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const joinLock = useRef(false);
  const scanLock = useRef(false);
  const attempted = useRef(false);
  const identity = JSON.stringify([auth.user?.uid, groupId, sessionId]);
  const identityRef = useRef(identity);
  identityRef.current = identity;

  useEffect(() => {
    setCode('');
    setIssue(null);
    setScanning(false);
    setCameraDenied(false);
    attempted.current = false;
  }, [identity]);

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') setScanning(false);
    });
    return () => listener.remove();
  }, []);

  // Only a server receipt moves the student on; replace so back returns to the list.
  useEffect(() => {
    if (!receipt || !attempted.current) return;
    attempted.current = false;
    navigation?.replace?.('AttendanceResult', { groupId, sessionId, groupName: courseName });
  }, [receipt, navigation, groupId, sessionId, courseName]);

  const submit = useCallback(
    async (token: string) => {
      if (!groupId || !sessionId || !auth.user || !session?.active || !canAttend) return;
      if (joinLock.current) return;
      joinLock.current = true;
      const requestIdentity = identityRef.current;
      attempted.current = true;
      setJoining(true);
      setIssue(null);
      try {
        await joinClassroomAttendance(getFunctionsInstance(), { groupId, sessionId, qrToken: token });
        // The receipt listener drives navigation; until then the state reads 待確認.
        if (identityRef.current === requestIdentity) setIssue((current) => current ?? 'pending');
      } catch (failure) {
        if (identityRef.current !== requestIdentity) return;
        const kind = checkInIssueKind(failure);
        setIssue(kind);
        if (kind === 'expired' || kind === 'rejected') setCode('');
      } finally {
        joinLock.current = false;
        if (identityRef.current === requestIdentity) setJoining(false);
      }
    },
    [groupId, sessionId, auth.user, session?.active, canAttend],
  );

  const openScanner = useCallback(async () => {
    try {
      const permission = cameraPermission?.granted
        ? cameraPermission
        : await requestCameraPermission();
      if (!permission.granted) {
        setCameraDenied(true);
        return;
      }
      setCameraDenied(false);
      scanLock.current = false;
      setScanning(true);
    } catch {
      setCameraDenied(true);
    }
  }, [cameraPermission, requestCameraPermission]);

  const onScanned = useCallback(
    ({ data }: { data: string }) => {
      if (scanLock.current) return;
      scanLock.current = true;
      setScanning(false);
      try {
        const token = readAttendanceQr(data, groupId, sessionId);
        setCode(token);
        void submit(token);
      } catch (failure) {
        setIssue(checkInIssueKind(failure));
      }
    },
    [groupId, sessionId, submit],
  );

  const goBack = () => navigation?.goBack?.();
  const openHistory = () => void safeNavigate(navigation, 'MyAttendanceHistory');
  const openCourse = () =>
    groupId
      ? safeNavigate(navigation, 'CourseHub', { groupId, groupName: courseName || undefined })
      : goBack();

  const page = (children: React.ReactNode, footer?: React.ReactNode) => (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }} testID="class-check-in-screen">
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: theme.layout.screenHorizontalPadding,
          paddingTop: 20,
          paddingBottom: footer ? 24 : insets.bottom + 24,
          gap: 16,
        }}
      >
        <PageTitle title="課堂點名" />
        {children}
      </ScrollView>
      {footer}
    </View>
  );

  if (!auth.user && !auth.loading) {
    return page(
      <StatePanel
        kind="unavailable"
        title="請先登入校園帳號"
        primaryAction={{ label: '返回', onPress: goBack }}
      />,
    );
  }
  if (!groupId || !sessionId) {
    return page(
      <StatePanel
        kind="empty"
        title="找不到原點名場次"
        primaryAction={{ label: '查看出席紀錄', onPress: openHistory }}
        secondaryAction={{ label: '返回', onPress: goBack }}
      />,
    );
  }
  if (loading || auth.loading) {
    return page(<StatePanel kind="loading" title="正在確認課程與點名場次…" />);
  }
  if (error && !session) {
    return page(
      <StatePanel
        kind="error"
        title="目前無法讀取課堂簽到"
        rows={[{ label: '狀態', value: '課程存取或簽到來源無法核對' }]}
        primaryAction={{ label: '重新讀取', onPress: refresh }}
        secondaryAction={{ label: '返回課程列表', onPress: goBack }}
      />,
    );
  }
  if (!session) {
    return page(
      <StatePanel
        kind="empty"
        title="目前沒有進行中的課堂"
        primaryAction={{ label: '更新簽到', onPress: refresh }}
        secondaryAction={{ label: '返回課程', onPress: openCourse }}
      />,
    );
  }
  if (receipt) {
    // Opened again after checking in (LA554 你已簽到): show the stored receipt.
    return page(
      <AttendanceReceiptCard
        receipt={receipt}
        courseName={courseName}
        onOpenCourse={openCourse}
        onOpenHistory={openHistory}
        onOpenLeave={() => void safeNavigate(navigation, 'RequestProgress')}
      />,
    );
  }
  if (!session.active) {
    return page(
      <StatePanel
        kind="unavailable"
        title="課堂已停止簽到"
        rows={[{ label: '簽到狀態', value: '尚未簽到' }]}
        primaryAction={{
          label: '提出出席申訴',
          onPress: () =>
            void safeNavigate(navigation, 'CourseAppeals', {
              courseName: courseName || undefined,
              category: 'attendance',
              sessionId,
            }),
        }}
        secondaryAction={{ label: '返回課程', onPress: openCourse }}
      />,
    );
  }
  if (isTeacher || !canAttend) {
    return page(
      <StatePanel
        kind="unavailable"
        title="這個入口尚未開放簽到"
        primaryAction={{ label: '返回課程', onPress: openCourse }}
      />,
    );
  }

  const startedAt = attendanceExpiryMillis((session as { startedAt?: unknown }).startedAt);
  const deadline = attendanceExpiryMillis((session as { qrExpiresAt?: unknown }).qrExpiresAt);
  const location = text((session as { location?: unknown }).location, 80);
  const issueCopy = issue ? CHECK_IN_ISSUE_COPY[issue] : null;
  const rows = [
    ...(startedAt ? [{ label: '開始時間', value: formatClock(startedAt) ?? '' }] : []),
    ...(deadline ? [{ label: '簽到截止', value: formatClock(deadline) ?? '' }] : []),
    ...(location ? [{ label: '地點', value: location }] : []),
  ];

  return page(
    <>
      <SummaryCard
        title={courseName || '課堂'}
        titleAccessory={<StatusPill label="點名進行中" tone="brand" />}
        rows={rows}
        testID="class-check-in-session"
      />
      {issueCopy ? (
        <StatePanel
          kind={issue === 'pending' ? 'pending' : 'error'}
          title={issueCopy.title}
          message={issueCopy.message}
          primaryAction={
            issue === 'pending'
              ? { label: '再確認簽到', onPress: () => void submit(code) }
              : issue === 'expired'
                ? { label: '重新掃碼', onPress: () => void openScanner() }
                : { label: '重新填寫', onPress: () => setIssue(null) }
          }
          secondaryAction={
            issue === 'expired'
              ? { label: '返回出席紀錄', onPress: openHistory }
              : { label: issue === 'pending' ? '更新紀錄' : '更新簽到狀態', onPress: refresh }
          }
          testID="class-check-in-issue"
        />
      ) : null}
      <SectionHeading title="輸入點名碼" />
      <FieldInput
        label="教師提供的簽到碼"
        value={code}
        onChangeText={(value) => {
          setCode(value.trim());
          if (issue !== 'pending') setIssue(null);
        }}
        placeholder="請輸入教師提供的簽到碼"
        autoCapitalize="none"
        autoCorrect={false}
        disabled={joining}
        testID="class-check-in-code"
      />
      <ActionButton
        label="掃描 QR Code"
        icon="qr-code-outline"
        variant="ghost"
        onPress={() => void openScanner()}
        disabled={joining}
      />
      {cameraDenied ? (
        <StatePanel
          kind="unavailable"
          title="相機尚未開放"
          primaryAction={{ label: '開啟設定', onPress: () => void Linking.openSettings() }}
          secondaryAction={{ label: '改用輸入', onPress: () => setCameraDenied(false) }}
        />
      ) : null}
      <ActionButton label="重新讀取場次" variant="secondary" onPress={refresh} />
      <Modal visible={scanning} animationType="slide" onRequestClose={() => setScanning(false)}>
        <View style={{ flex: 1, backgroundColor: theme.colors.bg, paddingTop: insets.top + 16 }}>
          <View style={{ paddingHorizontal: theme.layout.screenHorizontalPadding, gap: 12 }}>
            <PageTitle title="掃描點名碼" />
            <Text style={{ ...kitType.label, color: theme.colors.text }}>
              將教師提供的 QR Code 放入框內
            </Text>
          </View>
          <View
            style={{
              flex: 1,
              margin: theme.layout.screenHorizontalPadding,
              borderRadius: 20,
              overflow: 'hidden',
            }}
          >
            {scanning ? (
              <CameraView
                style={{ flex: 1 }}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={onScanned}
              />
            ) : null}
          </View>
          <View
            style={{
              paddingHorizontal: theme.layout.screenHorizontalPadding,
              paddingBottom: insets.bottom + 16,
            }}
          >
            <ActionButton label="改用輸入" variant="ghost" onPress={() => setScanning(false)} />
          </View>
        </View>
      </Modal>
    </>,
    <ActionFooter>
      <ActionButton
        label="確認簽到"
        onPress={() => void submit(code)}
        disabled={!code || joining}
        loading={joining}
        accessibilityHint="送出後等待伺服器簽到收據"
        testID="class-check-in-submit"
      />
    </ActionFooter>,
  );
}
