/**
 * 點名結果 (Figma M14, states R790 / R792 / LA181 / LA182).
 *
 * Reads the server receipt again instead of trusting navigation params, so the
 * card can never claim success without one. No receipt → 課堂簽到待確認.
 */
import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useIsFocused } from '@react-navigation/native';
import type { AttendanceReceipt } from '@campus/shared/src/attendanceReliability';
import { getDb, isFirebaseMockMode } from '../../firebase';
import { useClassroomSession } from '../../hooks/useClassroomSession';
import { useAuth } from '../../state/auth';
import { theme } from '../../ui/theme';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../../ui/navigationTheme';
import {
  ActionButton,
  EntryGroup,
  EntryRow,
  PageTitle,
  StatePanel,
  SummaryRow,
  kitSize,
  kitType,
} from '../../ui/kit';
import { safeNavigate } from '../../utils/safeNavigate';
import {
  RECEIPT_STATUS_LABEL,
  formatClock,
  formatMonthDay,
  isoMillis,
  receiptHeading,
} from './attendanceCopy';

type Props = {
  navigation?: any;
  route?: { params?: { groupId?: unknown; groupName?: unknown; sessionId?: unknown } };
};

function text(value: unknown, max = 256): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function AttendanceReceiptCard({
  receipt,
  courseName,
  onOpenCourse,
  onOpenHistory,
  onOpenLeave,
}: {
  receipt: AttendanceReceipt;
  courseName: string;
  onOpenCourse: () => void;
  onOpenHistory: () => void;
  onOpenLeave: () => void;
}) {
  useThemeVersion();
  const time = isoMillis(receipt.correctedAt ?? receipt.checkedInAt);
  const attended = receipt.status === 'present' || receipt.status === 'late';
  return (
    <View style={{ gap: 16 }} testID="attendance-receipt">
      <View
        style={{
          backgroundColor: theme.colors.surface,
          borderRadius: kitSize.cardRadius,
          padding: 24,
          gap: 12,
        }}
      >
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: attended ? theme.colors.accentSoft : theme.colors.surface2,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons
            name={attended ? 'checkmark' : 'document-text-outline'}
            size={24}
            color={attended ? theme.colors.accent : theme.colors.textSecondary}
            accessibilityElementsHidden
            importantForAccessibility="no"
          />
        </View>
        <Text accessibilityRole="header" style={{ ...kitType.heading, color: theme.colors.text }}>
          {receiptHeading(receipt)}
        </Text>
        {courseName ? (
          <Text style={{ ...kitType.subheading, color: theme.colors.text }}>{courseName}</Text>
        ) : null}
        <View style={{ gap: 8 }}>
          {formatMonthDay(time) ? <SummaryRow label="場次" value={formatMonthDay(time)!} /> : null}
          <SummaryRow label="簽到時間" value={formatClock(time) ?? '待確認'} />
          <SummaryRow label="出席狀態" value={RECEIPT_STATUS_LABEL[receipt.status]} />
        </View>
      </View>
      {receipt.status === 'excused' ? (
        <ActionButton label="查看請假進度" variant="secondary" onPress={onOpenLeave} />
      ) : null}
      <ActionButton label="回到課程" variant="secondary" onPress={onOpenCourse} />
      <EntryGroup>
        <EntryRow name="出席紀錄" icon="checkmark-done-outline" onPress={onOpenHistory} />
      </EntryGroup>
    </View>
  );
}

export default function AttendanceResultScreen({ navigation, route }: Props) {
  useThemeVersion();
  const bottomPadding = useTabBarContentBottomPadding();
  const focused = useIsFocused();
  const auth = useAuth();
  const groupId = text(route?.params?.groupId);
  const sessionId = text(route?.params?.sessionId);
  const courseName = text(route?.params?.groupName, 120);
  const ready =
    focused && !isFirebaseMockMode() && !auth.loading && !auth.tokenExpired && !auth.tokenError;
  const { loading, receipt, error, refresh } = useClassroomSession(
    getDb(),
    { groupId, sessionId, userId: auth.user?.uid, schoolId: auth.profile?.schoolId },
    auth.user,
    ready,
  );
  const openCourse = () =>
    groupId
      ? safeNavigate(navigation, 'CourseHub', { groupId, groupName: courseName || undefined })
      : navigation?.goBack?.();
  const openHistory = () => void safeNavigate(navigation, 'MyAttendanceHistory');

  let body: React.ReactNode;
  if (!groupId || !sessionId) {
    body = (
      <StatePanel
        kind="empty"
        title="找不到原點名場次"
        primaryAction={{ label: '查看出席紀錄', onPress: openHistory }}
      />
    );
  } else if (loading || auth.loading) {
    body = <StatePanel kind="loading" title="正在核對簽到紀錄" />;
  } else if (receipt) {
    body = (
      <AttendanceReceiptCard
        receipt={receipt}
        courseName={courseName}
        onOpenCourse={openCourse}
        onOpenHistory={openHistory}
        onOpenLeave={() => void safeNavigate(navigation, 'RequestProgress')}
      />
    );
  } else {
    body = (
      <StatePanel
        kind={error ? 'error' : 'pending'}
        title="課堂簽到待確認"
        rows={[
          ...(courseName ? [{ label: '場次', value: courseName }] : []),
          { label: '狀態', value: '尚未收到簽到收據' },
        ]}
        primaryAction={{ label: '更新紀錄', onPress: refresh }}
        secondaryAction={{
          label: '再確認簽到',
          onPress: () =>
            navigation?.replace?.('ClassCheckIn', { groupId, sessionId, groupName: courseName }),
        }}
      />
    );
  }

  return (
    <ScrollView
      testID="attendance-result-screen"
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 20,
        paddingBottom: bottomPadding,
        gap: 16,
      }}
    >
      <PageTitle title="點名結果" />
      {body}
    </ScrollView>
  );
}
