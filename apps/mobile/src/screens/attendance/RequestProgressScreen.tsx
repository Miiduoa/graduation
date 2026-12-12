/**
 * 申請進度 (Figma M51; leave detail LA281, withdraw LA282 → LA283).
 *
 * Course leave, dorm overnight leave and course appeals load independently; a
 * failed source shows its own error card while the others still render.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { StatusPillTone } from '@campus/shared/src/statusPill';
import { DORM_LEAVE_LABELS, type DormLeave } from '@campus/shared/src/dormWorkflow';
import {
  APPEAL_STATUS_COPY,
  appealHasTeacher,
  appealTimeValue,
  type AppealStatus,
  type AppealTeacherMap,
  type CourseAppeal,
} from '@campus/shared/src/timetable/appeals';
import {
  LEAVE_PROGRESS_LABEL,
  LEAVE_REVIEWS,
  formatLeaveDate,
  formatLeaveRange,
  isOpenLeave,
  leaveKindLabel,
  leavePeriodLabel,
  type LeaveRequest,
  type LeaveStatus,
} from '@campus/shared/src/leave/leaveModel';
import { useAuth } from '../../state/auth';
import { useSchool } from '../../state/school';
import { withdrawLeaveRequest, leaveFailureKind } from '../../services/leaveRequests';
import { loadAppealTeacherStatus, withdrawCourseAppeal } from '../../services/personalTimetable';
import {
  loadAppealSource,
  loadDormLeaveSource,
  loadLeaveSource,
  type SourceState,
} from '../../services/myRequests';
import { theme } from '../../ui/theme';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../../ui/navigationTheme';
import {
  ActionButton,
  ButtonPair,
  EntryGroup,
  EntryRow,
  PageTitle,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  SummaryCard,
} from '../../ui/kit';
import { safeNavigate } from '../../utils/safeNavigate';

type Props = { navigation?: any; route?: { params?: { tab?: unknown } } };
type Tab = 'open' | 'closed';
const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'open', label: '進行中' },
  { id: 'closed', label: '已結束' },
];

const LEAVE_TONE: Record<LeaveStatus, StatusPillTone> = {
  pending: 'warning',
  partial: 'brand',
  completed: 'success',
  withdrawn: 'neutral',
};
const DORM_PILL: Record<DormLeave['status'], { label: string; tone: StatusPillTone }> = {
  pending: { label: '等待輔導員處理', tone: 'warning' },
  approved: { label: '已核可', tone: 'success' },
  rejected: { label: '未核可', tone: 'danger' },
  withdrawn: { label: '已撤回', tone: 'neutral' },
};
const APPEAL_TONE: Record<AppealStatus, StatusPillTone> = {
  pending: 'warning',
  reviewing: 'brand',
  approved: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
};

function monthDay(millis: number): string {
  if (!millis) return '';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(new Date(millis));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('month')}/${get('day')}`;
}

function errorCode(error: unknown): string {
  return String((error as { code?: unknown })?.code ?? '').toLowerCase();
}

type Detail =
  | { kind: 'appeal-withdraw'; id: string }
  | { kind: 'appeal-withdrawn'; id: string }
  | { kind: 'leave'; id: string }
  | { kind: 'withdraw'; id: string }
  | { kind: 'withdrawn'; id: string }
  | { kind: 'withdraw-unconfirmed'; id: string };

export default function RequestProgressScreen({ navigation, route }: Props) {
  useThemeVersion();
  const bottomPadding = useTabBarContentBottomPadding();
  const auth = useAuth();
  const { school } = useSchool();
  const uid = auth.user?.uid ?? '';
  const schoolId = school.id ?? auth.profile?.schoolId ?? '';
  const [tab, setTab] = useState<Tab>(route?.params?.tab === 'closed' ? 'closed' : 'open');
  const [leave, setLeave] = useState<SourceState<LeaveRequest>>({ status: 'loading' });
  const [dorm, setDorm] = useState<SourceState<DormLeave>>({ status: 'loading' });
  const [appeals, setAppeals] = useState<SourceState<CourseAppeal>>({ status: 'loading' });
  // Whether each appeal's course has a mapped teacher; null until read. Unread or unmapped
  // pending appeals are handled by the school only, so the card names who handles them.
  const [appealTeachers, setAppealTeachers] = useState<AppealTeacherMap | null>(null);
  const [revision, setRevision] = useState({ leave: 0, dorm: 0, appeals: 0 });
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = !!uid && !!schoolId && !auth.loading && !auth.tokenExpired && !auth.tokenError;

  useEffect(() => {
    let active = true;
    if (!ready) return;
    setLeave({ status: 'loading' });
    loadLeaveSource(uid, schoolId).then(
      (rows) => {
        if (active) setLeave({ status: 'ready', rows });
      },
      () => {
        if (active) setLeave({ status: 'error' });
      },
    );
    return () => {
      active = false;
    };
  }, [ready, uid, schoolId, revision.leave]);

  useEffect(() => {
    let active = true;
    if (!ready) return;
    setDorm({ status: 'loading' });
    loadDormLeaveSource(uid, schoolId).then(
      (rows) => {
        if (active) setDorm(rows ? { status: 'ready', rows } : { status: 'off' });
      },
      (error) => {
        if (!active) return;
        setDorm(
          errorCode(error).includes('permission-denied') ? { status: 'off' } : { status: 'error' },
        );
      },
    );
    return () => {
      active = false;
    };
  }, [ready, uid, schoolId, revision.dorm]);

  useEffect(() => {
    let active = true;
    if (!ready) return;
    setAppeals({ status: 'loading' });
    setAppealTeachers(null);
    loadAppealSource(uid, schoolId).then(
      (rows) => {
        if (!active) return;
        setAppeals({ status: 'ready', rows });
        const offeringIds = [...new Set(rows.map((row) => row.offeringId || '').filter(Boolean))];
        Promise.resolve()
          .then(() => loadAppealTeacherStatus(schoolId, offeringIds))
          .catch(() => ({}))
          .then((assigned) => {
            if (active) setAppealTeachers(assigned ?? {});
          });
      },
      () => {
        if (active) setAppeals({ status: 'error' });
      },
    );
    return () => {
      active = false;
    };
  }, [ready, uid, schoolId, revision.appeals]);

  const reload = useCallback(
    (source: 'leave' | 'dorm' | 'appeals') =>
      setRevision((current) => ({ ...current, [source]: current[source] + 1 })),
    [],
  );

  const withdraw = useCallback(
    async (id: string) => {
      if (busy) return;
      setBusy(true);
      try {
        await withdrawLeaveRequest(uid, id);
        setDetail({ kind: 'withdrawn', id });
        reload('leave');
      } catch (error) {
        setDetail(
          leaveFailureKind(error) === 'unknown'
            ? { kind: 'withdraw-unconfirmed', id }
            : { kind: 'leave', id },
        );
      } finally {
        setBusy(false);
      }
    },
    [busy, uid, reload],
  );

  const withdrawAppeal = useCallback(
    async (id: string) => {
      if (busy) return;
      setBusy(true);
      try {
        await withdrawCourseAppeal(id);
        setDetail({ kind: 'appeal-withdrawn', id });
        reload('appeals');
      } catch {
        setDetail({ kind: 'withdraw-unconfirmed', id });
      } finally {
        setBusy(false);
      }
    },
    [busy, reload],
  );

  const container = (children: React.ReactNode) => (
    <ScrollView
      testID="request-progress-screen"
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 20,
        paddingBottom: bottomPadding,
        gap: 16,
      }}
    >
      <PageTitle title="申請進度" />
      {children}
    </ScrollView>
  );

  if (!uid && !auth.loading) {
    return container(<StatePanel kind="unavailable" title="請先登入校園帳號" />);
  }
  if (uid && !schoolId && !auth.loading) {
    return container(<StatePanel kind="unavailable" title="尚未選擇學校" />);
  }

  const leaveRows = leave.status === 'ready' ? leave.rows : [];
  const selected = detail ? leaveRows.find((row) => row.id === detail.id) : undefined;

  if (detail?.kind === 'withdrawn') {
    return container(
      <StatePanel
        kind="done"
        title="請假紀錄已撤回"
        rows={[{ label: '站內單號', value: detail.id }]}
        primaryAction={{ label: '返回請假紀錄', onPress: () => setDetail(null) }}
      />,
    );
  }
  const appealRows = appeals.status === 'ready' ? appeals.rows : [];
  const selectedAppeal = detail ? appealRows.find((row) => row.id === detail.id) : undefined;
  if (detail?.kind === 'appeal-withdrawn') {
    return container(
      <StatePanel
        kind="done"
        title="申訴處理結果"
        rows={[{ label: '狀態', value: '已撤回' }]}
        primaryAction={{ label: '返回申訴紀錄', onPress: () => setDetail(null) }}
        secondaryAction={{
          label: '新增申訴',
          onPress: () => void safeNavigate(navigation, 'CourseAppeals'),
        }}
      />,
    );
  }
  if (detail?.kind === 'appeal-withdraw' && selectedAppeal) {
    return container(
      <>
        <SummaryCard
          title="撤回課務申訴"
          rows={[
            { label: '課程', value: selectedAppeal.courseName },
            { label: '主旨', value: selectedAppeal.title },
          ]}
        />
        <ButtonPair>
          <ActionButton
            label="保留申訴"
            variant="secondary"
            onPress={() => setDetail(null)}
            disabled={busy}
          />
          <ActionButton
            label="確認撤回"
            variant="danger"
            onPress={() => void withdrawAppeal(selectedAppeal.id)}
            loading={busy}
            disabled={busy}
            testID="appeal-withdraw-confirm"
          />
        </ButtonPair>
      </>,
    );
  }
  if (detail?.kind === 'withdraw-unconfirmed') {
    return container(
      <StatePanel
        kind="pending"
        title="撤回結果尚未確認"
        rows={[{ label: '站內單號', value: detail.id }]}
        primaryAction={{
          label: '更新紀錄',
          onPress: () => {
            reload('leave');
            reload('appeals');
            setDetail(null);
          },
        }}
      />,
    );
  }
  if (detail && selected) {
    const canWithdraw =
      selected.status === 'pending' &&
      selected.courses.every((course) => course.reviewStatus === 'pending');
    if (detail.kind === 'withdraw') {
      return container(
        <>
          <SummaryCard
            title="撤回請假紀錄"
            rows={[
              { label: '站內單號', value: selected.id },
              { label: '日期', value: formatLeaveRange(selected.startDate, selected.endDate) },
            ]}
          />
          <ButtonPair>
            <ActionButton
              label="保留紀錄"
              variant="secondary"
              onPress={() => setDetail({ kind: 'leave', id: selected.id })}
              disabled={busy}
            />
            <ActionButton
              label="確認撤回"
              variant="danger"
              onPress={() => void withdraw(selected.id)}
              loading={busy}
              disabled={busy}
              testID="leave-withdraw-confirm"
            />
          </ButtonPair>
        </>,
      );
    }
    return container(
      <>
        <SummaryCard
          title={`${leaveKindLabel(selected.kind)} ${formatLeaveRange(selected.startDate, selected.endDate)}`}
          titleAccessory={
            <StatusPill
              label={LEAVE_PROGRESS_LABEL[selected.status] ?? '待確認'}
              tone={LEAVE_TONE[selected.status] ?? 'warning'}
            />
          }
          rows={[
            { label: '時間', value: leavePeriodLabel(selected.period) },
            { label: '申請編號', value: selected.id },
            ...selected.courses.map((course) => ({
              label: course.courseName,
              value: LEAVE_REVIEWS[course.reviewStatus] ?? '待核閱',
            })),
            ...selected.courses
              .filter((course) => course.reviewerNote)
              .map((course) => ({ label: '師長回覆', value: course.reviewerNote })),
          ]}
          testID="leave-detail"
        />
        {canWithdraw ? (
          <ActionButton
            label="撤回請假紀錄"
            variant="danger"
            onPress={() => setDetail({ kind: 'withdraw', id: selected.id })}
          />
        ) : null}
        <ActionButton label="返回申請進度" variant="secondary" onPress={() => setDetail(null)} />
      </>,
    );
  }

  const open = tab === 'open';
  const leaveVisible = leaveRows.filter((row) => isOpenLeave(row.status) === open);
  const dormVisible = (dorm.status === 'ready' ? dorm.rows : []).filter(
    (row) => (row.status === 'pending') === open,
  );
  const appealVisible = (appeals.status === 'ready' ? appeals.rows : [])
    .filter((row) => (row.status === 'pending' || row.status === 'reviewing') === open)
    .sort((a, b) => appealTimeValue(b.createdAt) - appealTimeValue(a.createdAt));
  const anyLoading =
    leave.status === 'loading' || dorm.status === 'loading' || appeals.status === 'loading';
  const empty =
    !anyLoading && leaveVisible.length + dormVisible.length + appealVisible.length === 0;

  return container(
    <>
      <SegmentedTabs<Tab>
        tabs={[...TABS]}
        selected={tab}
        onSelect={setTab}
        accessibilityLabel="申請狀態"
        testID="request-progress-tabs"
      />
      {anyLoading ? <StatePanel kind="loading" title="正在讀取申請紀錄…" /> : null}
      {leave.status === 'error' ? (
        <StatePanel
          kind="error"
          title="無法讀取請假紀錄"
          primaryAction={{ label: '重新讀取', onPress: () => reload('leave') }}
          testID="request-leave-error"
        />
      ) : null}
      {dorm.status === 'error' ? (
        <StatePanel
          kind="error"
          title="無法讀取外宿申請"
          primaryAction={{ label: '重新讀取', onPress: () => reload('dorm') }}
          testID="request-dorm-error"
        />
      ) : null}
      {appeals.status === 'error' ? (
        <StatePanel
          kind="error"
          title="無法讀取課務申訴"
          primaryAction={{ label: '重新讀取', onPress: () => reload('appeals') }}
          testID="request-appeal-error"
        />
      ) : null}
      {leaveVisible.map((row) => (
        <SummaryCard
          key={`leave-${row.id}`}
          title={`${formatLeaveDate(row.startDate)} 課程請假`}
          titleAccessory={
            <StatusPill
              label={LEAVE_PROGRESS_LABEL[row.status] ?? '待確認'}
              tone={LEAVE_TONE[row.status] ?? 'warning'}
            />
          }
          rows={[
            {
              label: '課程',
              value: row.courses.map((course) => course.courseName).join('、') || '待確認',
            },
            { label: '時間', value: leavePeriodLabel(row.period) },
            { label: '申請編號', value: row.id },
          ]}
          testID={`request-leave-${row.id}`}
        >
          <ActionButton
            label="查看請假紀錄"
            variant="secondary"
            onPress={() => setDetail({ kind: 'leave', id: row.id })}
          />
        </SummaryCard>
      ))}
      {dormVisible.map((row) => (
        <SummaryCard
          key={`dorm-${row.id}`}
          title={`${formatLeaveDate(row.date)} 外宿申請`}
          titleAccessory={<StatusPill {...(DORM_PILL[row.status] ?? { label: DORM_LEAVE_LABELS.pending, tone: 'warning' as const })} />}
          rows={[
            { label: '住宿', value: [row.building, row.room].filter(Boolean).join(' ') || '待確認' },
            { label: '事由', value: row.reason },
          ]}
          testID={`request-dorm-${row.id}`}
        >
          <ActionButton
            label="返回宿舍"
            variant="secondary"
            onPress={() => void safeNavigate(navigation, 'Dormitory')}
          />
        </SummaryCard>
      ))}
      {appealVisible.map((row) => (
        <SummaryCard
          key={`appeal-${row.id}`}
          title={`${monthDay(appealTimeValue(row.createdAt))} 課務申訴`.trim()}
          titleAccessory={
            <StatusPill
              label={APPEAL_STATUS_COPY[row.status]?.label ?? '待確認'}
              tone={APPEAL_TONE[row.status] ?? 'warning'}
            />
          }
          rows={[
            { label: '課程', value: row.courseName || '待確認' },
            { label: '主旨', value: row.title },
            ...(row.status === 'pending' && appealTeachers
              ? [{ label: '處理對象', value: appealHasTeacher(row, appealTeachers) ? '此課程老師' : '學校' }]
              : []),
            ...(row.teacherNote ? [{ label: '老師回覆', value: row.teacherNote }] : []),
          ]}
          testID={`request-appeal-${row.id}`}
        >
          {row.status === 'pending' ? (
            <ActionButton
              label="撤回申訴"
              variant="danger"
              onPress={() => setDetail({ kind: 'appeal-withdraw', id: row.id })}
              testID={`appeal-withdraw-${row.id}`}
            />
          ) : null}
          <ActionButton
            label="返回課程"
            variant="secondary"
            onPress={() => void safeNavigate(navigation, 'CoursesHome')}
          />
        </SummaryCard>
      ))}
      {empty ? (
        <StatePanel
          kind="empty"
          title={open ? '目前沒有進行中的申請' : '目前沒有已結束的申請'}
          primaryAction={
            open
              ? { label: '新增請假', onPress: () => void safeNavigate(navigation, 'LeaveRequest') }
              : undefined
          }
        />
      ) : null}
      <View>
        <EntryGroup>
          <EntryRow
            name="查看通知"
            icon="notifications-outline"
            onPress={() => void safeNavigate(navigation, 'Notifications')}
          />
        </EntryGroup>
      </View>
    </>,
  );
}
