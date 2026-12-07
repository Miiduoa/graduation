'use client';

import { Button } from '@/components/ui/Button';
import { parseReports, parseSchools } from './api';
import { isMerchantApplicationReviewable, parseOversightMerchants } from './oversightApi';
import { parseAffiliationApplications, parseSchoolApplications } from './reviewApi';
import { useAdminResource } from './hooks';
import type { AdminLocation, AdminSection } from './adminNav';
import { AdminResponsibilities } from './AdminResponsibilities';
import styles from './Admin.module.css';
import { StatusView } from '@/components/ui/StatusView';

type QueueItem = {
  id: string;
  title: string;
  detail: string;
  date?: string;
  open: () => void;
};

type QueueResource = {
  value?: unknown;
  loading: boolean;
  error?: string;
  reload: () => void;
};

function TaskQueue({
  id,
  title,
  action,
  empty,
  resource,
  items,
  limit,
  onOpen,
}: {
  id: string;
  title: string;
  action: string;
  empty: string;
  resource: QueueResource;
  items: QueueItem[];
  limit?: string;
  onOpen: () => void;
}) {
  const ready = !resource.loading && !resource.error && resource.value !== undefined;
  return (
    <section className={styles.taskQueue} aria-labelledby={`queue-${id}`}>
      <div className={styles.queueHeading}>
        <h3 id={`queue-${id}`}>{title}</h3>
        <span
          className={styles.queueCount}
          aria-label={ready ? `${items.length} 件待處理` : '件數尚未確認'}
        >
          {ready ? items.length : '—'}
        </span>
      </div>
      {resource.loading ? (
        <p role="status" className={styles.queueMessage}>
          正在讀取{title}…
        </p>
      ) : null}
      {resource.error ? (
        <div className={styles.queueFailure}>
          <p role="alert">{resource.error}</p>
          <Button onClick={resource.reload}>重試{title}</Button>
        </div>
      ) : null}
      {ready && items.length === 0 ? <p className={styles.queueMessage}>{empty}</p> : null}
      {ready && items.length > 0 ? (
        <ul className={styles.queueRows}>
          {items.slice(0, 2).map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={styles.queueRow}
                onClick={item.open}
                aria-label={`${action}：${item.title}`}
              >
                <span className={styles.queueRowBody}>
                  <strong>{item.title}</strong>
                  <span>{item.detail}</span>
                  {item.date ? (
                    <time dateTime={item.date}>
                      {new Date(item.date).toLocaleDateString('zh-TW', {
                        timeZone: 'Asia/Taipei',
                        month: 'numeric',
                        day: 'numeric',
                      })}{' '}
                      送件
                    </time>
                  ) : null}
                </span>
                <span aria-hidden="true" className={styles.queueArrow}>
                  →
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className={styles.queueFooter}>
        {limit && <span>{limit}</span>}
        {ready && items.length > 2 && <span>還有 {items.length - 2} 件</span>}
        <button type="button" className={styles.linkButton} onClick={onOpen}>
          {action}
        </button>
      </div>
    </section>
  );
}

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
  const resources = [schools, applications, merchants, affiliations, reports];
  const refreshing = resources.some((resource) => resource.loading);
  const provisioned = schools.value?.filter((school) => school.lifecycle === 'provisioned') ?? [];
  const schoolsReady = !schools.loading && !schools.error && !!schools.value;
  const schoolNames = new Map(
    schoolsReady ? schools.value!.map((school) => [school.tenantId, school.displayName]) : [],
  );
  const pendingSchools: QueueItem[] = (applications.value ?? [])
    .filter((row) => row.state === 'pending')
    .map((row) => ({
      id: row.id,
      title: row.displayName,
      detail: row.contactName + ' · ' + row.proposedEmailDomain,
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
        date: row.createdAt,
        open: () => onNavigate('merchants', { reviewId: 'interest:' + row.id }),
      })),
    ...(merchants.value?.applications ?? [])
      .filter((row) => isMerchantApplicationReviewable(row.state))
      .map((row) => ({
        id: 'application:' + row.tenantId + ':' + row.applicationId,
        title: row.brandName + '／' + row.locationName,
        detail: '進駐申請 · ' + row.tenantName,
        date: row.submittedAt,
        open: () =>
          onNavigate('merchants', {
            reviewId: 'application:' + row.tenantId + ':' + row.applicationId,
          }),
      })),
  ].sort((left, right) => Date.parse(left.date) - Date.parse(right.date));
  const pendingAffiliations: QueueItem[] = (affiliations.value ?? [])
    .filter((row) => row.state === 'pending')
    .map((row) => ({
      id: row.id,
      title: row.workspaceTitle,
      detail: schoolNames.get(row.tenantId) || '目標學校：' + row.tenantId,
      date: row.createdAt,
      open: () => onNavigate('affiliation', { reviewId: row.id }),
    }));
  const pendingReports: QueueItem[] = (reports.value ?? []).map((row) => ({
    id: row.id,
    title: row.snapshot.communityName,
    detail: row.snapshot.tenantName + ' · ' + (row.detail || '查看檢舉原因與內容'),
    date: row.createdAt,
    open: () => onNavigate('reports', { reportState: 'open', reportId: row.id }),
  }));

  return (
    <div className={styles.stack}>
      <div className={styles.toolbar}>
        <h2 className={styles.overviewHeading}>需要處理的工作</h2>
        <Button
          disabled={refreshing}
          onClick={() => resources.forEach((resource) => resource.reload())}
        >
          {refreshing ? '更新中…' : '更新待辦'}
        </Button>
      </div>
      <div className={styles.reviewQueueGrid}>
        <TaskQueue
          id="schools"
          title="學校申請"
          action="查看學校申請"
          empty="目前沒有待審核的學校申請。"
          resource={applications}
          items={pendingSchools}
          onOpen={() => onNavigate('school-review')}
        />
        <TaskQueue
          id="merchants"
          title="店家申請"
          action="查看店家申請"
          empty="目前沒有待審核的店家申請。"
          resource={merchants}
          items={pendingMerchants}
          onOpen={() => onNavigate('merchants')}
        />
        <TaskQueue
          id="affiliation"
          title="課班掛靠"
          action="查看掛靠申請"
          empty="目前沒有待審核的掛靠申請。"
          resource={affiliations}
          items={pendingAffiliations}
          onOpen={() => onNavigate('affiliation')}
        />
        <TaskQueue
          id="reports"
          title="社群檢舉"
          action="處理社群檢舉"
          empty="目前沒有待處理的社群檢舉。"
          resource={reports}
          items={pendingReports}
          limit="最多顯示最近 50 件"
          onOpen={() => onNavigate('reports', { reportState: 'open', reportId: null })}
        />
      </div>
      <section className={styles.panel} aria-labelledby="school-setup-heading">
        <div className={styles.stack}>
          <div className={styles.toolbar}>
            <div className={styles.sectionIntro}>
              <h2 id="school-setup-heading">還沒開通的學校</h2>
              <p className={styles.muted}>
                學校資料已建立，但學生還看不到。指派學校管理員之後就能開通。
              </p>
            </div>
            <div className={styles.actions}>
              <Button
                size="sm"
                onClick={() =>
                  onNavigate('schools', { schoolId: null, schoolQuery: '', schoolLifecycle: 'all' })
                }
              >
                所有學校
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => onNavigate('schools', { schoolId: null, schoolsCreate: true })}
              >
                新增學校
              </Button>
            </div>
          </div>
          {schools.loading ? (
            <StatusView kind="loading" size="inline" title="正在讀取學校開通狀態…" />
          ) : null}
          {schools.error ? (
            <div className={styles.queueFailure}>
              <p role="alert">{schools.error}</p>
              <Button onClick={schools.reload}>重試學校狀態</Button>
            </div>
          ) : null}
          {schoolsReady && provisioned.length === 0 ? (
            <p className={styles.muted}>沒有等待開通的學校。</p>
          ) : null}
          {schoolsReady && provisioned.length > 0 ? (
            <ul className={styles.setupSchools}>
              {provisioned.slice(0, 5).map((school) => (
                <li key={school.tenantId}>
                  <div>
                    <strong>{school.displayName}</strong>
                    <span className={styles.muted}>
                      {school.peopleCount > 0
                        ? `已有 ${school.peopleCount} 位校方人員`
                        : '還沒有學校管理員'}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    aria-label={`繼續開通${school.displayName}`}
                    onClick={() =>
                      onNavigate('schools', {
                        schoolId: school.tenantId,
                        schoolLifecycle: 'all',
                        schoolQuery: '',
                      })
                    }
                  >
                    繼續開通
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {schoolsReady && provisioned.length > 5 ? (
            <button
              type="button"
              className={styles.linkButton}
              onClick={() =>
                onNavigate('schools', {
                  schoolLifecycle: 'provisioned',
                  schoolId: null,
                  schoolQuery: '',
                })
              }
            >
              還有 {provisioned.length - 5} 所，查看全部待開通學校
            </button>
          ) : null}
        </div>
      </section>
      <AdminResponsibilities onNavigate={onNavigate} />
    </div>
  );
}
