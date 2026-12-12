'use client';

import type { ReactNode } from 'react';
import { CampusIcon } from '@/components/CampusIcon';
import { Button } from '@/components/ui/Button';
import { DataTable, type DataTableState } from '@/components/ui/DataTable';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { SectionHeading } from '@/components/ui/Headings';
import { StatusPill } from '@/components/ui/StatusPill';
import { adminLoginHref } from '@/features/platform/constants';
import { WorkbenchCard, WorkbenchColumns } from '@/features/workbench/Workbench';
import { parseReports, parseSchools, type AdminSchool } from './api';
import { isMerchantApplicationReviewable, parseOversightMerchants } from './oversightApi';
import { parseAffiliationApplications, parseSchoolApplications } from './reviewApi';
import { useAdminResource } from './hooks';
import type { AdminLocation, AdminSection } from './adminNav';
import styles from './Admin.module.css';

type CaseRow = {
  id: string;
  /** Spoken action, e.g. 查看學校申請. */
  action: string;
  title: string;
  /** 案件 type, e.g. 學校接入申請. */
  kind: string;
  scope: string;
  date: string;
  status: { label: string; tone: 'warning' | 'neutral' };
  open: () => void;
};

type QueueResource = {
  value?: unknown;
  loading: boolean;
  error?: string;
  reload: () => void;
};

function shortDate(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  return date.toLocaleDateString('zh-TW', {
    timeZone: 'Asia/Taipei',
    month: 'numeric',
    day: 'numeric',
  });
}

/** A queue that could not be read stays visibly unknown, with its own retry. */
function QueueFailure({ title, resource }: { title: string; resource: QueueResource }) {
  return (
    <section aria-label={title} className={styles.queueFailure}>
      <p role="alert">{resource.error}</p>
      <Button variant="secondary" onClick={resource.reload}>
        重試{title}
      </Button>
    </section>
  );
}

const lifecycleLabel: Record<AdminSchool['lifecycle'], string> = {
  pending: '待審核',
  provisioned: '未開通',
  open: '已開通',
  suspended: '已暫停',
  rejected: '未核准',
};

export function AdminOverview({
  context,
  suspended,
  onNavigate,
}: {
  context: string;
  suspended: boolean;
  onNavigate: (section: AdminSection, patch?: Partial<AdminLocation>) => void;
}) {
  const schools = useAdminResource('schools', context, parseSchools, !suspended);
  const applications = useAdminResource(
    'school-applications?scope=pending',
    context,
    parseSchoolApplications,
    !suspended,
  );
  const merchants = useAdminResource('merchants', context, parseOversightMerchants, !suspended);
  const affiliations = useAdminResource(
    'class-workspace-affiliation-applications',
    context,
    parseAffiliationApplications,
    !suspended,
  );
  const reports = useAdminResource('reports?state=open', context, parseReports, !suspended);
  const queues: Array<{ title: string; resource: QueueResource }> = [
    { title: '學校申請', resource: applications },
    { title: '店家申請', resource: merchants },
    { title: '課班掛靠', resource: affiliations },
    { title: '社群檢舉', resource: reports },
  ];
  const schoolsReady = !schools.loading && !schools.error && !!schools.value;
  const schoolNames = new Map(
    schoolsReady ? schools.value!.map((school) => [school.tenantId, school.displayName]) : [],
  );
  const pending = { label: '待審核', tone: 'warning' as const };
  const rows: CaseRow[] = [
    ...(applications.value ?? [])
      .filter((row) => row.state === 'pending')
      .map((row) => ({
        id: 'school:' + row.id,
        action: '查看學校申請',
        title: row.displayName,
        kind: '學校接入申請',
        scope: row.proposedEmailDomain,
        date: row.createdAt,
        status: pending,
        open: () => onNavigate('school-review', { reviewId: row.id }),
      })),
    ...(merchants.value?.interest ?? [])
      .filter((row) => row.state === 'submitted')
      .map((row) => ({
        id: 'interest:' + row.id,
        action: '查看店家申請',
        title: row.brandName,
        kind: '店家合作意向',
        scope: row.schoolName,
        date: row.createdAt,
        status: pending,
        open: () => onNavigate('merchants', { reviewId: 'interest:' + row.id }),
      })),
    ...(merchants.value?.applications ?? [])
      .filter((row) => isMerchantApplicationReviewable(row.state))
      .map((row) => ({
        id: 'application:' + row.tenantId + ':' + row.applicationId,
        action: '查看店家申請',
        title: row.brandName + '／' + row.locationName,
        kind: '店家進駐申請',
        scope: row.tenantName,
        date: row.submittedAt,
        status:
          row.state === 'needs-information'
            ? { label: '待補件', tone: 'warning' as const }
            : pending,
        open: () =>
          onNavigate('merchants', {
            reviewId: 'application:' + row.tenantId + ':' + row.applicationId,
          }),
      })),
    ...(affiliations.value ?? [])
      .filter((row) => row.state === 'pending')
      .map((row) => ({
        id: 'affiliation:' + row.id,
        action: '查看掛靠申請',
        title: row.workspaceTitle,
        kind: '課班掛靠',
        scope: schoolNames.get(row.tenantId) || row.tenantId,
        date: row.createdAt,
        status: pending,
        open: () => onNavigate('affiliation', { reviewId: row.id }),
      })),
    ...(reports.value ?? []).map((row) => ({
      id: 'report:' + row.id,
      action: '處理社群檢舉',
      title: row.snapshot.communityName,
      kind: '社群檢舉',
      scope: row.snapshot.tenantName,
      date: row.createdAt,
      status: { label: '需處理', tone: 'warning' as const },
      open: () => onNavigate('reports', { reportState: 'open', reportId: row.id }),
    })),
  ].sort((left, right) => (Date.parse(right.date) || 0) - (Date.parse(left.date) || 0));
  const failed = queues.filter((queue) => queue.resource.error);
  const loading = queues.some((queue) => queue.resource.loading);
  const caseState: DataTableState =
    rows.length > 0
      ? { kind: 'ready' }
      : loading
        ? { kind: 'loading', label: '正在讀取待處理案件…' }
        : { kind: 'empty', title: '目前沒有需要處理的案件' };

  const schoolRows = schoolsReady
    ? [...schools.value!].sort(
        (left, right) =>
          Number(right.lifecycle === 'provisioned') - Number(left.lifecycle === 'provisioned'),
      )
    : [];
  const schoolState: DataTableState = schools.loading
    ? { kind: 'loading', label: '正在讀取學校…' }
    : schools.error
      ? { kind: 'error', title: '學校清單暫時讀不到', onRetry: schools.reload }
      : schoolRows.length === 0
        ? { kind: 'empty', title: '目前沒有學校' }
        : { kind: 'ready' };

  const caseCell = (row: CaseRow): ReactNode => (
    <button
      type="button"
      className={styles.linkButton}
      aria-label={`${row.action}：${row.title}`}
      onClick={(event) => {
        event.stopPropagation();
        row.open();
      }}
    >
      {row.title}
    </button>
  );

  return (
    <WorkbenchColumns
      main={
        <>
          <WorkbenchCard labelledBy="admin-overview-cases">
            <SectionHeading
              id="admin-overview-cases"
              title="需要處理"
              trailing={
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="重新讀取需要處理的案件"
                  disabled={loading}
                  onClick={() => queues.forEach((queue) => queue.resource.reload())}
                >
                  {loading ? '讀取中…' : '重新讀取'}
                </Button>
              }
            />
            {failed.map((queue) => (
              <QueueFailure key={queue.title} title={queue.title} resource={queue.resource} />
            ))}
            {/* With a queue unread and nothing else to show, an empty table would read as "nothing to do". */}
            {rows.length === 0 && !loading && failed.length > 0 ? null : (
              <DataTable<CaseRow>
                caption="需要處理的案件"
                columns={[
                  { key: 'case', header: '案件', rowHeader: true, render: caseCell },
                  {
                    key: 'scope',
                    header: '範圍',
                    render: (row) => `${row.kind}・${row.scope}`,
                  },
                  { key: 'date', header: '最近更新', render: (row) => shortDate(row.date) },
                  {
                    key: 'status',
                    header: '狀態',
                    render: (row) => <StatusPill label={row.status.label} tone={row.status.tone} />,
                  },
                ]}
                rows={rows}
                getRowKey={(row) => row.id}
                onRowClick={(row) => row.open()}
                state={caseState}
              />
            )}
          </WorkbenchCard>
          <WorkbenchCard labelledBy="admin-overview-schools">
            <div className={styles.toolbar}>
              <SectionHeading
                id="admin-overview-schools"
                title="學校服務"
                action={{
                  label: '所有學校',
                  onClick: () =>
                    onNavigate('schools', {
                      schoolId: null,
                      schoolQuery: '',
                      schoolLifecycle: 'all',
                    }),
                }}
                actionAriaLabel="所有學校"
              />
              <Button
                variant="secondary"
                onClick={() => onNavigate('schools', { schoolId: null, schoolsCreate: true })}
              >
                新增學校
              </Button>
            </div>
            <DataTable<AdminSchool>
              caption="學校服務"
              columns={[
                {
                  key: 'school',
                  header: '學校',
                  rowHeader: true,
                  render: (school) => school.displayName,
                },
                {
                  key: 'service',
                  header: '生活服務',
                  render: (school) =>
                    school.lifecycle === 'open' ? (
                      <StatusPill label="已開通" tone="success" />
                    ) : (
                      lifecycleLabel[school.lifecycle]
                    ),
                },
                {
                  key: 'manage',
                  header: '管理',
                  align: 'end',
                  width: '140px',
                  render: (school) => {
                    const setup = school.lifecycle === 'provisioned';
                    return (
                      <Button
                        variant="secondary"
                        aria-label={`${setup ? '繼續開通' : '檢視'}${school.displayName}`}
                        onClick={() =>
                          onNavigate('schools', {
                            schoolId: school.tenantId,
                            schoolLifecycle: 'all',
                            schoolQuery: '',
                          })
                        }
                      >
                        {setup ? '繼續開通' : '檢視'}
                      </Button>
                    );
                  },
                },
              ]}
              rows={schoolRows.slice(0, 8)}
              getRowKey={(school) => school.tenantId ?? school.applicationId ?? school.displayName}
              state={schoolState}
            />
          </WorkbenchCard>
        </>
      }
      side={
        <WorkbenchCard labelledBy="admin-overview-manage">
          <SectionHeading id="admin-overview-manage" title="營運管理" />
          <EntryGroup label="營運管理">
            <EntryRow
              name="管理者權限"
              icon={<CampusIcon name="profile" />}
              href={adminLoginHref('/admin')}
            />
            <EntryRow
              name="內容檢舉"
              icon={<CampusIcon name="announcements" />}
              onClick={() => onNavigate('reports', { reportState: 'open', reportId: null })}
            />
            <EntryRow
              name="操作稽核"
              icon={<CampusIcon name="import" />}
              onClick={() => onNavigate('audit')}
            />
          </EntryGroup>
        </WorkbenchCard>
      }
    />
  );
}
