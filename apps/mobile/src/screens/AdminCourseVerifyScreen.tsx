/**
 * 課程認證（Figma R728–R751）。清單 → 核對 → 確認 → 伺服器結果，每一步分開；
 * 被伺服器擋下、權限不足、結果待確認與批次部分完成各有自己的狀態。
 * 清單與決定都走 hosted callable，伺服器確認「本校有效管理員」後才處理。
 */
import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import {
  ActionButton,
  ActionFooter,
  ButtonPair,
  EntryGroup,
  EntryRow,
  FieldInput,
  FieldPicker,
  FieldTextarea,
  PageTitle,
  SectionHeading,
  SegmentedTabs,
  StatePanel,
  StatusPill,
  SummaryCard,
  TaskCard,
  type SummaryRowProps,
} from '../ui/kit';
import { TAB_BAR_CONTENT_BOTTOM_PADDING } from '../ui/navigationTheme';
import { theme } from '../ui/theme';
import { useThemeStyleSheet } from '../ui/useThemeStyleSheet';
import { useSchool } from '../state/school';
import { useAuth } from '../state/auth';
import { getDb, isFirebaseMockMode } from '../firebase';
import { useAsyncList } from '../hooks/useAsyncList';
import { fetchSchoolDirectoryProfiles } from '../services/memberDirectory';
import {
  courseVerificationErrorMessage,
  decideCourseVerification,
  listCourseVerifications,
  type CourseVerificationItem,
  type CourseVerificationStatus,
} from '../services/courseVerification';
import {
  canApproveCourseDirectly,
  classifyCourseVerificationFailure,
  courseVerificationStatusLabel,
  isCourseVerificationPending,
  isCourseVerificationPermissionError,
  summarizeCourseVerificationBatch,
  type CourseVerificationBatchOutcome,
  type CourseVerificationFailure,
} from '@campus/shared/src/courseVerificationFlow';
import { formatRelativeTime, toDate } from '../utils/format';

type CourseGroup = CourseVerificationItem;
type Decision = 'approve' | 'reject';
type FilterId = 'pending' | 'verified' | 'rejected' | 'all';

type UserProfile = { uid: string; displayName?: string | null };

// ─── 示範資料 ────────────────────────────────────────────────────────────────
// 示範資料模式不連伺服器；決定只改畫面上的狀態，規則比照伺服器（已有其他成員時不能直接認證）。
function demoCourse(id: string, name: string, memberCount: number, status: CourseVerificationStatus): CourseGroup {
  return {
    id,
    name,
    description: null,
    createdBy: 'demo_teacher_chen',
    createdAt: null,
    memberCount,
    verification: { status, decidedBy: null, decidedAt: null, note: null, rejectionReason: null },
  };
}

const DEMO_COURSE_GROUPS: CourseGroup[] = [
  demoCourse('grp-db-sys', '資料庫系統', 1, 'unverified'),
  demoCourse('grp-prog2', '程式設計二', 45, 'verified_teacher'),
  demoCourse('grp-algo', '演算法導論', 30, 'unverified'),
  demoCourse('grp-web', 'Web 程式設計', 52, 'verified_teacher'),
  demoCourse('grp-os', '作業系統', 1, 'rejected'),
];

function demoDecision(course: CourseGroup, decision: Decision): CourseVerificationStatus {
  if (decision === 'approve' && (course.memberCount ?? 0) > 1) {
    throw Object.assign(new Error('course-members-joined'), {
      code: 'functions/failed-precondition',
      details: { reason: 'course-members-joined' },
    });
  }
  return decision === 'approve' ? 'verified_teacher' : 'rejected';
}
// ─────────────────────────────────────────────────────────────────────────────

type Step =
  | { kind: 'list' }
  | { kind: 'scope' }
  | { kind: 'detail'; id: string }
  | { kind: 'confirm-approve'; id: string; reverify: boolean }
  | { kind: 'reject-form'; id: string }
  | { kind: 'confirm-reject'; id: string; reason: string }
  | {
      kind: 'result';
      id: string;
      name: string;
      decision: Decision;
      alreadyDecided: boolean;
      decidedAt: string | null;
    }
  | { kind: 'blocked'; id: string; name: string; failure: CourseVerificationFailure }
  | { kind: 'pending'; id: string; name: string; decision: Decision }
  | { kind: 'batch-select'; ids: string[] }
  | { kind: 'batch-confirm'; ids: string[] }
  | { kind: 'batch-run'; ids: string[]; outcomes: CourseVerificationBatchOutcome[]; running: boolean };

const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'pending', label: '待審核' },
  { id: 'verified', label: '已認證' },
  { id: 'rejected', label: '已拒絕' },
  { id: 'all', label: '全部' },
];

function matchesFilter(course: CourseGroup, filter: FilterId): boolean {
  const status = course.verification?.status;
  if (filter === 'pending') return isCourseVerificationPending(status);
  if (filter === 'verified') return status === 'verified_teacher' || status === 'verified_org';
  if (filter === 'rejected') return status === 'rejected';
  return true;
}

function coursePill(course: CourseGroup) {
  const status = course.verification?.status;
  if (isCourseVerificationPending(status)) {
    return (course.memberCount ?? 0) > 1 ? (
      <StatusPill label="已有其他成員" tone="warning" />
    ) : (
      <StatusPill status="pending" label="待審核" />
    );
  }
  if (status === 'rejected') return <StatusPill label="已拒絕" tone="danger" />;
  return <StatusPill status="done" label={courseVerificationStatusLabel(status)} />;
}

export function AdminCourseVerifyScreen(props: any) {
  const nav = props?.navigation;
  const s = useThemeStyleSheet(createStyles);
  const { school } = useSchool();
  const auth = useAuth();
  const db = getDb();
  const mockMode = isFirebaseMockMode();

  const [step, setStep] = useState<Step>({ kind: 'list' });
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<FilterId>('pending');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [reverifyNote, setReverifyNote] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [truncated, setTruncated] = useState(false);
  const [listError, setListError] = useState<unknown>(null);

  const { items, setItems, loading, error, reload } = useAsyncList<CourseGroup>(async () => {
    setListError(null);
    if (!auth.isAdmin) return [];
    if (mockMode) return DEMO_COURSE_GROUPS;
    try {
      const result = await listCourseVerifications(school.id);
      setTruncated(Boolean(result.truncated));
      return Array.isArray(result.courses) ? result.courses : [];
    } catch (e) {
      setListError(e);
      throw new Error(courseVerificationErrorMessage(e));
    }
  }, [auth.isAdmin, school.id, mockMode]);

  const profileUids = useMemo(
    () =>
      [
        ...new Set(
          items.flatMap((group) => [group.createdBy, group.verification?.decidedBy]).filter(Boolean) as string[],
        ),
      ].sort(),
    [items],
  );
  const { items: userProfiles } = useAsyncList<UserProfile>(async () => {
    if (profileUids.length === 0 || mockMode) return [];
    return fetchSchoolDirectoryProfiles(school.id, profileUids, db);
  }, [db, school.id, profileUids.join(','), mockMode]);

  const nameOf = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of userProfiles) if (p.displayName) map[p.uid] = p.displayName;
    return (uid?: string | null) =>
      uid ? map[uid] ?? (uid === 'demo_teacher_chen' ? '示範老師' : `${uid.slice(0, 8)}…`) : '未知';
  }, [userProfiles]);

  const byId = useMemo(() => new Map(items.map((g) => [g.id, g])), [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter(
      (g) =>
        matchesFilter(g, filter) &&
        (!q || g.name?.toLowerCase().includes(q) || nameOf(g.createdBy).toLowerCase().includes(q)),
    );
  }, [items, filter, searchQuery, nameOf]);

  const backToList = (refresh: boolean) => {
    setFormError(null);
    setStep({ kind: 'list' });
    if (refresh && !mockMode) reload();
  };

  /** 送出一筆決定；成功回傳伺服器結果，失敗丟出原始錯誤。 */
  const submitDecision = async (g: CourseGroup, decision: Decision, text?: string | null) => {
    const expectedStatus = g.verification?.status ?? 'unverified';
    if (mockMode) {
      const status = demoDecision(g, decision);
      const decidedAt = new Date().toISOString();
      setItems((prev) =>
        prev.map((item) =>
          item.id === g.id
            ? {
                ...item,
                verification: {
                  ...item.verification,
                  status,
                  decidedBy: auth.user?.uid ?? null,
                  decidedAt,
                  note: decision === 'approve' ? text ?? null : null,
                  rejectionReason: decision === 'reject' ? text ?? null : null,
                },
              }
            : item,
        ),
      );
      return { alreadyDecided: false, decidedAt };
    }
    return decideCourseVerification({
      schoolId: school.id,
      groupId: g.id,
      decision,
      expectedStatus,
      ...(decision === 'approve' ? { note: text ?? null } : { reason: text ?? null }),
    });
  };

  const runDecision = async (g: CourseGroup, decision: Decision, text?: string | null) => {
    setFormError(null);
    setSubmitting(true);
    try {
      const result = await submitDecision(g, decision, text);
      setStep({
        kind: 'result',
        id: g.id,
        name: g.name,
        decision,
        alreadyDecided: Boolean(result.alreadyDecided),
        decidedAt: result.decidedAt ?? null,
      });
    } catch (e) {
      const failure = classifyCourseVerificationFailure(e);
      if (failure.kind === 'unknown-outcome') setStep({ kind: 'pending', id: g.id, name: g.name, decision });
      else if (failure.kind === 'error') setFormError(`「${g.name}」：${courseVerificationErrorMessage(e)}`);
      else setStep({ kind: 'blocked', id: g.id, name: g.name, failure });
    } finally {
      setSubmitting(false);
      if (!mockMode) reload();
    }
  };

  const runBatch = async (ids: string[]) => {
    const selected = ids.map((id) => byId.get(id)).filter(Boolean) as CourseGroup[];
    let outcomes: CourseVerificationBatchOutcome[] = [];
    setStep({ kind: 'batch-run', ids, outcomes, running: true });
    for (const g of selected) {
      let outcome: CourseVerificationBatchOutcome;
      try {
        await submitDecision(g, 'approve', '批次認證');
        outcome = { id: g.id, name: g.name, result: 'done' };
      } catch (e) {
        const failure = classifyCourseVerificationFailure(e);
        outcome = {
          id: g.id,
          name: g.name,
          result: failure.kind === 'unknown-outcome' ? 'unknown' : 'failed',
          reason: courseVerificationErrorMessage(e),
        };
      }
      outcomes = [...outcomes, outcome];
      setStep({ kind: 'batch-run', ids, outcomes, running: true });
    }
    setStep({ kind: 'batch-run', ids, outcomes, running: false });
    if (!mockMode) reload();
  };

  const page = (body: React.ReactNode, footer?: React.ReactNode) => (
    <View style={s.page}>
      <ScrollView
        style={s.page}
        contentContainerStyle={[s.content, footer ? s.contentWithFooter : null]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {body}
      </ScrollView>
      {footer ? <ActionFooter row>{footer}</ActionFooter> : null}
    </View>
  );

  const goBack = () => (nav?.canGoBack?.() ? nav.goBack() : undefined);

  // ── 權限與讀取 ───────────────────────────────────────────────────────────
  if (!auth.isAdmin || (error && isCourseVerificationPermissionError(listError))) {
    return page(
      <>
        <PageTitle title="課程認證" />
        <StatePanel
          kind="unavailable"
          title="沒有課程認證權限"
          message={
            error ? courseVerificationErrorMessage(listError) : '此功能限本校有效管理員使用。'
          }
          primaryAction={{ label: '重新確認帳號', onPress: reload }}
          secondaryAction={nav ? { label: '返回工作台', onPress: goBack } : undefined}
          testID="course-verify-permission"
        />
      </>,
    );
  }
  if (loading) {
    return page(<StatePanel kind="loading" title="正在讀取課程認證" />);
  }
  if (error) {
    return page(
      <>
        <PageTitle title="課程認證" />
        <StatePanel
          kind="error"
          title="無法讀取課程認證"
          message={error}
          primaryAction={{ label: '重新讀取', onPress: reload }}
          secondaryAction={nav ? { label: '返回校方工作台', onPress: goBack } : undefined}
          testID="course-verify-load-error"
        />
      </>,
    );
  }

  const courseRows = (g: CourseGroup, extra: SummaryRowProps[] = []): SummaryRowProps[] => [
    { label: '課程', value: g.name },
    { label: '建立者', value: nameOf(g.createdBy) },
    ...extra,
  ];
  const demoPill = mockMode ? <StatusPill label="示範資料" tone="neutral" icon={null} /> : undefined;

  // ── 單筆流程 ─────────────────────────────────────────────────────────────
  if (step.kind !== 'list' && step.kind !== 'scope' && 'id' in step) {
    const g = byId.get(step.id);
    if (step.kind === 'result') {
      const approved = step.decision === 'approve';
      if (step.alreadyDecided) {
        return page(
          <StatePanel
            kind="unavailable"
            title="這門課先前已處理"
            rows={[
              { label: '課程', value: step.name },
              { label: '目前認證', value: courseVerificationStatusLabel(g?.verification?.status) },
              { label: '本次處理', value: '沒有重複寫入' },
            ]}
            primaryAction={{ label: '返回清單', onPress: () => backToList(false) }}
            testID="course-verify-already"
          />,
        );
      }
      const decidedAt = step.decidedAt ?? g?.verification?.decidedAt ?? null;
      return page(
        <StatePanel
          kind="done"
          title={approved ? '課程已通過認證' : '已拒絕課程認證'}
          rows={[
            { label: '課程', value: step.name },
            approved ? { label: '認證', value: '老師課程' } : { label: '結果', value: '已拒絕' },
            ...(approved ? [{ label: '處理人', value: auth.user?.displayName || '我' }] : []),
            ...(decidedAt ? [{ label: '時間', value: formatRelativeTime(toDate(decidedAt)) }] : []),
          ]}
          primaryAction={{ label: approved ? '返回課程認證' : '返回認證清單', onPress: () => backToList(false) }}
          testID="course-verify-result"
        >
          {demoPill}
        </StatePanel>,
      );
    }
    if (step.kind === 'blocked') {
      const membersJoined = step.failure.reason === 'course-members-joined';
      return page(
        <StatePanel
          kind="unavailable"
          title={step.failure.title}
          message={step.failure.message}
          rows={[
            { label: '課程', value: step.name },
            ...(membersJoined && g?.memberCount != null ? [{ label: '成員', value: `${g.memberCount} 位` }] : []),
          ]}
          primaryAction={
            membersJoined && g
              ? { label: '拒絕認證', onPress: () => setStep({ kind: 'reject-form', id: g.id }) }
              : { label: '重新讀取清單', onPress: () => backToList(true) }
          }
          secondaryAction={membersJoined ? { label: '返回清單', onPress: () => backToList(true) } : undefined}
          testID="course-verify-blocked"
        />,
      );
    }
    if (step.kind === 'pending') {
      return page(
        <StatePanel
          kind="pending"
          title="認證結果待確認"
          message="尚未取得結果，請先重新讀取目前認證。"
          rows={[
            { label: '課程', value: step.name },
            { label: '原決定', value: step.decision === 'approve' ? '認證為老師課程' : '拒絕認證' },
          ]}
          primaryAction={{
            label: '重新讀取目前認證',
            onPress: () => {
              reload();
              setStep({ kind: 'detail', id: step.id });
            },
          }}
          testID="course-verify-pending"
        />,
      );
    }
    if (!g) {
      return page(
        <StatePanel
          kind="empty"
          title="找不到這門課"
          primaryAction={{ label: '重新讀取清單', onPress: () => backToList(true) }}
        />,
      );
    }
    const status = g.verification?.status;
    const errorPanel = formError ? (
      <StatePanel kind="error" title="無法處理課程認證" message={formError} testID="course-verify-error" />
    ) : null;

    if (step.kind === 'detail') {
      const decider = g.verification?.decidedBy ? nameOf(g.verification.decidedBy) : null;
      const decidedAt = g.verification?.decidedAt ? formatRelativeTime(toDate(g.verification.decidedAt)) : null;
      if (status === 'rejected') {
        return page(
          <>
            <PageTitle title="已拒絕的課程" />
            {errorPanel}
            <SummaryCard
              titleAccessory={coursePill(g)}
              rows={courseRows(g, [
                { label: '成員', value: `${g.memberCount ?? 0} 位` },
                { label: '拒絕原因', value: g.verification?.rejectionReason || '未填寫' },
                ...(decider || decidedAt
                  ? [{ label: '處理人／時間', value: [decider, decidedAt].filter(Boolean).join(' · ') }]
                  : []),
              ])}
            />
          </>,
          <ButtonPair>
            <ActionButton variant="secondary" label="返回清單" onPress={() => backToList(false)} />
            <ActionButton
              label="重新認證"
              onPress={() => {
                setReverifyNote('');
                setStep({ kind: 'confirm-approve', id: g.id, reverify: true });
              }}
            />
          </ButtonPair>,
        );
      }
      if (!isCourseVerificationPending(status)) {
        return page(
          <>
            <PageTitle title="核對課程認證" />
            <SummaryCard
              titleAccessory={coursePill(g)}
              rows={courseRows(g, [
                { label: '成員', value: `${g.memberCount ?? 0} 位` },
                { label: '目前狀態', value: courseVerificationStatusLabel(status) },
                ...(decider || decidedAt
                  ? [{ label: '處理人／時間', value: [decider, decidedAt].filter(Boolean).join(' · ') }]
                  : []),
              ])}
            />
          </>,
          <ActionButton variant="secondary" label="返回清單" onPress={() => backToList(false)} />,
        );
      }
      if (!canApproveCourseDirectly(g)) {
        return page(
          <StatePanel
            kind="unavailable"
            title="已有其他成員加入"
            message="已有建立者以外的成員，無法直接認證。"
            rows={courseRows(g, [{ label: '成員', value: `${g.memberCount ?? 0} 位` }])}
            primaryAction={{ label: '拒絕認證', onPress: () => setStep({ kind: 'reject-form', id: g.id }) }}
            secondaryAction={{ label: '返回清單', onPress: () => backToList(false) }}
            testID="course-verify-members-joined"
          />,
        );
      }
      return page(
        <>
          <PageTitle title="核對課程認證" />
          {errorPanel}
          <SummaryCard
            titleAccessory={coursePill(g)}
            rows={courseRows(g, [
              { label: '成員', value: `${g.memberCount ?? 0} 位` },
              { label: '目前狀態', value: courseVerificationStatusLabel(status) },
              ...(g.createdAt ? [{ label: '建立時間', value: formatRelativeTime(toDate(g.createdAt)) }] : []),
            ])}
          />
          <ActionButton variant="danger" label="拒絕認證" onPress={() => setStep({ kind: 'reject-form', id: g.id })} />
        </>,
        <ButtonPair>
          <ActionButton variant="secondary" label="返回清單" onPress={() => backToList(false)} />
          <ActionButton
            label="認證為老師課程"
            onPress={() => setStep({ kind: 'confirm-approve', id: g.id, reverify: false })}
          />
        </ButtonPair>,
      );
    }

    if (step.kind === 'confirm-approve') {
      return page(
        <>
          <PageTitle title={step.reverify ? '重新認證課程' : '確認認證為老師課程'} />
          {errorPanel}
          <SummaryCard
            rows={
              step.reverify
                ? [
                    { label: '課程', value: g.name },
                    { label: '目前狀態', value: courseVerificationStatusLabel(status) },
                  ]
                : courseRows(g, [{ label: '認證結果', value: '老師課程' }])
            }
          />
          {step.reverify ? (
            <FieldTextarea
              label="備註"
              value={reverifyNote}
              onChangeText={setReverifyNote}
              maxLength={500}
              testID="course-verify-reverify-note"
            />
          ) : null}
        </>,
        <ButtonPair>
          <ActionButton
            variant="secondary"
            label="取消"
            disabled={submitting}
            onPress={() => setStep({ kind: 'detail', id: g.id })}
          />
          <ActionButton
            label={step.reverify ? '確認重新認證' : '確認認證'}
            loading={submitting}
            disabled={submitting}
            onPress={() =>
              void runDecision(g, 'approve', step.reverify ? reverifyNote.trim() || '重新認證' : null)
            }
          />
        </ButtonPair>,
      );
    }

    if (step.kind === 'reject-form') {
      return page(
        <>
          <PageTitle title="拒絕課程認證" />
          <SummaryCard rows={[{ label: '課程', value: g.name }]} />
          <FieldTextarea
            label="拒絕原因（選填）"
            value={rejectReason}
            onChangeText={setRejectReason}
            maxLength={500}
            testID="course-verify-reject-reason"
          />
        </>,
        <ButtonPair>
          <ActionButton variant="secondary" label="取消" onPress={() => setStep({ kind: 'detail', id: g.id })} />
          <ActionButton
            label="核對拒絕內容"
            onPress={() => setStep({ kind: 'confirm-reject', id: g.id, reason: rejectReason.trim() })}
          />
        </ButtonPair>,
      );
    }

    if (step.kind === 'confirm-reject') {
      return page(
        <>
          <PageTitle title="確認拒絕課程認證" />
          {errorPanel}
          <SummaryCard
            rows={[
              { label: '課程', value: g.name },
              { label: '拒絕原因', value: step.reason || '未填寫' },
            ]}
          />
        </>,
        <ButtonPair>
          <ActionButton
            variant="secondary"
            label="返回修改"
            disabled={submitting}
            onPress={() => setStep({ kind: 'reject-form', id: g.id })}
          />
          <ActionButton
            variant="danger"
            label="確認拒絕"
            loading={submitting}
            disabled={submitting}
            onPress={() => void runDecision(g, 'reject', step.reason || null)}
          />
        </ButtonPair>,
      );
    }
  }

  // ── 批次流程 ─────────────────────────────────────────────────────────────
  if (step.kind === 'batch-select') {
    const eligible = items.filter((g) => canApproveCourseDirectly(g));
    const blocked = items.filter((g) => isCourseVerificationPending(g.verification?.status) && !canApproveCourseDirectly(g));
    const toggle = (id: string) =>
      setStep({
        kind: 'batch-select',
        ids: step.ids.includes(id) ? step.ids.filter((x) => x !== id) : [...step.ids, id],
      });
    return page(
      <>
        <PageTitle title="選擇批次認證課程" />
        {eligible.length ? (
          <EntryGroup testID="course-verify-batch-list">
            {eligible.map((g) => (
              <EntryRow
                key={g.id}
                grouped
                name={`${g.name} · ${nameOf(g.createdBy)}`}
                selected={step.ids.includes(g.id)}
                onPress={() => toggle(g.id)}
                accessibilityLabel={`${g.name}，${nameOf(g.createdBy)}，${g.memberCount ?? 0} 位成員`}
                testID={`course-verify-batch-${g.id}`}
              />
            ))}
          </EntryGroup>
        ) : (
          <StatePanel kind="empty" title="目前沒有可直接認證的課程" />
        )}
        {blocked.length ? (
          <View style={{ gap: 12 }}>
            <SectionHeading title="目前無法直接認證" />
            {blocked.map((g) => (
              <TaskCard
                key={g.id}
                title={g.name}
                status={<StatusPill status="pending" label="需先核對" />}
                meta={`${nameOf(g.createdBy)} · 已有 ${g.memberCount ?? 0} 位成員`}
                onPress={() => setStep({ kind: 'detail', id: g.id })}
              />
            ))}
          </View>
        ) : null}
      </>,
      <ButtonPair>
        <ActionButton variant="secondary" label="取消批次" onPress={() => backToList(false)} />
        <ActionButton
          label={`核對 ${step.ids.length} 門課程`}
          disabled={step.ids.length === 0}
          onPress={() => setStep({ kind: 'batch-confirm', ids: step.ids })}
        />
      </ButtonPair>,
    );
  }

  if (step.kind === 'batch-confirm') {
    const names = step.ids.map((id) => byId.get(id)?.name).filter(Boolean).join('、');
    return page(
      <>
        <PageTitle title="確認批次認證" />
        <SummaryCard
          rows={[
            { label: '學校', value: school.name },
            { label: '課程', value: names },
            { label: '數量', value: `${step.ids.length} 門` },
            { label: '備註', value: '批次認證' },
          ]}
        />
      </>,
      <ButtonPair>
        <ActionButton variant="secondary" label="返回選擇" onPress={() => setStep({ kind: 'batch-select', ids: step.ids })} />
        <ActionButton label="確認認證" onPress={() => void runBatch(step.ids)} />
      </ButtonPair>,
    );
  }

  if (step.kind === 'batch-run') {
    const summary = summarizeCourseVerificationBatch(step.outcomes);
    const outcomeLabel = (o: CourseVerificationBatchOutcome) =>
      o.result === 'done' ? '已認證' : o.result === 'unknown' ? '待確認' : '未認證';
    if (step.running) {
      const current = byId.get(step.ids[step.outcomes.length] ?? '');
      return page(
        <>
          <PageTitle title="正在逐筆認證" />
          <StatePanel
            kind="loading"
            title={`進度 ${step.outcomes.length} / ${step.ids.length}`}
          />
          <SummaryCard
            rows={[
              { label: '進度', value: `${step.outcomes.length} / ${step.ids.length}` },
              ...(current ? [{ label: '目前處理', value: current.name }] : []),
            ]}
          />
          {step.outcomes.map((o) => (
            <SummaryCard
              key={o.id}
              rows={[
                { label: '課程', value: o.name },
                { label: '狀態', value: outcomeLabel(o), tone: o.result === 'done' ? 'default' : 'warning' },
              ]}
            />
          ))}
        </>,
        <ActionButton label="查看這批結果" disabled onPress={() => undefined} />,
      );
    }
    const failedIds = summary.notDone.map((o) => o.id);
    return page(
      <>
        <StatePanel
          kind={summary.allDone ? 'done' : summary.doneCount > 0 ? 'pending' : 'error'}
          title={summary.allDone ? `已認證 ${summary.doneCount} 門課程` : '部分課程尚未認證'}
          rows={[
            { label: '已認證', value: `${summary.doneCount} 門` },
            { label: '未認證', value: `${summary.notDoneCount} 門`, tone: summary.notDoneCount ? 'danger' : 'default' },
          ]}
          testID="course-verify-batch-result"
        >
          {demoPill}
        </StatePanel>
        {summary.notDone.map((o) => (
          <SummaryCard
            key={o.id}
            rows={[
              { label: '課程', value: o.name },
              { label: '結果', value: outcomeLabel(o), tone: o.result === 'unknown' ? 'warning' : 'danger' },
              ...(o.reason ? [{ label: '原因', value: o.reason, tone: 'danger' as const }] : []),
            ]}
            testID={`course-verify-batch-failure-${o.id}`}
          />
        ))}
      </>,
      <ButtonPair>
        <ActionButton variant="secondary" label="返回清單" onPress={() => backToList(false)} />
        {failedIds.length ? (
          <ActionButton
            label="重新選擇未完成項目"
            onPress={() =>
              setStep({ kind: 'batch-select', ids: failedIds.filter((id) => {
                const g = byId.get(id);
                return g ? canApproveCourseDirectly(g) : false;
              }) })
            }
          />
        ) : (
          <ActionButton label="重新整理" onPress={() => backToList(true)} />
        )}
      </ButtonPair>,
    );
  }

  if (step.kind === 'scope') {
    const q = searchQuery.trim().toLowerCase();
    return page(
      <>
        <PageTitle title={`目前顯示 ${items.length} 門課程`} />
        <SummaryCard rows={[{ label: '已載入', value: `${items.length} 門` }]} />
        <FieldInput
          label="搜尋已載入課程"
          value={searchQuery}
          onChangeText={setSearchQuery}
          accessibilityHint="統計與搜尋只涵蓋這次已載入的課程"
        />
        {q ? (
          <EntryGroup>
            {items
              .filter((g) => g.name?.toLowerCase().includes(q))
              .map((g) => (
                <EntryRow key={g.id} grouped name={g.name} onPress={() => setStep({ kind: 'detail', id: g.id })} />
              ))}
          </EntryGroup>
        ) : null}
      </>,
      <ButtonPair>
        <ActionButton variant="secondary" label="返回清單" onPress={() => backToList(false)} />
        <ActionButton label="重新整理" onPress={() => backToList(true)} />
      </ButtonPair>,
    );
  }

  // ── 清單 ─────────────────────────────────────────────────────────────────
  const filtering = searchQuery.trim().length > 0 || filter !== 'pending';
  return page(
    <>
      <PageTitle title="課程認證" trailing={demoPill} />
      <FieldPicker label="學校" value={school.name} />
      <FieldInput
        label="搜尋課程或建立者"
        value={searchQuery}
        onChangeText={setSearchQuery}
        testID="course-verify-search"
      />
      <SegmentedTabs
        tabs={FILTERS}
        selected={filter}
        onSelect={(id) => setFilter(id as FilterId)}
        accessibilityLabel="認證狀態"
        testID="course-verify-filter"
      />
      {truncated ? (
        <EntryRow
          name={`目前顯示 ${items.length} 門課程`}
          icon="information-circle-outline"
          onPress={() => setStep({ kind: 'scope' })}
          accessibilityHint="統計與搜尋只涵蓋這次已載入的課程"
          testID="course-verify-scope"
        />
      ) : null}
      {filteredItems.length ? (
        <View style={{ gap: 12 }}>
          {filteredItems.map((g) => (
            <TaskCard
              key={g.id}
              title={g.name}
              status={coursePill(g)}
              meta={`${nameOf(g.createdBy)} · ${g.memberCount ?? 0} 位成員`}
              onPress={() => {
                setFormError(null);
                setRejectReason('');
                setStep({ kind: 'detail', id: g.id });
              }}
              testID={`course-verify-item-${g.id}`}
            />
          ))}
        </View>
      ) : items.length === 0 ? (
        <StatePanel
          kind="empty"
          title="目前沒有課程"
          primaryAction={{ label: '重新整理', onPress: reload }}
        />
      ) : (
        <StatePanel
          kind="empty"
          title="找不到符合的課程"
          primaryAction={
            filtering
              ? {
                  label: '清除篩選',
                  onPress: () => {
                    setSearchQuery('');
                    setFilter('all');
                  },
                }
              : undefined
          }
          secondaryAction={{ label: '重新整理', onPress: reload }}
        />
      )}
      <ActionButton variant="ghost" label="重新整理" onPress={reload} />
    </>,
    <ActionButton
      label="批次認證"
      onPress={() => setStep({ kind: 'batch-select', ids: [] })}
      testID="course-verify-batch-start"
    />,
  );
}

const createStyles = () =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: theme.colors.bg },
    content: {
      padding: theme.layout.screenHorizontalPadding,
      gap: 16,
      paddingBottom: TAB_BAR_CONTENT_BOTTOM_PADDING + 24,
    },
    contentWithFooter: { paddingBottom: 32 },
  });
