'use client';

import { useState, type ReactNode } from 'react';
import { CampusIcon } from '@/components/CampusIcon';
import { Button } from '@/components/ui/Button';
import { DataTable, type DataTableProps, type DataTableState } from '@/components/ui/DataTable';
import { EntryGroup, EntryRow } from '@/components/ui/EntryRow';
import { SectionHeading } from '@/components/ui/Headings';
import { StatusPill } from '@/components/ui/StatusPill';
import { WorkbenchCard, WorkbenchColumns } from '@/features/workbench/Workbench';
import {
  parseReports,
  parseSchools,
  schoolModuleIds,
  schoolModuleLabels,
  type AdminSchool,
} from './api';
import {
  applicationStateLabel,
  interestStateLabel,
  isMerchantApplicationReviewable,
  parseOversightMerchants,
} from './oversightApi';
import {
  adminReviewStateLabels,
  parseAffiliationApplications,
  parseSchoolApplications,
} from './reviewApi';
import { useAdminResource } from './hooks';
import { useOpsCapabilities } from './capabilities';
import type { AdminLocation, AdminSection } from './adminNav';
import { DeskTime } from './ManagementDesk';
import styles from './Admin.module.css';

type CaseRow = {
  id: string;
  /** Spoken action, e.g. 查看學校申請. */
  action: string;
  title: string;
  /** 案件 type and scope, e.g. 社群檢舉 · 青禾大學. */
  detail: string;
  state: string;
  date: string;
  open: () => void;
};

type QueueResource = {
  value?: unknown;
  loading: boolean;
  error?: string;
  reload: () => void;
};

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

const CASE_LIMIT = 4;
const SCHOOL_LIMIT = 5;

function OverviewTable<Row>(props: DataTableProps<Row>) {
  const ready = !props.state || props.state.kind === 'ready';
  return (
    <div
      className={styles.overviewTableScroll}
      role="region"
      aria-label={`${props.caption}表格`}
      tabIndex={ready ? 0 : undefined}
      data-ready={ready}
    >
      <DataTable {...props} className={styles.overviewTable} />
    </div>
  );
}

export function AdminOverview({
  context,
  suspended,
  onNavigate,
  completedView,
}: {
  context: string;
  suspended: boolean;
  onNavigate: (section: AdminSection, patch?: Partial<AdminLocation>) => void;
  /** 已完成 view, when the location owns it; otherwise the overview keeps it locally. */
  completedView?: boolean;
}) {
  const [localCompleted, setLocalCompleted] = useState(false);
  const completed = completedView ?? localCompleted;
  const capabilities = useOpsCapabilities();
  const [expanded, setExpanded] = useState(false);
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
  const hidden = useAdminResource(
    'reports?state=hidden',
    context,
    parseReports,
    completed && !suspended,
  );
  const dismissed = useAdminResource(
    'reports?state=dismissed',
    context,
    parseReports,
    completed && !suspended,
  );
  const archives = [hidden, dismissed];
  const resources = [
    schools,
    applications,
    merchants,
    affiliations,
    reports,
    ...(completed ? archives : []),
  ];
  function changeView(next: boolean) {
    if (completed === next) return;
    setExpanded(false);
    if (next) archives.forEach((resource) => resource.reload());
    if (completedView === undefined) setLocalCompleted(next);
    else onNavigate('overview', { overviewCompleted: next });
  }
  const refreshing = resources.some((resource) => resource.loading);
  const schoolsReady = !schools.loading && !schools.error && !!schools.value;
  const schoolNames = new Map(
    schoolsReady ? schools.value!.map((school) => [school.tenantId, school.displayName]) : [],
  );

  const pendingSchools: CaseRow[] = (applications.value ?? [])
    .filter((row) => row.state === 'pending')
    .map((row) => ({
      id: row.id,
      action: '查看學校申請',
      title: row.displayName,
      detail: '學校接入申請',
      state: '待審核',
      date: row.createdAt,
      open: () => onNavigate('school-review', { reviewId: row.id }),
    }));
  const merchantRows = (history: boolean, action: string): CaseRow[] => [
    ...(merchants.value?.interest ?? [])
      .filter((row) =>
        history ? row.state === 'approved' || row.state === 'rejected' : row.state === 'submitted',
      )
      .map((row) => ({
        id: 'interest:' + row.id,
        action,
        title: row.brandName,
        detail: '合作意向 · ' + row.schoolName,
        state: interestStateLabel(row.state),
        date: row.createdAt,
        open: () => onNavigate('merchants', { reviewId: 'interest:' + row.id }),
      })),
    ...(merchants.value?.applications ?? [])
      .filter((row) =>
        history
          ? row.state === 'approved' || row.state === 'rejected'
          : isMerchantApplicationReviewable(row.state),
      )
      .map((row) => ({
        id: 'application:' + row.tenantId + ':' + row.applicationId,
        action,
        title: row.brandName + '／' + row.locationName,
        detail: '進駐申請 · ' + row.tenantName,
        state: applicationStateLabel(row.state).label,
        date: row.submittedAt,
        open: () =>
          onNavigate('merchants', {
            reviewId: 'application:' + row.tenantId + ':' + row.applicationId,
          }),
      })),
  ];
  const affiliationRows = (history: boolean, action: string): CaseRow[] =>
    (affiliations.value ?? [])
      .filter((row) => (history ? row.state !== 'pending' : row.state === 'pending'))
      .map((row) => ({
        id: row.id,
        action,
        title: row.workspaceTitle,
        detail: '課班掛靠 · ' + (schoolNames.get(row.tenantId) || row.tenantId),
        state: history ? adminReviewStateLabels[row.state] : '待核對',
        date: row.createdAt,
        open: () => onNavigate('affiliation', { reviewId: row.id }),
      }));
  const pendingReports: CaseRow[] = (reports.value ?? [])
    .filter((row) => row.state === 'open')
    .map((row) => ({
      id: row.id,
      action: '處理社群檢舉',
      title: row.snapshot.communityName,
      detail: '社群檢舉 · ' + row.snapshot.tenantName,
      state: row.canDecide ? '待檢視' : '僅供查看',
      date: row.createdAt,
      open: () => onNavigate('reports', { reportState: 'open', reportId: row.id }),
    }));

  const queues = [
    { title: '學校申請', resource: applications as QueueResource, items: pendingSchools },
    {
      title: '店家申請',
      resource: merchants as QueueResource,
      items: merchantRows(false, '查看店家申請'),
    },
    {
      title: '課班掛靠',
      resource: affiliations as QueueResource,
      items: affiliationRows(false, '查看掛靠申請'),
    },
    { title: '社群檢舉', resource: reports as QueueResource, items: pendingReports },
  ].map((queue) => ({
    ...queue,
    ready: !queue.resource.loading && !queue.resource.error && !!queue.resource.value,
  }));
  // A failed refresh may leave a cached value in the hook. Only current rows are actionable.
  const pending = queues
    .flatMap((queue) => (queue.ready ? queue.items : []))
    .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
  const failed = queues.filter((queue) => queue.resource.error);
  const pendingLoading = queues.some((queue) => queue.resource.loading);

  const historySources = [schools, merchants, affiliations, ...archives];
  const historyLoading = historySources.some((source) => source.loading);
  const missingSchoolReceipts =
    schoolsReady &&
    schools.value!.some(
      (school) => school.applicationId && school.lifecycle !== 'pending' && !school.review,
    );
  const historyFailed = historySources.some((source) => source.error) || missingSchoolReceipts;
  const history: CaseRow[] = completed
    ? [
        ...(schoolsReady
          ? schools.value!.flatMap((school) =>
              school.review
                ? [
                    {
                      id: school.review.id,
                      action: '查看學校審核結果',
                      title: school.displayName,
                      detail: '學校接入申請',
                      state: adminReviewStateLabels[school.review.result],
                      date: school.review.submittedAt,
                      open: () =>
                        onNavigate('school-review', { reviewId: 'result:' + school.review!.id }),
                    },
                  ]
                : [],
            )
          : []),
        ...(!merchants.loading && !merchants.error ? merchantRows(true, '查看店家結果') : []),
        ...(!affiliations.loading && !affiliations.error
          ? affiliationRows(true, '查看掛靠結果')
          : []),
        ...archives.flatMap((source) =>
          source.loading || source.error
            ? []
            : (source.value ?? [])
                .filter((row) => row.state === (source === hidden ? 'hidden' : 'dismissed'))
                .map((row) => ({
                  id: row.id,
                  action: '查看檢舉結果',
                  title: row.snapshot.communityName,
                  detail: '社群檢舉 · ' + row.snapshot.tenantName,
                  state: row.state === 'hidden' ? '已隱藏貼文' : '已駁回',
                  date: row.createdAt,
                  open: () => onNavigate('reports', { reportState: row.state, reportId: row.id }),
                })),
        ),
      ].sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))
    : [];
  const visible = completed ? history : pending;
  const caseTitle = completed ? '已完成的審核' : '需要處理';
  const caseState: DataTableState =
    visible.length > 0
      ? { kind: 'ready' }
      : completed
        ? historyLoading
          ? { kind: 'loading', label: '正在讀取審核結果…' }
          : { kind: 'empty', title: '目前沒有已完成的案件。' }
        : pendingLoading
          ? { kind: 'loading', label: '正在讀取待處理案件…' }
          : { kind: 'empty', title: '目前沒有需要處理的案件' };
  // With a source unread and nothing else to show, an empty table would read as "nothing to do".
  const hideEmptyCases =
    visible.length === 0 &&
    (completed ? historyFailed && !historyLoading : !pendingLoading && failed.length > 0);

  // Applications are not schools yet; only tenants have services to manage.
  const tenants = schoolsReady ? schools.value!.filter((school) => school.kind === 'tenant') : [];
  const provisioned = tenants.filter((school) => school.lifecycle === 'provisioned');
  const schoolRows = [
    ...provisioned,
    ...tenants.filter((school) => school.lifecycle !== 'provisioned'),
  ];
  const schoolState: DataTableState = schools.loading
    ? { kind: 'loading', label: '正在讀取學校…' }
    : schools.error
      ? { kind: 'error', title: '學校清單暫時讀不到', onRetry: schools.reload }
      : schoolRows.length === 0
        ? { kind: 'empty', title: '目前沒有已建檔的學校' }
        : { kind: 'ready' };
  const allSchools = () =>
    onNavigate('schools', { schoolId: null, schoolQuery: '', schoolLifecycle: 'all' });
  const openAudit = () =>
    onNavigate('audit', { auditQuery: '', auditTenantId: '', auditSchoolName: '' });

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

  // While the session is being checked, nothing from a previous session stays on screen.
  if (suspended) return null;
  return (
    <WorkbenchColumns
      main={
        <>
          <WorkbenchCard labelledBy="admin-overview-cases">
            <SectionHeading
              id="admin-overview-cases"
              title={caseTitle}
              trailing={
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={'重新讀取' + caseTitle}
                  disabled={refreshing}
                  onClick={() => resources.forEach((resource) => resource.reload())}
                >
                  {refreshing ? '讀取中…' : '重新讀取'}
                </Button>
              }
            />
            <div role="group" aria-label="審核工作台" className={styles.toolbar}>
              <div className={styles.actions}>
                <Button
                  size="sm"
                  aria-pressed={!completed}
                  variant={completed ? 'ghost' : 'primary'}
                  onClick={() => changeView(false)}
                >
                  待處理
                </Button>
                <Button
                  size="sm"
                  aria-pressed={completed}
                  variant={completed ? 'primary' : 'ghost'}
                  onClick={() => changeView(true)}
                >
                  已完成
                </Button>
              </div>
              {completed ? (
                <Button variant="ghost" size="sm" onClick={openAudit}>
                  查閱操作紀錄
                </Button>
              ) : null}
            </div>
            {!completed
              ? failed.map((queue) => (
                  <QueueFailure key={queue.title} title={queue.title} resource={queue.resource} />
                ))
              : null}
            {completed && historyFailed ? (
              <p role="alert" className={styles.queueFailure}>
                部分審核結果讀取失敗，請重新讀取。
              </p>
            ) : null}
            {hideEmptyCases ? null : (
              <OverviewTable<CaseRow>
                caption={caseTitle}
                columns={[
                  { key: 'case', header: '案件', rowHeader: true, render: caseCell },
                  { key: 'scope', header: '範圍', render: (row) => row.detail },
                  {
                    key: 'date',
                    header: '送件時間',
                    render: (row) => <DeskTime value={row.date} />,
                  },
                  {
                    key: 'status',
                    header: '狀態',
                    render: (row) => (
                      <StatusPill
                        label={row.state}
                        tone={completed || row.state === '僅供查看' ? 'neutral' : 'warning'}
                      />
                    ),
                  },
                ]}
                rows={expanded ? visible : visible.slice(0, CASE_LIMIT)}
                getRowKey={(row) => row.action + row.id}
                onRowClick={(row) => row.open()}
                state={caseState}
              />
            )}
            {visible.length > CASE_LIMIT ? (
              <Button
                variant="ghost"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? '收合案件' : '查看全部案件'}
              </Button>
            ) : null}
            {!completed &&
            reports.value &&
            !reports.loading &&
            !reports.error &&
            reports.value.length >= 50 ? (
              <p className={styles.muted}>檢舉僅列出最近 50 件。</p>
            ) : null}
          </WorkbenchCard>
          <WorkbenchCard labelledBy="admin-overview-schools">
            <div className={styles.toolbar}>
              <SectionHeading
                id="admin-overview-schools"
                title="學校服務"
                action={{ label: '所有學校', onClick: allSchools }}
                actionAriaLabel="所有學校"
              />
              <Button
                variant="secondary"
                onClick={() => onNavigate('schools', { schoolId: null, schoolsCreate: true })}
              >
                新增學校
              </Button>
            </div>
            <OverviewTable<AdminSchool>
              caption="學校服務"
              columns={[
                {
                  key: 'school',
                  header: '學校',
                  rowHeader: true,
                  render: (school) => school.displayName,
                },
                {
                  key: 'lifecycle',
                  header: '生活服務',
                  render: (school) =>
                    school.lifecycle === 'open' ? (
                      <StatusPill label="已開通" tone="success" />
                    ) : (
                      lifecycleLabel[school.lifecycle]
                    ),
                },
                {
                  key: 'modules',
                  header: '服務設定',
                  render: (school) =>
                    schoolModuleIds
                      .filter((id) => school.modules[id])
                      .map((id) => schoolModuleLabels[id])
                      .join('、') || '未啟用',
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
              rows={schoolRows.slice(0, SCHOOL_LIMIT)}
              getRowKey={(school) => school.tenantId ?? school.applicationId ?? school.displayName}
              state={schoolState}
            />
            {provisioned.length > SCHOOL_LIMIT ? (
              <Button
                variant="ghost"
                onClick={() =>
                  onNavigate('schools', {
                    schoolLifecycle: 'provisioned',
                    schoolId: null,
                    schoolQuery: '',
                  })
                }
              >
                查看全部待開通學校
              </Button>
            ) : null}
          </WorkbenchCard>
        </>
      }
      side={
        <WorkbenchCard labelledBy="admin-overview-manage">
          <SectionHeading id="admin-overview-manage" title="營運管理" />
          <EntryGroup label="營運管理">
            <EntryRow name="學校與成員" icon={<CampusIcon name="people" />} onClick={allSchools} />
            <EntryRow
              name="店家管理"
              icon={<CampusIcon name="cafeteria" />}
              onClick={() => onNavigate('merchant-directory')}
            />
            <EntryRow
              name="公開看板管理"
              icon={<CampusIcon name="announcements" />}
              onClick={() => onNavigate('boards')}
            />
            <EntryRow
              name="內容檢舉"
              icon={<CampusIcon name="announcements" />}
              onClick={() => onNavigate('reports', { reportState: 'open', reportId: null })}
            />
            <EntryRow
              name="失物"
              icon={<CampusIcon name="support" />}
              onClick={() => onNavigate('lost-found')}
            />
            <EntryRow
              name="社團"
              icon={<CampusIcon name="people" />}
              onClick={() => onNavigate('clubs')}
            />
            <EntryRow
              name="活動"
              icon={<CampusIcon name="announcements" />}
              onClick={() => onNavigate('events')}
            />
            <EntryRow
              name="學校資料來源"
              icon={<CampusIcon name="import" />}
              onClick={() => onNavigate('data-sources')}
            />
            <EntryRow
              name="校園公告"
              icon={<CampusIcon name="announcements" />}
              onClick={() => onNavigate('campus-announcements')}
            />
            <EntryRow
              name="課程認證"
              icon={<CampusIcon name="course" />}
              onClick={() => onNavigate('course-verifications')}
            />
            {capabilities.has('account-lookup') && (
              <EntryRow
                name="帳號"
                icon={<CampusIcon name="profile" />}
                onClick={() => onNavigate('accounts')}
              />
            )}
            {capabilities.has('platform-operators') && (
              <EntryRow
                name="平台管理員"
                icon={<CampusIcon name="settings" />}
                onClick={() => onNavigate('operators')}
              />
            )}
            <EntryRow name="操作稽核" icon={<CampusIcon name="import" />} onClick={openAudit} />
          </EntryGroup>
        </WorkbenchCard>
      }
    />
  );
}
