'use client';

/**
 * 申請進度 (Figma M51 / desktop): the student's own course leave, dorm overnight
 * leave and course appeals. Each source loads on its own, so one failing source
 * shows its own error card while the others still render. Withdrawing stays on
 * the source pages (/leave, /appeals), which hold the confirmed write flows.
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { APPEAL_STATUS_COPY, appealTimeValue, type AppealStatus, type CourseAppeal } from '@campus/shared';
import type { DormLeave, DormWorkflowConfig } from '@campus/shared/src/dormWorkflow';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import {
  LEAVE_PROGRESS_LABEL,
  formatLeaveRange,
  isOpenLeave,
  leaveKindLabel,
  leavePeriodLabel,
  type LeaveRequest,
  type LeaveStatus,
} from '@campus/shared/src/leave/leaveModel';
import { SiteShell } from '@/components/SiteShell';
import { SchoolAccountRequired } from '@/components/SchoolAccountRequired';
import { SchoolScopePlaceholder } from '@/components/SchoolScopePlaceholder';
import { useAuth } from '@/components/AuthGuard';
import { useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { EntryGroup, EntryRow, SegmentedTabs, StatusPill, SummaryCard, buttonClassName } from '@/components/ui';
import type { StatusPillTone } from '@/components/ui';
import { DormWorkflowRequestError, invokeDormWorkflow } from '@/lib/dormWorkflowClient';
import { leaveRequestHref } from '@/lib/leaveRequestLink';
import { listMyLeaveRequests } from '@/lib/leaveRequests';
import { listCourseAppeals } from '@/lib/timetable/store';
import { notificationInboxPath } from '@/lib/notificationInboxNavigation';
import styles from './requests.module.css';

type Tab = 'open' | 'closed';
const TABS = [
  { id: 'open' as const, label: '進行中' },
  { id: 'closed' as const, label: '已結束' },
];

type Source<T> =
  | { status: 'loading' }
  | { status: 'ready'; rows: T[] }
  | { status: 'error' }
  /** Not enabled for this account or school: no card, no error. */
  | { status: 'off' };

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

function timeOf(value: unknown): number {
  if (!value) return 0;
  const item = value as { toMillis?: () => number; seconds?: number };
  if (typeof item.toMillis === 'function') return item.toMillis();
  if (typeof item.seconds === 'number') return item.seconds * 1000;
  if (typeof value === 'number') return value;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function monthDay(millis: number): string {
  if (!millis) return '';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric',
  }).formatToParts(new Date(millis));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('month')}/${get('day')}`;
}

function leaveDay(date: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})$/.exec(date);
  return match ? `${Number(match[1])}/${Number(match[2])}` : '';
}

function isOpenAppeal(status: string) {
  return status === 'pending' || status === 'reviewing';
}

export function RequestProgressClient({ leaveApiEnabled }: { leaveApiEnabled: boolean }) {
  const { user, loading } = useAuth();
  const school = useSelectedSchool();
  if (loading) {
    return <SiteShell title="申請進度"><p role="status">正在確認 TronClass 帳號…</p></SiteShell>;
  }
  if (school.loading || !school.selectedSchoolId) {
    return <SiteShell title="申請進度"><SchoolScopePlaceholder /></SiteShell>;
  }
  if (!user) {
    return (
      <SiteShell title="申請進度">
        <SchoolAccountRequired returnUrl="/requests" />
      </SiteShell>
    );
  }
  return (
    <RequestProgress
      key={`${user.uid}:${school.selectedSchoolId}`}
      uid={user.uid}
      schoolId={school.selectedSchoolId}
      leaveApiEnabled={leaveApiEnabled}
    />
  );
}

function RequestProgress({ uid, schoolId, leaveApiEnabled }: {
  uid: string; schoolId: string; leaveApiEnabled: boolean;
}) {
  const [tab, setTab] = useState<Tab>('open');
  const [leave, setLeave] = useState<Source<LeaveRequest>>(
    leaveApiEnabled ? { status: 'loading' } : { status: 'off' },
  );
  const [dorm, setDorm] = useState<Source<DormLeave>>({ status: 'loading' });
  const [appeals, setAppeals] = useState<Source<CourseAppeal>>({ status: 'loading' });
  const [revision, setRevision] = useState({ leave: 0, dorm: 0, appeals: 0 });
  const publicSchool = toPublicSchoolId(schoolId) ?? schoolId;

  useEffect(() => {
    if (!leaveApiEnabled) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) setLeave({ status: 'loading' });
      return listMyLeaveRequests(uid, schoolId);
    }).then(
      (rows) => { if (active) setLeave({ status: 'ready', rows }); },
      () => { if (active) setLeave({ status: 'error' }); },
    );
    return () => { active = false; };
  }, [uid, schoolId, leaveApiEnabled, revision.leave]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (active) setDorm({ status: 'loading' });
      const config = await invokeDormWorkflow<DormWorkflowConfig>({ action: 'config', schoolId: publicSchool }, uid);
      if (!config?.enabled) return null;
      const mine = await invokeDormWorkflow<{ leaves?: DormLeave[] }>({ action: 'mine', schoolId: publicSchool }, uid);
      return mine?.leaves ?? [];
    }).then(
      (rows) => { if (active) setDorm(rows ? { status: 'ready', rows } : { status: 'off' }); },
      (error: unknown) => {
        if (!active) return;
        // 403: not a resident of this school's dorms — the card does not apply.
        setDorm(error instanceof DormWorkflowRequestError && error.status === 403 ? { status: 'off' } : { status: 'error' });
      },
    );
    return () => { active = false; };
  }, [uid, publicSchool, revision.dorm]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) setAppeals({ status: 'loading' });
      return listCourseAppeals(schoolId, uid);
    }).then(
      (rows) => { if (active) setAppeals({ status: 'ready', rows: rows as CourseAppeal[] }); },
      () => { if (active) setAppeals({ status: 'error' }); },
    );
    return () => { active = false; };
  }, [uid, schoolId, revision.appeals]);

  const reload = useCallback((source: 'leave' | 'dorm' | 'appeals') => {
    setRevision((current) => ({ ...current, [source]: current[source] + 1 }));
  }, []);

  const wantOpen = tab === 'open';
  const leaveRows = useMemo(() =>
    (leave.status === 'ready' ? leave.rows : [])
      .filter((row) => isOpenLeave(row.status) === wantOpen)
      .sort((a, b) => timeOf(b.createdAt) - timeOf(a.createdAt)),
  [leave, wantOpen]);
  const dormRows = useMemo(() =>
    (dorm.status === 'ready' ? dorm.rows : [])
      .filter((row) => (row.status === 'pending') === wantOpen),
  [dorm, wantOpen]);
  const appealRows = useMemo(() =>
    (appeals.status === 'ready' ? appeals.rows : [])
      .filter((row) => isOpenAppeal(row.status) === wantOpen)
      .sort((a, b) => appealTimeValue(b.updatedAt || b.createdAt) - appealTimeValue(a.updatedAt || a.createdAt)),
  [appeals, wantOpen]);

  const loading = leave.status === 'loading' || dorm.status === 'loading' || appeals.status === 'loading';
  const empty = !loading && leaveRows.length + dormRows.length + appealRows.length === 0;

  return (
    <SiteShell title="申請進度">
      <SegmentedTabs<Tab> tabs={TABS} selected={tab} onSelect={setTab} label="申請狀態" idPrefix="requests" />
      <div className={styles.list} role="tabpanel" id={`requests-panel-${tab}`} aria-labelledby={`requests-tab-${tab}`}>
        {loading && <p role="status" className={styles.loading}>正在讀取申請紀錄…</p>}
        {leave.status === 'error' && (
          <SourceError title="無法讀取請假紀錄" onRetry={() => reload('leave')} />
        )}
        {dorm.status === 'error' && (
          <SourceError title="無法讀取外宿申請" onRetry={() => reload('dorm')} />
        )}
        {appeals.status === 'error' && (
          <SourceError title="無法讀取課務申訴" onRetry={() => reload('appeals')} />
        )}

        {leaveRows.map((row) => {
          const href = leaveRequestHref(row.id, schoolId) ?? '/leave';
          return (
            <SummaryCard
              key={`leave-${row.id}`}
              as="section"
              headingLevel={2}
              title={`${leaveDay(row.startDate)} 課程請假`}
              className={styles.card}
              titleAccessory={<StatusPill label={LEAVE_PROGRESS_LABEL[row.status] ?? '處理中'} tone={LEAVE_TONE[row.status] ?? 'neutral'} />}
              items={[
                { label: '課程', value: row.courses.map((course) => course.courseName).join('、') || '—' },
                { label: '時間', value: `${formatLeaveRange(row.startDate, row.endDate)}・${leavePeriodLabel(row.period)}` },
                { label: '假別', value: leaveKindLabel(row.kind) },
                { label: '申請編號', value: row.id },
              ]}
            >
              <div className={styles.actions}>
                <Link href={href} className={buttonClassName({ variant: 'secondary', size: 'action' })}>
                  查看請假紀錄
                </Link>
              </div>
            </SummaryCard>
          );
        })}

        {dormRows.map((row) => {
          const pill = DORM_PILL[row.status] ?? DORM_PILL.pending;
          const created = row.history?.[0]?.at ?? 0;
          return (
            <SummaryCard
              key={`dorm-${row.id}`}
              as="section"
              headingLevel={2}
              title={`${leaveDay(row.date) || monthDay(created)} 外宿申請`}
              className={styles.card}
              titleAccessory={<StatusPill label={pill.label} tone={pill.tone} />}
              items={[
                { label: '住宿', value: [row.building, row.room].filter(Boolean).join(' ') || '—' },
                { label: '外宿日期', value: row.date || '—' },
                { label: '事由', value: row.reason || '—' },
              ]}
            >
              <div className={styles.actions}>
                <Link href="/dormitory" className={buttonClassName({ variant: 'secondary', size: 'action' })}>
                  返回宿舍
                </Link>
              </div>
            </SummaryCard>
          );
        })}

        {appealRows.map((row) => {
          const status = (row.status as AppealStatus) || 'pending';
          const copy = APPEAL_STATUS_COPY[status] ?? APPEAL_STATUS_COPY.pending;
          return (
            <SummaryCard
              key={`appeal-${row.id}`}
              as="section"
              headingLevel={2}
              title={`${monthDay(appealTimeValue(row.createdAt))} 課務申訴`.trim()}
              className={styles.card}
              titleAccessory={<StatusPill label={copy.label} tone={APPEAL_TONE[status] ?? 'neutral'} />}
              items={[
                { label: '課程', value: row.courseName || '—' },
                { label: '主旨', value: row.title || '—' },
                ...(row.teacherNote ? [{ label: '老師回覆', value: row.teacherNote }] : []),
              ]}
            >
              <div className={styles.actions}>
                <Link href="/appeals" className={buttonClassName({ variant: 'secondary', size: 'action' })}>
                  查看課務申訴
                </Link>
              </div>
            </SummaryCard>
          );
        })}

        {empty && (
          <section className={styles.empty} role="status">
            <h2>{wantOpen ? '目前沒有進行中的申請' : '目前沒有已結束的申請'}</h2>
            {wantOpen && (
              <Link href="/leave" className={buttonClassName({ variant: 'ghost', size: 'action' })}>
                新增請假
              </Link>
            )}
          </section>
        )}
      </div>
      <EntryGroup label="相關功能">
        <EntryRow name="請假" href="/leave" />
        <EntryRow name="課務申訴" href="/appeals" />
        <EntryRow name="查看通知" href={notificationInboxPath(null)} />
      </EntryGroup>
    </SiteShell>
  );
}

function SourceError({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <section className={styles.error} role="alert">
      <h2>{title}</h2>
      <button type="button" className={buttonClassName({ variant: 'ghost', size: 'action' })} onClick={onRetry}>
        重新讀取
      </button>
    </section>
  );
}
