/**
 * 請假 (Figma M50; confirm LA280, invalid range LA288, not-enabled R812).
 *
 * Writes go through the same server handler as web `/leave`. Courses come from the
 * student's own timetable for the chosen dates; nothing is shown as sent before the
 * server returns its request id.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, ScrollView, View } from 'react-native';
import type { PersonalCourse } from '@campus/shared';
import {
  LEAVE_DATE_ERROR,
  LEAVE_KINDS,
  LEAVE_PERIODS,
  formatLeaveRange,
  leaveKindLabel,
  leavePeriodLabel,
  shiftLeaveDay,
  suggestedLeaveCourses,
  taipeiToday,
  validLeaveDates,
  type LeaveKind,
  type LeavePeriod,
} from '@campus/shared/src/leave/leaveModel';
import { schoolLeaveGuide } from '@campus/shared/src/leave/schoolLeaveLinks';
import { toPublicSchoolId } from '../../data/schoolIds';
import { useAuth } from '../../state/auth';
import { useSchool } from '../../state/school';
import { loadPersonalTimetable } from '../../services/personalTimetable';
import {
  leaveFailureKind,
  newLeaveRequestId,
  submitLeaveRequest,
} from '../../services/leaveRequests';
import { theme } from '../../ui/theme';
import { useThemeVersion } from '../../ui/useThemeStyleSheet';
import { useTabBarContentBottomPadding } from '../../ui/navigationTheme';
import {
  ActionButton,
  ButtonPair,
  EntryGroup,
  EntryRow,
  FieldPicker,
  FieldTextarea,
  PageTitle,
  SegmentedTabs,
  StatePanel,
  SummaryCard,
  SummaryRow,
} from '../../ui/kit';
import { safeNavigate } from '../../utils/safeNavigate';
import { OptionSheet } from './OptionSheet';

type Props = {
  navigation?: any;
  route?: { params?: { courseName?: unknown } };
};

type Step =
  | { kind: 'form' }
  | { kind: 'confirm' }
  | { kind: 'done'; id: string }
  | { kind: 'unconfirmed' }
  | { kind: 'unavailable' };

const WEEKDAY = '日一二三四五六';

function dateLabel(date: string): string {
  const [y, m, d] = date.split('-');
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
  return `${y}/${m}/${d}（${WEEKDAY.charAt(weekday)}）`;
}

export default function LeaveRequestScreen({ navigation, route }: Props) {
  useThemeVersion();
  const bottomPadding = useTabBarContentBottomPadding();
  const auth = useAuth();
  const { school } = useSchool();
  const uid = auth.user?.uid ?? '';
  const schoolId = school.id ?? auth.profile?.schoolId ?? '';
  const publicSchoolId = schoolId ? (toPublicSchoolId(schoolId) ?? schoolId) : '';
  const guide = schoolLeaveGuide(publicSchoolId);
  const presetCourse =
    typeof route?.params?.courseName === 'string' ? route.params.courseName.trim() : '';
  const today = useMemo(() => taipeiToday(), []);

  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [period, setPeriod] = useState<LeavePeriod>('all');
  const [kind, setKind] = useState<LeaveKind | null>(null);
  const [detail, setDetail] = useState('');
  const [selection, setSelection] = useState<string[] | null>(null);
  const [sheet, setSheet] = useState<'start' | 'end' | 'kind' | null>(null);
  const [timetable, setTimetable] = useState<{
    status: 'loading' | 'ready' | 'error';
    courses: PersonalCourse[];
  }>({ status: 'loading', courses: [] });
  const [revision, setRevision] = useState(0);
  const [step, setStep] = useState<Step>({ kind: 'form' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(newLeaveRequestId());

  useEffect(() => {
    let active = true;
    if (!uid || !schoolId) return;
    setTimetable((current) => ({ ...current, status: 'loading' }));
    loadPersonalTimetable(uid, schoolId).then(
      (stored) => {
        if (active) setTimetable({ status: 'ready', courses: stored.courses ?? [] });
      },
      () => {
        if (active) setTimetable({ status: 'error', courses: [] });
      },
    );
    return () => {
      active = false;
    };
  }, [uid, schoolId, revision]);

  const datesOk = validLeaveDates(startDate, endDate);
  const suggested = useMemo(() => {
    const matching = suggestedLeaveCourses(timetable.courses, startDate, endDate, period, publicSchoolId);
    if (!presetCourse) return matching;
    const preset = timetable.courses.filter((course) => course.name === presetCourse);
    return [...preset, ...matching.filter((course) => !preset.includes(course))];
  }, [timetable.courses, startDate, endDate, period, publicSchoolId, presetCourse]);
  const selectedIds =
    selection ??
    (presetCourse
      ? suggested.filter((course) => course.name === presetCourse).map((course) => course.id)
      : suggested.map((course) => course.id));
  const selectedCourses = timetable.courses.filter((course) => selectedIds.includes(course.id));

  const dateOptions = useMemo(
    () =>
      Array.from({ length: 45 }, (_, index) => shiftLeaveDay(today, index - 14)).map((date) => ({
        id: date,
        label: dateLabel(date),
      })),
    [today],
  );

  const resetSelection = () => setSelection(null);
  const toggle = (id: string) =>
    setSelection(
      selectedIds.includes(id) ? selectedIds.filter((item) => item !== id) : [...selectedIds, id],
    );

  const formError = !datesOk
    ? LEAVE_DATE_ERROR
    : selectedIds.length > 20
      ? '一次最多選擇 20 門課，請分開申請'
      : '';
  const canContinue = datesOk && !!kind && selectedIds.length > 0 && selectedIds.length <= 20;

  const submit = useCallback(async () => {
    if (busy || !kind || !canContinue) return;
    setBusy(true);
    setError('');
    try {
      const result = await submitLeaveRequest(
        uid,
        {
          schoolId: publicSchoolId,
          requestId: requestId.current,
          startDate,
          endDate,
          kind,
          period,
          detail: detail.trim(),
          courseIds: selectedIds,
        },
        timetable.courses,
      );
      requestId.current = newLeaveRequestId();
      setStep({ kind: 'done', id: result.id });
    } catch (failure) {
      const reason = leaveFailureKind(failure);
      if (reason === 'unavailable') setStep({ kind: 'unavailable' });
      else if (reason === 'unknown') setStep({ kind: 'unconfirmed' });
      else
        setError(
          reason === 'unauthenticated'
            ? '登入已失效，請重新登入'
            : reason === 'forbidden'
              ? '目前沒有這所學校或這門課的操作權限'
              : '課表或狀態已變更，請重新整理後再試',
        );
    } finally {
      setBusy(false);
    }
  }, [busy, kind, canContinue, uid, publicSchoolId, startDate, endDate, period, detail, selectedIds, timetable.courses]);

  const openProgress = () => void safeNavigate(navigation, 'RequestProgress');
  const container = (children: React.ReactNode) => (
    <ScrollView
      testID="leave-request-screen"
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        paddingHorizontal: theme.layout.screenHorizontalPadding,
        paddingTop: 20,
        paddingBottom: bottomPadding,
        gap: 16,
      }}
    >
      <PageTitle title="請假" />
      {children}
    </ScrollView>
  );

  if (!uid && !auth.loading) {
    return container(<StatePanel kind="unavailable" title="請先登入校園帳號" />);
  }
  if (uid && !schoolId && !auth.loading) {
    return container(<StatePanel kind="unavailable" title="尚未選擇學校" />);
  }
  if (step.kind === 'unavailable') {
    return container(
      <StatePanel
        kind="unavailable"
        title="此請假方式尚未開放"
        primaryAction={{
          label: '返回出席紀錄',
          onPress: () => void safeNavigate(navigation, 'MyAttendanceHistory'),
        }}
        secondaryAction={
          guide
            ? { label: '開啟校方請假', onPress: () => void Linking.openURL(guide.url) }
            : undefined
        }
      />,
    );
  }
  if (step.kind === 'done') {
    return container(
      <StatePanel
        kind="done"
        title="已建立請假紀錄"
        rows={[
          { label: '站內單號', value: step.id },
          { label: '日期', value: `${formatLeaveRange(startDate, endDate)}・${leavePeriodLabel(period)}` },
        ]}
        primaryAction={{ label: '查看請假進度', onPress: openProgress }}
        secondaryAction={{ label: '返回', onPress: () => navigation?.goBack?.() }}
      />,
    );
  }
  if (step.kind === 'unconfirmed') {
    return container(
      <StatePanel
        kind="pending"
        title="請假紀錄尚未確認"
        message="尚未確認這次操作是否完成"
        primaryAction={{ label: '查看請假紀錄', onPress: openProgress }}
        secondaryAction={{ label: '返回修改', onPress: () => setStep({ kind: 'confirm' }) }}
      />,
    );
  }
  if (step.kind === 'confirm' && kind) {
    return container(
      <>
        <SummaryCard
          title="確認建立請假紀錄"
          rows={[
            { label: '日期', value: `${formatLeaveRange(startDate, endDate)}・${leavePeriodLabel(period)}` },
            { label: '假別', value: leaveKindLabel(kind) },
            { label: '課程', value: selectedCourses.map((course) => course.name).join('、') },
            { label: '提交範圍', value: 'nuni 站內請假紀錄' },
          ]}
          testID="leave-confirm"
        />
        {error ? <StatePanel kind="error" title="無法建立請假紀錄" message={error} /> : null}
        <ButtonPair>
          <ActionButton
            label="返回修改"
            variant="secondary"
            onPress={() => setStep({ kind: 'form' })}
            disabled={busy}
          />
          <ActionButton
            label="建立請假紀錄"
            onPress={() => void submit()}
            loading={busy}
            disabled={busy}
            testID="leave-create"
          />
        </ButtonPair>
      </>,
    );
  }

  return container(
    <>
      {presetCourse ? <SummaryCard title={presetCourse} /> : null}
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <FieldPicker
            label="開始日期"
            value={dateLabel(startDate)}
            onPress={() => setSheet('start')}
            testID="leave-start"
          />
        </View>
        <View style={{ flex: 1 }}>
          <FieldPicker
            label="結束日期"
            value={dateLabel(endDate)}
            onPress={() => setSheet('end')}
            error={datesOk ? undefined : LEAVE_DATE_ERROR}
            testID="leave-end"
          />
        </View>
      </View>
      <SegmentedTabs<LeavePeriod>
        tabs={[...LEAVE_PERIODS]}
        selected={period}
        onSelect={(id) => {
          setPeriod(id);
          resetSelection();
        }}
        accessibilityLabel="請假時段"
        testID="leave-period"
      />
      <FieldPicker
        label="請假類別"
        value={kind ? leaveKindLabel(kind) : undefined}
        placeholder="請選擇假別"
        onPress={() => setSheet('kind')}
        testID="leave-kind"
      />
      <FieldTextarea
        label="原因"
        value={detail}
        onChangeText={setDetail}
        maxLength={500}
        placeholder="請輸入補充說明"
        accessibilityHint="請勿輸入診斷證明、病歷或身分證件等敏感資料"
        testID="leave-detail"
      />
      {timetable.status === 'loading' ? (
        <StatePanel kind="loading" title="正在讀取課表…" />
      ) : timetable.status === 'error' ? (
        <StatePanel
          kind="error"
          title="無法讀取課表"
          primaryAction={{ label: '重新讀取', onPress: () => setRevision((value) => value + 1) }}
        />
      ) : suggested.length === 0 ? (
        <StatePanel
          kind="empty"
          title="目前沒有可選的課程"
          primaryAction={{
            label: '前往我的課表',
            onPress: () => void safeNavigate(navigation, 'PersonalTimetable'),
          }}
        />
      ) : (
        <View
          style={{
            backgroundColor: theme.colors.surface,
            borderRadius: 20,
            padding: 20,
            gap: 12,
          }}
          testID="leave-affected"
        >
          <SummaryRow label="影響課程" value={`${selectedIds.length} 堂`} />
          <EntryGroup>
            {suggested.map((course) => (
              <EntryRow
                key={course.id}
                name={course.name}
                selected={selectedIds.includes(course.id)}
                onPress={() => toggle(course.id)}
                accessibilityHint={course.room ? `地點 ${course.room}` : undefined}
                testID={`leave-course-${course.id}`}
              />
            ))}
          </EntryGroup>
        </View>
      )}
      {formError && datesOk ? <StatePanel kind="error" title={formError} variant="plain" /> : null}
      <ActionButton
        label="送出請假紀錄"
        onPress={() => setStep({ kind: 'confirm' })}
        disabled={!canContinue}
        testID="leave-submit"
      />
      <EntryGroup>
        <EntryRow name="我的請假紀錄" icon="document-text-outline" onPress={openProgress} />
      </EntryGroup>
      <OptionSheet
        visible={sheet === 'start' || sheet === 'end'}
        title={sheet === 'end' ? '結束日期' : '開始日期'}
        options={dateOptions}
        selected={sheet === 'end' ? endDate : startDate}
        onSelect={(date) => {
          if (sheet === 'end') setEndDate(date);
          else {
            setStartDate(date);
            if (endDate < date) setEndDate(date);
          }
          resetSelection();
        }}
        onClose={() => setSheet(null)}
        testID="leave-date-sheet"
      />
      <OptionSheet<LeaveKind>
        visible={sheet === 'kind'}
        title="請假類別"
        options={LEAVE_KINDS}
        selected={kind}
        onSelect={setKind}
        onClose={() => setSheet(null)}
        testID="leave-kind-sheet"
      />
    </>,
  );
}
