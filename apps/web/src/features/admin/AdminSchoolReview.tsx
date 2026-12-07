'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ReviewControls, type ReviewDecision } from '@/features/platform/ReviewControls';
import { adminError } from './api';
import { useAdminMutation, useAdminResource } from './hooks';
import {
  parseSchoolApplication,
  parseSchoolApplications,
  type AdminSchoolApplication,
} from './reviewApi';
import styles from './Admin.module.css';

function parsePending(value: unknown): AdminSchoolApplication[] {
  return parseSchoolApplications(value).filter((application) => application.state === 'pending');
}

/**
 * Applications from schools that asked to join. Approving creates the school;
 * everything after that (administrator, services, opening) happens on the
 * school's own page, so this screen never grows a second way to open a school.
 */
export function AdminSchoolReview({
  context,
  suspended,
  selectedId = null,
  onSelect,
  onManageSchool,
  onAddSchool,
  onDraftChange,
}: {
  context: string;
  suspended: boolean;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  /** Continue setting up a school that was just approved. */
  onManageSchool: (tenantId: string) => void;
  /** Add a school directly, without an application. */
  onAddSchool?: () => void;
  onDraftChange?: (dirty: boolean) => void;
}) {
  const resource = useAdminResource(
    'school-applications?scope=pending',
    context,
    parsePending,
    !suspended,
  );
  const mutation = useAdminMutation(context, !suspended);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [responseError, setResponseError] = useState('');
  const [outcome, setOutcome] = useState<{
    message: string;
    school: { tenantId: string; displayName: string } | null;
  } | null>(null);
  const drafts = useRef(new Set<string>());
  const reportDraft = useCallback(
    (id: string, dirty: boolean) => {
      if (dirty) drafts.current.add(id);
      else drafts.current.delete(id);
      onDraftChange?.(drafts.current.size > 0);
    },
    [onDraftChange],
  );
  useEffect(() => () => onDraftChange?.(false), [onDraftChange]);

  const pending = resource.value ?? [];
  const visible = selectedId ? pending.filter((row) => row.id === selectedId) : pending;

  async function decide(
    application: AdminSchoolApplication,
    decision: ReviewDecision,
    reason: string,
  ): Promise<boolean> {
    if (busyId || resource.loading) return false;
    setBusyId(application.id);
    setResponseError('');
    setOutcome(null);
    try {
      const result = await mutation.run(
        `school-applications/${encodeURIComponent(application.id)}/decision`,
        { decision, reason },
      );
      if (result === undefined) return false;
      try {
        const confirmed = parseSchoolApplication(result);
        if (
          confirmed.id !== application.id ||
          confirmed.state !== (decision === 'approve' ? 'approved' : 'rejected')
        )
          throw new Error('mismatch');
        setOutcome(
          decision === 'approve' && confirmed.tenantId
            ? {
                message: `已核准，${confirmed.displayName}的學校資料已建立，目前是「待開通」。下一步：指派學校管理員，再開通。`,
                school: { tenantId: confirmed.tenantId, displayName: confirmed.displayName },
              }
            : { message: `已拒絕${confirmed.displayName}的申請。`, school: null },
        );
      } catch (failure) {
        setResponseError(
          failure instanceof Error && failure.message === 'mismatch'
            ? '無法確認審核結果，請更新申請清單確認實際狀態。'
            : adminError(failure),
        );
        resource.reload();
        return false;
      }
      resource.reload();
      return true;
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={styles.stack}>
      {outcome && (
        <section className={styles.panel} aria-label="學校審核結果">
          <div className={styles.stack}>
            <p role="status" className={styles.success}>
              {outcome.message}
            </p>
            {outcome.school && (
              <div className={styles.actions}>
                <Button
                  variant="primary"
                  disabled={busyId !== null}
                  onClick={() => onManageSchool(outcome.school!.tenantId)}
                >
                  繼續設定{outcome.school.displayName}
                </Button>
              </div>
            )}
          </div>
        </section>
      )}
      <section className={styles.panel} aria-labelledby="school-review-queue-heading">
        <div className={styles.stack}>
          <div className={styles.reviewHeading}>
            <div>
              <h2 id="school-review-queue-heading">{selectedId ? '申請詳情' : '待審申請'}</h2>
              <p className={styles.muted}>
                核准後會建立學校資料，但{/* ui-copy-allow: safety statement */}不會自動開通，也不會自動給任何人管理權限。
              </p>
            </div>
            <div className={styles.actions}>
              {selectedId && onSelect && (
                <Button disabled={busyId !== null} onClick={() => onSelect(null)}>
                  查看全部申請
                </Button>
              )}
              <Button disabled={resource.loading || busyId !== null} onClick={resource.reload}>
                更新申請清單
              </Button>
            </div>
          </div>
          {(mutation.error || responseError) && (
            <p role="alert" className={styles.error}>
              {mutation.error || responseError}
            </p>
          )}
          {resource.loading && <p role="status">正在讀取待審申請…</p>}
          {resource.error && (
            <p role="alert" className={styles.error}>
              {resource.error}
            </p>
          )}
          {resource.value && !resource.error && visible.length === 0 && (
            <div className={styles.emptyState}>
              <p>
                {selectedId
                  ? '這筆申請已經處理完，或不在目前的清單裡。'
                  : '目前沒有待審的學校申請。'}
              </p>
              {!selectedId && onAddSchool && (
                <div className={styles.actions}>
                  <span className={styles.muted}>不用等學校來申請，也可以直接建立。</span>
                  <Button onClick={onAddSchool}>新增學校</Button>
                </div>
              )}
            </div>
          )}
          {!resource.error &&
            visible.map((item) => (
              <article
                key={item.id}
                className={styles.item}
                aria-label={`${item.displayName}的學校申請`}
              >
                <div className={styles.reviewIdentity}>
                  <strong>{item.displayName}</strong>
                  <span className={styles.reviewType}>學校申請</span>
                </div>
                <dl className={styles.facts}>
                  <div>
                    <dt>學校代號</dt>
                    <dd>{item.proposedTenantId}</dd>
                  </div>
                  <div>
                    <dt>信箱網域</dt>
                    <dd>{item.proposedEmailDomain}</dd>
                  </div>
                  <div>
                    <dt>聯絡人</dt>
                    <dd>
                      {item.contactName}（{item.contactEmail}）
                    </dd>
                  </div>
                  <div>
                    <dt>申請說明</dt>
                    <dd>{item.justification}</dd>
                  </div>
                </dl>
                <ReviewControls
                  subject={item.displayName}
                  approveLabel="核准並建立學校"
                  approveReason="申請資料核對無誤，同意建立學校。"
                  disabled={suspended || resource.loading || busyId !== null}
                  busy={busyId === item.id}
                  onDraftChange={(dirty) => reportDraft(item.id, dirty)}
                  onDecide={(decision, reason) => decide(item, decision, reason)}
                />
              </article>
            ))}
        </div>
      </section>
    </div>
  );
}
