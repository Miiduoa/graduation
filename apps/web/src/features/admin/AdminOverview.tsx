'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { parseReports, parseSchools, schoolModuleIds, schoolModuleLabels } from './api';
import {
  applicationStateLabel,
  isMerchantApplicationReviewable,
  parseOversightMerchants,
} from './oversightApi';
import { parseAffiliationApplications, parseSchoolApplications } from './reviewApi';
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
}: {
  context: string;
  suspended: boolean;
  onNavigate: (section: AdminSection, patch?: Partial<AdminLocation>) => void;
}) {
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
  const resources = [schools, applications, merchants, affiliations, reports];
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
  const pendingMerchants: QueueItem[] = [
    ...(merchants.value?.interest ?? [])
      .filter((row) => row.state === 'submitted')
      .map((row) => ({
        id: 'interest:' + row.id,
        title: row.brandName,
        detail: '合作意向 · ' + row.schoolName,
        state: '待審核',
        date: row.createdAt,
        open: () => onNavigate('merchants', { reviewId: 'interest:' + row.id }),
      })),
    ...(merchants.value?.applications ?? [])
      .filter((row) => isMerchantApplicationReviewable(row.state))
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
  const pendingAffiliations: QueueItem[] = (affiliations.value ?? [])
    .filter((row) => row.state === 'pending')
    .map((row) => ({
      id: row.id,
      title: row.workspaceTitle,
      detail: '課班掛靠 · ' + (schoolNames.get(row.tenantId) || row.tenantId),
      state: '待核對',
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
      items: pendingMerchants,
      open: () => onNavigate('merchants'),
    },
    {
      title: '課班掛靠',
      action: '查看掛靠申請',
      resource: affiliations,
      items: pendingAffiliations,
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
  const allSchools = () =>
    onNavigate('schools', { schoolId: null, schoolQuery: '', schoolLifecycle: 'all' });

  if (suspended) return null;
  return (
    <div className={styles.desk}>
      <div className={styles.columns}>
        <div className={styles.stack}>
          <section className={styles.card} aria-labelledby="work-queue-heading">
            <div className={styles.header}>
              <h2 id="work-queue-heading">需要處理</h2>
              <Button
                size="sm"
                variant="ghost"
                disabled={refreshing}
                onClick={() => resources.forEach((resource) => resource.reload())}
              >
                {refreshing ? '更新中…' : '更新待辦'}
              </Button>
            </div>
            {pending.length > 0 ? (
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
                  {(expanded ? pending : pending.slice(0, 4)).map((item) => (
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
                        <span className={item.state === '僅供查看' ? styles.badge : styles.warning}>
                          {item.state}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p role="status" className={styles.message}>
                {queues.some((queue) => queue.resource.loading)
                  ? '正在讀取待辦…'
                  : queues.every((queue) => queue.ready)
                    ? '目前沒有待處理的案件。'
                    : '待辦資料不完整，請重試。'}
              </p>
            )}
            {pending.length > 4 && (
              <Button
                variant="ghost"
                aria-expanded={expanded}
                aria-controls="platform-pending"
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? '收合案件' : '查看全部案件（' + pending.length + '）'}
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
