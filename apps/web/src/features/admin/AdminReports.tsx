'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Select, Textarea } from '@/components/ui/Input';
import { nuniRecord } from '@campus/shared/src/nuni';
import { parseReports, type AdminReport } from './api';
import { useAdminMutation, useAdminResource } from './hooks';
import type { ReportStateFilter } from './adminNav';
import styles from './Admin.module.css';
import { StatusView } from '@/components/ui/StatusView';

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
  const dirtyRef = useRef(false);
  const updateDraft = useCallback(
    (dirty: boolean) => {
      dirtyRef.current = dirty;
      onDraftChange?.(dirty);
    },
    [onDraftChange],
  );

  return (
    <section className={styles.panel} aria-labelledby="reports-heading">
      <div className={styles.stack}>
        <div className={styles.toolbar}>
          <div className={styles.sectionIntro}>
            <h2 id="reports-heading">社群檢舉</h2>
            <p className={styles.muted}>
              依檢舉當時的公開貼文快照判斷。處理原因會保留，隱藏貼文後內容將停止公開。本次最多顯示最近
              50 件。
            </p>
          </div>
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
        {resource.value?.length === 0 && (
          <p className={styles.muted}>目前沒有{stateLabels[state]}的檢舉。</p>
        )}

        {selected ? (
          <ReportDetail
            key={`${selected.id}:${selected.version}`}
            report={selected}
            context={context}
            enabled={!suspended && !resource.loading && !resource.error}
            onChanged={resource.reload}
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
                        <strong>
                          {reasonLabels[report.reason]} · {report.snapshot.communityName}
                        </strong>
                        <p className={styles.muted}>
                          {report.snapshot.tenantName} · {report.snapshot.author.displayName} ·
                          檢舉於{' '}
                          <time dateTime={report.createdAt}>
                            {new Date(report.createdAt).toLocaleString('zh-TW')}
                          </time>
                        </p>
                        <p className={styles.preview}>{report.snapshot.text}</p>
                      </div>
                      <span className={styles.badge}>{stateLabels[report.state]}</span>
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
  onBack,
  onDraftChange,
}: {
  report: AdminReport;
  context: string;
  enabled: boolean;
  onChanged: () => void;
  onBack: () => void;
  onDraftChange?: (dirty: boolean) => void;
}) {
  const [decision, setDecision] = useState<'hide' | 'dismiss' | null>(null);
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
  async function submit() {
    if (!canDecide || !decision || reason.trim().length < 5 || complete) return;
    setResponseError('');
    const result = await mutation.run(`reports/${encodeURIComponent(report.id)}/decision`, {
      decision,
      reason: reason.trim(),
      expectedVersion: report.version,
    });
    if (result === undefined) return;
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
      onChanged();
    } catch {
      setResponseError('無法確認檢舉處理結果，請重新讀取後確認。');
    }
  }
  return (
    <article className={styles.report} aria-label={`檢舉：${report.snapshot.communityName}`}>
      <div className={styles.stack}>
        <div className={styles.toolbar}>
          <div className={styles.sectionIntro}>
            <h3>
              {reasonLabels[report.reason]} · {report.snapshot.communityName}
            </h3>
            <p className={styles.muted}>
              {report.snapshot.tenantName} · {report.snapshot.author.displayName} · 檢舉於{' '}
              <time dateTime={report.createdAt}>
                {new Date(report.createdAt).toLocaleString('zh-TW')}
              </time>
            </p>
          </div>
          <div className={styles.actions}>
            <span className={styles.badge}>{stateLabels[report.state]}</span>
            <Button onClick={onBack} disabled={mutation.busy}>
              返回檢舉列表
            </Button>
          </div>
        </div>
        <blockquote className={styles.snapshot}>{report.snapshot.text}</blockquote>
        {report.detail && <p className={styles.muted}>檢舉補充：{report.detail}</p>}
        {report.decisionReason && <p className={styles.muted}>處理原因：{report.decisionReason}</p>}
        {mutation.error || responseError ? (
          <p role="alert" className={styles.error}>
            {mutation.error || responseError}
          </p>
        ) : null}
        {complete ? (
          <p role="status" className={styles.success}>
            檢舉已處理，正在更新列表。
          </p>
        ) : canDecide ? (
          decision ? (
            <form
              className={styles.form}
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              <p className={styles.notice}>
                {decision === 'hide'
                  ? '確認隱藏這則貼文？公開社群將不再顯示此內容。'
                  : '確認駁回這筆檢舉？原貼文會維持目前狀態。'}
              </p>
              <Textarea
                label="處理原因"
                required
                minLength={5}
                maxLength={2000}
                hint="至少 5 字，請說明判斷依據。"
                value={reason}
                disabled={!enabled || mutation.busy}
                onChange={(event) => setReason(event.target.value)}
              />
              <div className={styles.actions}>
                <Button
                  type="submit"
                  variant={decision === 'hide' ? 'danger' : 'primary'}
                  disabled={!enabled || mutation.busy || reason.trim().length < 5}
                >
                  確認{decision === 'hide' ? '隱藏貼文' : '駁回檢舉'}
                </Button>
                <Button
                  disabled={mutation.busy}
                  onClick={() => {
                    setDecision(null);
                    setReason('');
                  }}
                >
                  取消
                </Button>
              </div>
            </form>
          ) : (
            <div className={styles.actions}>
              <Button variant="danger" disabled={!enabled} onClick={() => setDecision('hide')}>
                隱藏貼文
              </Button>
              <Button disabled={!enabled} onClick={() => setDecision('dismiss')}>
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
