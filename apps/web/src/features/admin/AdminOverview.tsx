'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { parseReports, parseSchools, schoolModuleIds, schoolModuleLabels } from './api';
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
import type { AdminLocation, AdminSection } from './adminNav';
import { AdminResponsibilities } from './AdminResponsibilities';
import { DeskLink, DeskTime } from './ManagementDesk';
import styles from './ManagementDesk.module.css';

type QueueItem = {
  id: string;
  title: string;
  detail: string;
  state: string;
  date: string;
  open: () => void;
};

export function AdminOverview({
  context,
  suspended,
  onNavigate,
  completedView,
}: {
  context: string;
  suspended: boolean;
  onNavigate: (section: AdminSection, patch?: Partial<AdminLocation>) => void;
  completedView?: boolean;
}) {
  const [localCompleted, setLocalCompleted] = useState(false);
  const completed = completedView ?? localCompleted;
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
  const tenants = (schools.value ?? []).filter((school) => school.kind === 'tenant');
  const provisioned = tenants.filter((school) => school.lifecycle === 'provisioned');
  const visibleSchools = [
    ...provisioned,
    ...tenants.filter((school) => school.lifecycle !== 'provisioned'),
  ].slice(0, 5);
  const schoolsReady = !schools.loading && !schools.error && !!schools.value;
  const schoolNames = new Map(
    schoolsReady ? schools.value!.map((school) => [school.tenantId, school.displayName]) : [],
  );
  const pendingSchools: QueueItem[] = (applications.value ?? [])
    .filter((row) => row.state === 'pending')
    .map((row) => ({
      id: row.id,
      title: row.displayName,
      detail: '學校接入申請',
      state: '待審核',
      date: row.createdAt,
      open: () => onNavigate('school-review', { reviewId: row.id }),
    }));
  const merchantRows = (history: boolean): QueueItem[] => [
    ...(merchants.value?.interest ?? [])
      .filter((row) =>
        history ? row.state === 'approved' || row.state === 'rejected' : row.state === 'submitted',
      )
      .map((row) => ({
        id: 'interest:' + row.id,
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
  const affiliationRows = (history: boolean): QueueItem[] =>
    (affiliations.value ?? [])
      .filter((row) => (history ? row.state !== 'pending' : row.state === 'pending'))
      .map((row) => ({
        id: row.id,
        title: row.workspaceTitle,
        detail: '課班掛靠 · ' + (schoolNames.get(row.tenantId) || row.tenantId),
        state: history ? adminReviewStateLabels[row.state] : '待核對',
        date: row.createdAt,
        open: () => onNavigate('affiliation', { reviewId: row.id }),
      }));
  const pendingReports: QueueItem[] = (reports.value ?? [])
    .filter((row) => row.state === 'open')
    .map((row) => ({
      id: row.id,
      title: row.snapshot.communityName,
      detail: '社群檢舉 · ' + row.snapshot.tenantName,
      state: row.canDecide ? '待檢視' : '僅供查看',
      date: row.createdAt,
      open: () => onNavigate('reports', { reportState: 'open', reportId: row.id }),
    }));

  const queues = [
    {
      title: '學校申請',
      action: '查看學校申請',
      resource: applications,
      items: pendingSchools,
      open: () => onNavigate('school-review'),
    },
    {
      title: '店家申請',
      action: '查看店家申請',
      resource: merchants,
      items: merchantRows(false),
      open: () => onNavigate('merchants'),
    },
    {
      title: '課班掛靠',
      action: '查看掛靠申請',
      resource: affiliations,
      items: affiliationRows(false),
      open: () => onNavigate('affiliation'),
    },
    {
      title: '社群檢舉',
      action: '處理社群檢舉',
      resource: reports,
      items: pendingReports,
      open: () => onNavigate('reports', { reportState: 'open', reportId: null }),
    },
  ].map((queue) => ({
    ...queue,
    ready: !queue.resource.loading && !queue.resource.error && !!queue.resource.value,
  }));
  // A failed refresh may leave a cached value in the hook. Only current rows are actionable.
  const pending = queues
    .flatMap((queue) =>
      queue.ready ? queue.items.map((item) => ({ ...item, action: queue.action })) : [],
    )
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const historySources = [schools, merchants, affiliations, ...archives];
  const historyLoading = historySources.some((source) => source.loading);
  const missingSchoolReceipts =
    schoolsReady &&
    schools.value!.some(
      (school) => school.applicationId && school.lifecycle !== 'pending' && !school.review,
    );
  const historyFailed = historySources.some((source) => source.error) || missingSchoolReceipts;
  const visible = completed
    ? [
        ...(schoolsReady
          ? schools.value!.flatMap((school) =>
              school.review
                ? [
                    {
                      id: school.review.id,
                      title: school.displayName,
                      detail: '學校接入申請',
                      state: adminReviewStateLabels[school.review.result],
                      date: school.review.submittedAt,
                      action: '查看學校審核結果',
                      open: () =>
                        onNavigate('school-review', { reviewId: 'result:' + school.review!.id }),
                    },
                  ]
                : [],
            )
          : []),
        ...(!merchants.loading && !merchants.error
          ? merchantRows(true).map((item) => ({ ...item, action: '查看店家結果' }))
          : []),
        ...(!affiliations.loading && !affiliations.error
          ? affiliationRows(true).map((item) => ({ ...item, action: '查看掛靠結果' }))
          : []),
        ...archives.flatMap((source) =>
          source.loading || source.error
            ? []
            : (source.value ?? [])
                .filter((row) => row.state === (source === hidden ? 'hidden' : 'dismissed'))
                .map((row) => ({
                  id: row.id,
                  title: row.snapshot.communityName,
                  action: '查看檢舉結果',
                  detail: '社群檢舉 · ' + row.snapshot.tenantName,
                  state: row.state === 'hidden' ? '已隱藏貼文' : '已駁回',
                  date: row.createdAt,
                  open: () => onNavigate('reports', { reportState: row.state, reportId: row.id }),
                })),
        ),
      ].sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    : pending;
  const allSchools = () =>
    onNavigate('schools', { schoolId: null, schoolQuery: '', schoolLifecycle: 'all' });

  if (suspended) return null;
  return (
    <div className={styles.desk}>
      <div className={styles.columns}>
        <div className={styles.stack}>
          <section className={styles.card} aria-labelledby="work-queue-heading">
            <div className={styles.header}>
              <h2 id="work-queue-heading">{completed ? '已完成的審核' : '需要處理'}</h2>
              <Button
                size="sm"
                variant="ghost"
                disabled={refreshing}
                onClick={() => resources.forEach((resource) => resource.reload())}
              >
                {refreshing ? '更新中…' : completed ? '更新案件' : '更新待辦'}
              </Button>
            </div>
            <div role="group" aria-label="審核工作台" className={styles.header}>
              <div>
                <Button
                  aria-pressed={!completed}
                  variant={completed ? 'ghost' : 'primary'}
                  onClick={() => changeView(false)}
                >
                  待處理
                </Button>
                <Button
                  aria-pressed={completed}
                  variant={completed ? 'primary' : 'ghost'}
                  onClick={() => changeView(true)}
                >
                  已完成
                </Button>
              </div>
              {completed && (
                <Button
                  variant="ghost"
                  onClick={() =>
                    onNavigate('audit', { auditQuery: '', auditTenantId: '', auditSchoolName: '' })
                  }
                >
                  查閱操作紀錄
                </Button>
              )}
            </div>
            {completed && historyFailed && (
              <p role="alert" className={styles.error}>
                部分審核結果讀取失敗，請更新案件。
              </p>
            )}
            {completed && historyLoading && <p role="status">正在讀取審核結果…</p>}
            {visible.length > 0 ? (
              <table
                className={styles.table}
                aria-labelledby="work-queue-heading"
                id="platform-pending"
              >
                <thead>
                  <tr>
                    <th scope="col">案件</th>
                    <th scope="col">範圍</th>
                    <th scope="col">送件時間</th>
                    <th scope="col">狀態</th>
                  </tr>
                </thead>
                <tbody>
                  {(expanded ? visible : visible.slice(0, 4)).map((item) => (
                    <tr key={item.action + item.id}>
                      <th scope="row">
                        <button
                          type="button"
                          onClick={item.open}
                          aria-label={item.action + '：' + item.title}
                        >
                          {item.title}
                        </button>
                      </th>
                      <td>{item.detail}</td>
                      <td>
                        <DeskTime value={item.date} />
                      </td>
                      <td>
                        <span
                          className={
                            completed || item.state === '僅供查看' ? styles.badge : styles.warning
                          }
                        >
                          {item.state}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : completed ? (
              !historyFailed &&
              !historyLoading && (
                <p role="status" className={styles.message}>
                  目前沒有已完成的案件。
                </p>
              )
            ) : (
              <p role="status" className={styles.message}>
                {queues.some((queue) => queue.resource.loading)
                  ? '正在讀取待辦…'
                  : queues.every((queue) => queue.ready)
                    ? '目前沒有待處理的案件。'
                    : '待辦資料不完整，請重試。'}
              </p>
            )}
            {visible.length > 4 && (
              <Button
                variant="ghost"
                aria-expanded={expanded}
                aria-controls="platform-pending"
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? '收合案件' : '查看全部案件（' + visible.length + '）'}
              </Button>
            )}
          </section>

          <section className={styles.card} aria-labelledby="school-setup-heading">
            <div className={styles.header}>
              <h2 id="school-setup-heading">學校服務</h2>
              <div>
                <Button size="sm" variant="ghost" onClick={allSchools}>
                  所有學校
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onNavigate('schools', { schoolId: null, schoolsCreate: true })}
                >
                  新增學校
                </Button>
              </div>
            </div>
            {schools.loading && <p role="status">正在讀取學校開通狀態…</p>}
            {schools.error && (
              <div>
                <p role="alert" className={styles.error}>
                  {schools.error}
                </p>
                <Button onClick={schools.reload}>重試學校狀態</Button>
              </div>
            )}
            {schoolsReady && !visibleSchools.length && (
              <p className={styles.message}>目前沒有已建檔的學校。</p>
            )}
            {schoolsReady && visibleSchools.length > 0 && (
              <table className={styles.table} aria-labelledby="school-setup-heading">
                <thead>
                  <tr>
                    <th scope="col">學校</th>
                    <th scope="col">開通狀態</th>
                    <th scope="col">服務設定</th>
                    <th scope="col">管理</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleSchools.map((school) => {
                    const provision = school.lifecycle === 'provisioned';
                    const services = schoolModuleIds
                      .filter((id) => school.modules[id])
                      .map((id) => schoolModuleLabels[id]);
                    return (
                      <tr key={school.tenantId}>
                        <th scope="row">{school.displayName}</th>
                        <td>
                          <span
                            className={school.lifecycle === 'open' ? styles.badge : styles.warning}
                          >
                            {school.lifecycle === 'open'
                              ? '已開通'
                              : provision
                                ? '待開通'
                                : school.lifecycle === 'suspended'
                                  ? '已關閉'
                                  : '待確認'}
                          </span>
                        </td>
                        <td>{services.join('、') || '未啟用'}</td>
                        <td>
                          <button
                            type="button"
                            aria-label={(provision ? '繼續開通' : '管理') + school.displayName}
                            onClick={() =>
                              onNavigate('schools', {
                                schoolId: school.tenantId,
                                schoolLifecycle: 'all',
                                schoolQuery: '',
                              })
                            }
                          >
                            {provision ? '繼續開通' : '檢視'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {schoolsReady && provisioned.length > 5 && (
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
                還有 {provisioned.length - 5} 所，查看全部待開通學校
              </Button>
            )}
          </section>
          <AdminResponsibilities onNavigate={onNavigate} />
        </div>

        <aside className={styles.stack} aria-label="平台工作">
          <section
            className={styles.card}
            id="platform-review"
            tabIndex={-1}
            aria-labelledby="review-heading"
          >
            <h2 id="review-heading">審核佇列</h2>
            <div className={styles.links}>
              {queues.map((queue) => (
                <section key={queue.title} aria-label={queue.title}>
                  <button
                    type="button"
                    className={styles.link}
                    aria-label={queue.action}
                    onClick={queue.open}
                  >
                    <span>{queue.title}</span>
                    <strong
                      aria-label={queue.ready ? queue.items.length + ' 件待處理' : '件數尚未確認'}
                      className={queue.ready && queue.items.length ? styles.warning : styles.badge}
                    >
                      {queue.ready ? queue.items.length : '—'}
                    </strong>
                  </button>
                  {queue.resource.error && (
                    <>
                      <p role="alert" className={styles.error}>
                        {queue.resource.error}
                      </p>
                      <Button onClick={queue.resource.reload}>重試{queue.title}</Button>
                    </>
                  )}
                </section>
              ))}
            </div>
            {reports.value && !reports.loading && !reports.error && reports.value.length >= 50 && (
              <p className={styles.message}>檢舉僅列出最近 50 件。</p>
            )}
          </section>

          <nav className={styles.card} aria-labelledby="operations-heading">
            <h2 id="operations-heading">營運管理</h2>
            <div className={styles.links}>
              <DeskLink icon="people" onClick={allSchools}>
                學校與成員
              </DeskLink>
              <DeskLink icon="cafeteria" onClick={() => onNavigate('merchant-directory')}>
                店家管理
              </DeskLink>
              <DeskLink icon="announcements" onClick={() => onNavigate('boards')}>
                公開看板管理
              </DeskLink>
              <DeskLink
                icon="orders"
                onClick={() =>
                  onNavigate('audit', { auditQuery: '', auditTenantId: '', auditSchoolName: '' })
                }
              >
                操作稽核
              </DeskLink>
            </div>
          </nav>
        </aside>
      </div>
    </div>
  );
}
