'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ReviewConfirm, WriteResult } from '@/components/ui/ConfirmedWrite';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { Select, Textarea } from '@/components/ui/Input';
import { nuniRecord } from '@campus/shared/src/nuni';
import { useAdminMutation, useAdminResource } from './hooks';
import {
  itemKey,
  parseModerationItems,
  stateLabels,
  type ModerationItem,
} from './contentModeration';
import type { OversightDecision, OversightKind, OversightState } from '@/lib/server/platformOversight';
import styles from './Admin.module.css';

const kindLabels: Record<OversightKind, string> = {
  'lost-found': '失物',
  clubs: '社團',
  events: '活動',
};

const decisionLabels: Record<OversightDecision, string> = {
  approve: '核准',
  reject: '拒絕',
  hide: '隱藏',
};

export function AdminContentModeration({
  kind,
  context,
  suspended,
  selectedId,
  onSelect,
  onDraftChange,
}: {
  kind: OversightKind;
  context: string;
  suspended: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onDraftChange: (dirty: boolean) => void;
}) {
  const [state, setState] = useState<OversightState | 'all'>('pending');
  const resource = useAdminResource(
    `oversight/${kind}?state=${state}`,
    context,
    parseModerationItems,
    !suspended,
  );
  const selected = resource.value?.find((item) => itemKey(item) === selectedId) ?? null;
  const [receipt, setReceipt] = useState<{ title: string; decision: string } | null>(null);
  const emptyLabel = state === 'all' ? '項目' : stateLabels[state];

  if (receipt)
    return (
      <section className={styles.panel}>
        <WriteResult
          kind="done"
          title={`${kindLabels[kind]}已處理`}
          items={[
            { label: '項目', value: receipt.title },
            { label: '結果', value: receipt.decision },
          ]}
          primary={{
            label: '返回清單',
            onClick: () => {
              setReceipt(null);
              onSelect(null);
            },
          }}
        />
      </section>
    );

  return (
    <section className={styles.panel} aria-labelledby="moderation-heading">
      <div className={styles.stack}>
        <div className={styles.toolbar}>
          <h2 id="moderation-heading">{kindLabels[kind]}</h2>
          <Button disabled={resource.loading} onClick={() => resource.reload()}>
            重新讀取
          </Button>
        </div>
        <Select
          label="狀態"
          value={state}
          onChange={(event) => setState(event.target.value as OversightState | 'all')}
          options={[
            ...Object.entries(stateLabels).map(([value, label]) => ({ value, label })),
            { value: 'all', label: '全部' },
          ]}
        />
        {resource.loading && <StatusView kind="loading" size="inline" title="正在讀取…" />}
        {resource.error && (
          <p role="alert" className={styles.error}>
            {resource.error}
          </p>
        )}
        {resource.value?.length === 0 && !resource.loading && (
          <StatusView kind="empty" size="compact" headingLevel={3} title={`目前沒有${emptyLabel}。`} />
        )}
        {selected ? (
          <ModerationDetail
            key={`${itemKey(selected)}:${selected.version}`}
            item={selected}
            context={context}
            enabled={!suspended && !resource.loading}
            onBack={() => onSelect(null)}
            onDraftChange={onDraftChange}
            onDone={(next) => {
              setReceipt(next);
              resource.reload();
            }}
          />
        ) : (
          !!resource.value?.length && (
            <ul className={styles.resultList}>
              {resource.value.map((item) => (
                <li key={itemKey(item)}>
                  <button
                    type="button"
                    className={styles.queueItem}
                    aria-label={`${item.schoolName} · ${item.title}`}
                    onClick={() => onSelect(itemKey(item))}
                  >
                    <div className={styles.resultMain}>
                      <div>
                        <strong>
                          {item.schoolName} · {item.title}
                        </strong>
                      </div>
                      <StatusPill
                        status={
                          item.state === 'pending'
                            ? 'pending'
                            : item.state === 'approved'
                              ? 'done'
                              : 'cancelled'
                        }
                        label={stateLabels[item.state]}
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

function ModerationDetail({
  item,
  context,
  enabled,
  onBack,
  onDone,
  onDraftChange,
}: {
  item: ModerationItem;
  context: string;
  enabled: boolean;
  onBack: () => void;
  onDone: (receipt: { title: string; decision: string }) => void;
  onDraftChange: (dirty: boolean) => void;
}) {
  const [decision, setDecision] = useState<OversightDecision | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [reason, setReason] = useState('');
  const [complete, setComplete] = useState(false);
  const mutation = useAdminMutation(context, enabled && !complete);
  const dirty = !complete && (decision !== null || mutation.busy);
  useEffect(() => {
    onDraftChange(dirty);
    return () => onDraftChange(false);
  }, [dirty, onDraftChange]);

  async function submit() {
    if (!decision || reason.trim().length < 5 || complete) return;
    const result = await mutation.run(
      `oversight/${item.kind}/${encodeURIComponent(item.schoolId)}/${encodeURIComponent(item.id)}/decision`,
      {
        decision,
        reason: reason.trim(),
        expectedVersion: item.version,
        ...(item.source ? { source: item.source } : {}),
      },
    );
    if (result === undefined) {
      setReviewing(false);
      return;
    }
    const updated = nuniRecord(result);
    if (updated.id !== item.id) {
      setReviewing(false);
      return;
    }
    setComplete(true);
    onDraftChange(false);
    onDone({ title: item.title, decision: decisionLabels[decision] });
  }

  return (
    <div className={styles.stack}>
      <div className={styles.toolbar}>
        <h3>{item.title}</h3>
        <Button onClick={onBack} disabled={mutation.busy}>
          返回清單
        </Button>
      </div>
      <p>
        {item.schoolName} · {stateLabels[item.state]}
      </p>
      {mutation.error ? (
        <WriteResult
          kind="failed"
          title="處理未完成"
          message={mutation.error}
          items={[{ label: '項目', value: item.title }]}
          primary={{ label: '返回', onClick: onBack }}
        />
      ) : null}
      {item.state === 'pending' && !complete && decision && reviewing ? (
        <ReviewConfirm
          title={`確認${decisionLabels[decision]}`}
          items={[
            { label: '學校', value: item.schoolName },
            { label: '項目', value: item.title },
            { label: '處理理由', value: reason.trim() },
          ]}
          confirmLabel={`確認${decisionLabels[decision]}`}
          confirmVariant={decision === 'approve' ? 'primary' : 'danger'}
          busy={mutation.busy}
          onConfirm={() => void submit()}
          onBack={() => setReviewing(false)}
        />
      ) : item.state === 'pending' && !complete && decision ? (
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            if (!enabled || mutation.busy || reason.trim().length < 5) return;
            setReviewing(true);
          }}
        >
          <Textarea
            label="處理理由"
            required
            minLength={5}
            maxLength={500}
            value={reason}
            disabled={!enabled || mutation.busy}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className={styles.actions}>
            <Button
              type="submit"
              variant={decision === 'approve' ? 'primary' : 'danger'}
              disabled={!enabled || mutation.busy || reason.trim().length < 5}
            >
              確認{decisionLabels[decision]}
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
      ) : item.state === 'pending' && !complete ? (
        <div className={styles.actions}>
          <Button onClick={() => setDecision('approve')}>核准</Button>
          <Button variant="danger" onClick={() => setDecision('reject')}>
            拒絕
          </Button>
          <Button variant="outline" onClick={() => setDecision('hide')}>
            隱藏
          </Button>
        </div>
      ) : null}
    </div>
  );
}
