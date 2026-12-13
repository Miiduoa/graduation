'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ReviewConfirm, WriteResult } from '@/components/ui/ConfirmedWrite';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import { Select, Textarea } from '@/components/ui/Input';
import { nuniRecord } from '@campus/shared/src/nuni';
import { parseReports, type AdminReport } from './api';
import { useAdminMutation, useAdminResource } from './hooks';
import type { ReportStateFilter } from './adminNav';
import styles from './Admin.module.css';

const reasonLabels: Record<AdminReport['reason'], string> = {
  harassment: '騷擾',
  spam: '垃圾訊息',
  privacy: '隱私侵害',
  hate: '仇恨內容',
  violence: '暴力內容',
  other: '其他',
};
const stateLabels: Record<AdminReport['state'], string> = {
  open: '待處理',
  hidden: '已隱藏貼文',
  dismissed: '已駁回',
};

export type ReportReceipt = {
  decision: 'hide' | 'dismiss';
  caseLabel: string;
  reason: string;
};

function caseLabel(report: AdminReport) {
  return `${reasonLabels[report.reason]} · ${report.snapshot.communityName}`;
}

function formatTime(value: string) {
  return new Date(value).toLocaleString('zh-TW', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminReports({
  context,
  suspended,
  selectedId,
  state,
  onSelect,
  onState,
  onDraftChange,
}: {
  context: string;
  suspended: boolean;
  selectedId: string | null;
  state: ReportStateFilter;
  onSelect: (reportId: string | null) => void;
  onState: (state: ReportStateFilter) => void;
  onDraftChange?: (dirty: boolean) => void;
}) {
  const resource = useAdminResource(`reports?state=${state}`, context, parseReports, !suspended);
  const selected = resource.value?.find((row) => row.id === selectedId) ?? null;
  const [receipt, setReceipt] = useState<ReportReceipt | null>(null);
  const dirtyRef = useRef(false);
  const updateDraft = useCallback(
    (dirty: boolean) => {
      dirtyRef.current = dirty;
      onDraftChange?.(dirty);
    },
    [onDraftChange],
  );

  if (receipt)
    return (
      <section className={styles.panel} aria-labelledby="reports-heading">
        <h2 id="reports-heading" className={styles.srOnly}>
          社群檢舉
        </h2>
        <WriteResult
          kind="done"
          headingLevel={3}
          title={receipt.decision === 'hide' ? '貼文已隱藏' : '檢舉已駁回'}
          items={[
            { label: '案件', value: receipt.caseLabel },
            { label: '處理原因', value: receipt.reason },
            { label: '處理狀態', value: receipt.decision === 'hide' ? '貼文已隱藏' : '檢舉已駁回' },
          ]}
          primary={{
            label: '查看紀錄',
            onClick: () => {
              setReceipt(null);
              onSelect(null);
              onState(receipt.decision === 'hide' ? 'hidden' : 'dismissed');
            },
          }}
          secondary={{
            label: '返回工作台',
            onClick: () => {
              setReceipt(null);
              onSelect(null);
            },
          }}
        />
      </section>
    );

  return (
    <section className={styles.panel} aria-labelledby="reports-heading">
      <div className={styles.stack}>
        <div className={styles.toolbar}>
          <h2 id="reports-heading">社群檢舉</h2>
          <Button
            disabled={resource.loading}
            onClick={() => {
              if (
                dirtyRef.current &&
                !window.confirm('重新讀取可能更新案件資料並清除尚未送出的處理理由。要繼續嗎？')
              )
                return;
              resource.reload();
            }}
          >
            重新讀取檢舉
          </Button>
        </div>
        <Select
          label="檢舉狀態"
          value={state}
          onChange={(event) => onState(event.target.value as ReportStateFilter)}
          options={Object.entries(stateLabels).map(([value, label]) => ({ value, label }))}
        />
        {resource.loading && <StatusView kind="loading" size="inline" title="正在讀取檢舉…" />}
        {resource.error && (
          <p role="alert" className={styles.error}>
            {resource.error}
          </p>
        )}
        {resource.value?.length === 0 && !resource.loading && (
          <StatusView
            kind="empty"
            size="compact"
            headingLevel={3}
            title={`目前沒有${stateLabels[state]}的檢舉。`}
          />
        )}

        {selected ? (
          <ReportDetail
            key={`${selected.id}:${selected.version}`}
            report={selected}
            context={context}
            enabled={!suspended && !resource.loading && !resource.error}
            onChanged={resource.reload}
            onDone={(next) => {
              setReceipt(next);
              resource.reload();
            }}
            onBack={() => onSelect(null)}
            onDraftChange={updateDraft}
          />
        ) : (
          !!resource.value?.length && (
            <ul className={styles.resultList}>
              {resource.value.map((report) => (
                <li key={`${report.id}:${report.version}`}>
                  <button
                    type="button"
                    className={styles.queueItem}
                    aria-label={`檢舉：${report.snapshot.communityName}`}
                    onClick={() => onSelect(report.id)}
                  >
                    <div className={styles.resultMain}>
                      <div>
                        <strong>{caseLabel(report)}</strong>
                        <p className={styles.muted}>
                          <time dateTime={report.createdAt}>{formatTime(report.createdAt)}</time>
                        </p>
                        <p className={styles.preview}>{report.snapshot.text}</p>
                      </div>
                      <StatusPill
                        status={report.state === 'open' ? 'pending' : report.state === 'hidden' ? 'done' : 'cancelled'}
                        label={stateLabels[report.state]}
                      />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )
        )}
      </div>
    </section>
  );
}

function ReportDetail({
  report,
  context,
  enabled,
  onChanged,
  onDone,
  onBack,
  onDraftChange,
}: {
  report: AdminReport;
  context: string;
  enabled: boolean;
  onChanged: () => void;
  onDone: (receipt: ReportReceipt) => void;
  onBack: () => void;
  onDraftChange?: (dirty: boolean) => void;
}) {
  const [decision, setDecision] = useState<'hide' | 'dismiss' | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [reason, setReason] = useState('');
  const [complete, setComplete] = useState(false);
  const [responseError, setResponseError] = useState('');
  const mutation = useAdminMutation(context, enabled && !complete);
  const dirty = !complete && (decision !== null || mutation.busy);
  useEffect(() => {
    onDraftChange?.(dirty);
    return () => onDraftChange?.(false);
  }, [dirty, onDraftChange]);
  const canDecide = report.state === 'open' && report.canDecide;
  const failure = mutation.error || responseError;
  const label = caseLabel(report);
  async function submit() {
    if (!canDecide || !decision || reason.trim().length < 5 || complete) return;
    setResponseError('');
    const result = await mutation.run(`reports/${encodeURIComponent(report.id)}/decision`, {
      decision,
      reason: reason.trim(),
      expectedVersion: report.version,
    });
    if (result === undefined) {
      setReviewing(false);
      return;
    }
    try {
      const updated = nuniRecord(result);
      if (
        updated.id !== report.id ||
        updated.tenantId !== report.tenantId ||
        updated.postId !== report.postId ||
        updated.state !== (decision === 'hide' ? 'hidden' : 'dismissed') ||
        typeof updated.version !== 'number' ||
        updated.version <= report.version
      )
        throw new Error('Unexpected report response');
      setComplete(true);
      onDraftChange?.(false);
      onDone({ decision, caseLabel: label, reason: reason.trim() });
    } catch {
      setReviewing(false);
      setResponseError('無法確認檢舉處理結果，請重新讀取後確認。');
    }
  }
  const reviewTitle = decision === 'hide' ? '確認隱藏被檢舉貼文' : '確認駁回檢舉';
  return (
    <article className={styles.report} aria-label={`檢舉：${report.snapshot.communityName}`}>
      <div className={styles.stack}>
        <div className={styles.toolbar}>
          <h3>
            {reviewing
              ? label
              : decision === 'hide'
                ? '隱藏被檢舉貼文'
                : decision === 'dismiss'
                  ? '駁回檢舉'
                  : '檢舉內容快照'}
          </h3>
          <div className={styles.actions}>
            <StatusPill
              status={report.state === 'open' ? 'pending' : report.state === 'hidden' ? 'done' : 'cancelled'}
              label={stateLabels[report.state]}
            />
            <Button onClick={onBack} disabled={mutation.busy}>
              返回檢舉列表
            </Button>
          </div>
        </div>
        {!reviewing && (
          <SummaryCard
            as="div"
            items={[
              { label: '檢舉分類', value: reasonLabels[report.reason] },
              { label: '看板', value: report.snapshot.communityName },
              { label: '學校', value: report.snapshot.tenantName },
              { label: '作者', value: report.snapshot.author.displayName },
              {
                label: '檢舉時間',
                value: <time dateTime={report.createdAt}>{formatTime(report.createdAt)}</time>,
              },
              {
                label: '貼文快照',
                value: <blockquote className={styles.snapshot}>{report.snapshot.text}</blockquote>,
              },
              { label: '快照來源', value: '檢舉當時保存的公開貼文' },
              ...(report.detail ? [{ label: '檢舉補充', value: report.detail }] : []),
              ...(report.decisionReason
                ? [{ label: '處理原因', value: report.decisionReason }]
                : []),
            ]}
          />
        )}
        {failure && !reviewing ? (
          <WriteResult
            kind="failed"
            headingLevel={4}
            title="社群檢舉變更未完成"
            message={`${failure} 資料未確認儲存，已保留本次填寫內容。`}
            items={[{ label: '案件', value: label }]}
            primary={{ label: '重新核對目前紀錄', onClick: onChanged, disabled: mutation.busy }}
            secondary={{ label: '返回工作台', onClick: onBack }}
          />
        ) : null}
        {complete ? (
          <p role="status" className={styles.success}>
            檢舉已處理，正在更新列表。
          </p>
        ) : canDecide ? (
          decision && reviewing ? (
            <ReviewConfirm
              title={reviewTitle}
              headingLevel={4}
              items={[
                { label: '案件', value: label },
                { label: '處理原因', value: reason.trim() },
              ]}
              confirmLabel={reviewTitle}
              confirmVariant={decision === 'hide' ? 'danger' : 'primary'}
              busy={mutation.busy}
              disabled={!enabled}
              onConfirm={() => void submit()}
              onBack={() => setReviewing(false)}
            />
          ) : decision ? (
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                if (!enabled || mutation.busy || reason.trim().length < 5) return;
                setResponseError('');
                setReviewing(true);
              }}
            >
              <Textarea
                label="處理原因"
                required
                minLength={5}
                maxLength={2000}
                value={reason}
                disabled={!enabled || mutation.busy}
                onChange={(event) => setReason(event.target.value)}
              />
              <div className={styles.actions}>
                <Button
                  type="submit"
                  size="action"
                  variant={decision === 'hide' ? 'danger' : 'primary'}
                  disabled={!enabled || mutation.busy || reason.trim().length < 5}
                >
                  確認{decision === 'hide' ? '隱藏貼文' : '駁回檢舉'}
                </Button>
                <Button
                  size="action"
                  disabled={mutation.busy}
                  onClick={() => {
                    setDecision(null);
                    setReason('');
                    setResponseError('');
                  }}
                >
                  取消
                </Button>
              </div>
            </form>
          ) : (
            <div className={styles.actions}>
              <Button
                variant="danger"
                size="action"
                disabled={!enabled}
                onClick={() => setDecision('hide')}
              >
                隱藏貼文
              </Button>
              <Button size="action" disabled={!enabled} onClick={() => setDecision('dismiss')}>
                駁回檢舉
              </Button>
            </div>
          )
        ) : report.state === 'open' ? (
          <p className={styles.muted}>這筆檢舉目前無法由你的帳號處理。</p>
        ) : null}
      </div>
    </article>
  );
}
