'use client';

import { Button } from '@/components/ui/Button';
import { parseSchools } from './api';
import { useAdminResource } from './hooks';
import { DeskTime } from './ManagementDesk';
import { adminReviewStateLabels } from './reviewApi';
import styles from './Admin.module.css';

export function AdminSchoolReviewResult({
  applicationId,
  context,
  suspended,
  onBack,
  onManageSchool,
}: {
  applicationId: string;
  context: string;
  suspended: boolean;
  onBack: () => void;
  onManageSchool: (schoolId: string) => void;
}) {
  const resource = useAdminResource('schools', context, parseSchools, !suspended);
  if (suspended) return <p role="status">正在確認管理權限…</p>;
  const school =
    !resource.loading && !resource.error
      ? resource.value?.find((row) => row.review?.id === applicationId)
      : undefined;
  const review = school?.review;

  return (
    <section className={styles.panel} aria-labelledby="school-review-result">
      <div className={styles.stack}>
        <div className={styles.reviewHeading}>
          <h2 id="school-review-result">學校申請審核結果</h2>
          <Button disabled={resource.loading} onClick={resource.reload}>
            更新結果
          </Button>
        </div>
        {resource.loading && <p role="status">正在讀取審核結果…</p>}
        {resource.error && (
          <p role="alert" className={styles.error}>
            {resource.error}
          </p>
        )}
        {!resource.loading && !resource.error && !review && (
          <p role="status">目前查不到這筆申請的審核結果。</p>
        )}
        {school && review && (
          <article className={styles.item} aria-label={school.displayName + '的審核結果'}>
            <h3>{school.displayName}</h3>
            <dl className={styles.facts}>
              <div>
                <dt>審核結果</dt>
                <dd>{adminReviewStateLabels[review.result]}</dd>
              </div>
              <div>
                <dt>申請編號</dt>
                <dd>{review.id}</dd>
              </div>
              {school.emailDomain && (
                <div>
                  <dt>信箱網域</dt>
                  <dd>{school.emailDomain}</dd>
                </div>
              )}
              {review.contactName && (
                <div>
                  <dt>聯絡人</dt>
                  <dd>{review.contactName}</dd>
                </div>
              )}
              {review.contactEmail && (
                <div>
                  <dt>聯絡信箱</dt>
                  <dd>{review.contactEmail}</dd>
                </div>
              )}
              {review.justification && (
                <div>
                  <dt>申請說明</dt>
                  <dd>{review.justification}</dd>
                </div>
              )}
              <div>
                <dt>送件時間</dt>
                <dd>
                  <DeskTime value={review.submittedAt} />
                </dd>
              </div>
              <div>
                <dt>審核時間</dt>
                <dd>
                  <DeskTime value={review.decidedAt} />
                </dd>
              </div>
            </dl>
            {school.tenantId && (
              <Button onClick={() => onManageSchool(school.tenantId!)}>查看學校資料</Button>
            )}
          </article>
        )}
        <Button onClick={onBack}>返回已完成的審核</Button>
      </div>
    </section>
  );
}
