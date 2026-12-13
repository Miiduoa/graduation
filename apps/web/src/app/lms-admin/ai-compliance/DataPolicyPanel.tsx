'use client';

/**
 * 資料處理設定（Figma R442D–R450D）。
 *
 * - 設定：編輯 → 核對（我已核對內容）→ 伺服器回傳更新後的列才顯示「已儲存」；
 *   沒有回傳列或出錯時顯示「資料處理設定未完成」並保留草稿。
 * - 清理過期教學內容：勾選了解不可還原 → 核對 → RPC 成功才顯示「已清理」。
 * - 使用量：讀取中、讀取失敗、沒有資料各自呈現。
 */
import { useCallback, useEffect, useId, useState } from 'react';
import { WRITE_FLOW_COPY } from '@campus/shared/src/writeFlow';
import { Button } from '@/components/ui/Button';
import { DataTable, type DataTableState } from '@/components/ui/DataTable';
import { Input, Textarea } from '@/components/ui/Input';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard, type SummaryItem } from '@/components/ui/Summary';
import {
  WriteConfirmPanel,
  WriteFieldError,
  WriteResultPanel,
} from '@/components/writeFlow/WriteFlow';
import flow from '@/components/writeFlow/WriteFlow.module.css';

export type DataPolicy = {
  id: string;
  enabled: boolean;
  daily_user_limit: number;
  monthly_course_limit: number | null;
  retention_days_transcript: number;
  retention_days_segments: number;
  pii_redaction_required: boolean;
  cross_border_storage_allowed: boolean;
  cross_border_region: string | null;
  consent_text: string;
  data_processor_name: string;
  updated_at: string;
};

export type UsageRow = {
  user_id: string;
  usage_date: string;
  requests: number;
  quota: number;
  utilization: number | null;
  over_limit: boolean;
};

type QueryResult<T> = { data: T | null; error: { message: string } | null };

/** Supabase calls this panel needs; injected so tests do not need a live client. */
export type DataPolicyClient = {
  readPolicy: () => Promise<QueryResult<DataPolicy>>;
  readUsage: () => Promise<QueryResult<UsageRow[]>>;
  /** Must return the updated row; no row means the update was not applied. */
  savePolicy: (input: Omit<DataPolicy, 'id'>) => Promise<QueryResult<{ updated_at: string }>>;
  purgeExpired: () => Promise<QueryResult<unknown>>;
};

type PolicyPhase = 'editing' | 'confirming' | 'saving' | 'done' | 'failed';
type PurgePhase = 'idle' | 'editing' | 'confirming' | 'sending' | 'done' | 'failed';

const days = (value: number) => `${value} 天`;

function policySummary(draft: DataPolicy): SummaryItem[] {
  return [
    {
      label: '字幕／摘要保留',
      value: `${days(draft.retention_days_transcript)} / ${days(draft.retention_days_segments)}`,
    },
    { label: '個資遮蔽', value: draft.pii_redaction_required ? '強制啟用' : '不強制' },
    {
      label: '跨境保存',
      value: draft.cross_border_storage_allowed
        ? `允許${draft.cross_border_region ? `（${draft.cross_border_region}）` : ''}`
        : '不允許',
    },
    { label: '使用者每日上限', value: String(draft.daily_user_limit) },
    { label: '課程每月上限', value: draft.monthly_course_limit == null ? '不限制' : String(draft.monthly_course_limit) },
  ];
}

function normalized(draft: DataPolicy): Omit<DataPolicy, 'id'> {
  return {
    enabled: draft.enabled,
    daily_user_limit: Math.max(1, Math.floor(Number(draft.daily_user_limit) || 1)),
    monthly_course_limit:
      draft.monthly_course_limit == null ? null : Math.max(1, Math.floor(draft.monthly_course_limit)),
    retention_days_transcript: Math.max(0, Math.floor(Number(draft.retention_days_transcript) || 0)),
    retention_days_segments: Math.max(0, Math.floor(Number(draft.retention_days_segments) || 0)),
    pii_redaction_required: draft.pii_redaction_required,
    cross_border_storage_allowed: draft.cross_border_storage_allowed,
    cross_border_region: draft.cross_border_region,
    consent_text: draft.consent_text,
    data_processor_name: draft.data_processor_name,
    updated_at: new Date().toISOString(),
  };
}

const PURGE_SCOPE = '已超過保留期的字幕、逐字稿與摘要內容';
const PURGE_ACK = '了解內容清除後無法還原';

export function DataPolicyPanel({ client }: { client: DataPolicyClient }) {
  const errorId = useId();
  const [policy, setPolicy] = useState<DataPolicy | null>(null);
  const [draft, setDraft] = useState<DataPolicy | null>(null);
  const [load, setLoad] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [usage, setUsage] = useState<UsageRow[]>([]);
  const [usageState, setUsageState] = useState<DataTableState>({ kind: 'loading' });
  const [phase, setPhase] = useState<PolicyPhase>('editing');
  const [purge, setPurge] = useState<PurgePhase>('idle');
  const [purgeAck, setPurgeAck] = useState(false);

  const readUsage = useCallback(async () => {
    setUsageState({ kind: 'loading' });
    try {
      const { data, error } = await client.readUsage();
      if (error) throw error;
      setUsage(data ?? []);
      setUsageState(data?.length ? { kind: 'ready' } : { kind: 'empty', title: '目前沒有使用紀錄' });
    } catch {
      setUsageState({ kind: 'error', title: '使用量讀取失敗', onRetry: () => void readUsage() });
    }
  }, [client]);

  const reload = useCallback(async () => {
    setLoad('loading');
    try {
      const { data, error } = await client.readPolicy();
      if (error) throw error;
      setPolicy(data);
      setDraft(data);
      setLoad(data ? 'ready' : 'missing');
    } catch {
      setLoad('error');
    }
    void readUsage();
  }, [client, readUsage]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function save() {
    if (!draft || phase === 'saving') return;
    setPhase('saving');
    try {
      const { data, error } = await client.savePolicy(normalized(draft));
      if (error || !data) throw error ?? new Error('no row');
    } catch {
      setPhase('failed');
      return;
    }
    // 伺服器已回傳更新後的列；之後重新讀取失敗不能把已儲存改成未完成。
    setPhase('done');
    try {
      const fresh = await client.readPolicy();
      if (fresh.data) setPolicy(fresh.data);
    } catch {
      // 保留已儲存狀態；下次讀取時再更新。
    }
  }

  async function runPurge() {
    if (purge === 'sending') return;
    setPurge('sending');
    try {
      const { error } = await client.purgeExpired();
      if (error) throw error;
      setPurge('done');
    } catch {
      setPurge('failed');
    }
  }

  if (load === 'loading') return <StatusView kind="loading" title="正在讀取資料處理設定" />;
  if (load === 'error')
    return (
      <StatusView
        kind="error"
        title="資料處理設定讀取失敗"
        onRetry={() => void reload()}
        retryLabel="重新讀取"
      />
    );
  if (load === 'missing' || !draft || !policy)
    return (
      <StatusView
        kind="unavailable"
        title="資料處理設定尚未開放"
        details={[{ label: '服務狀態', value: '這所學校尚未建立資料處理設定' }]}
      />
    );

  const backToEdit = () => setPhase('editing');
  const set = (patch: Partial<DataPolicy>) => setDraft({ ...draft, ...patch });
  const numberField = (
    label: string,
    key: 'daily_user_limit' | 'retention_days_transcript' | 'retention_days_segments',
    min: number,
  ) => (
    <Input
      inputSize="xl"
      type="number"
      label={label}
      required
      min={min}
      value={draft[key]}
      aria-describedby={phase === 'failed' ? errorId : undefined}
      onChange={(event) => set({ [key]: Number(event.target.value) } as Partial<DataPolicy>)}
    />
  );

  let policyBlock;
  if (phase === 'confirming' || phase === 'saving') {
    policyBlock = (
      <WriteConfirmPanel
        title="確認資料處理設定"
        items={policySummary(draft)}
        confirmLabel="儲存資料處理設定"
        busy={phase === 'saving'}
        onBack={backToEdit}
        onConfirm={() => void save()}
      />
    );
  } else if (phase === 'done') {
    policyBlock = (
      <WriteResultPanel
        phase="done"
        action="資料處理設定"
        title="資料處理設定已儲存"
        items={policySummary(draft)}
        actions={[{ label: '返回設定', onClick: backToEdit }]}
      />
    );
  } else {
    policyBlock = (
      <section className={flow.panel} aria-labelledby="data-policy-title">
        <h2 id="data-policy-title" className={flow.title}>
          {phase === 'failed' ? '資料處理設定未完成' : '資料處理設定'}
        </h2>
        {phase === 'failed' ? <WriteFieldError id={errorId} /> : null}
        <form
          className={flow.panel}
          onSubmit={(event) => {
            event.preventDefault();
            setPhase('confirming');
          }}
        >
          <SummaryCard as="div">
            <label className={flow.check}>
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(event) => set({ enabled: event.target.checked })}
              />
              啟用字幕與摘要處理
            </label>
            {numberField('使用者每日上限', 'daily_user_limit', 1)}
            <Input
              inputSize="xl"
              type="number"
              label="課程每月上限"
              min={1}
              value={draft.monthly_course_limit ?? ''}
              onChange={(event) =>
                set({
                  monthly_course_limit: event.target.value === '' ? null : Number(event.target.value),
                })
              }
            />
            {numberField('字幕／逐字稿保留天數', 'retention_days_transcript', 0)}
            {numberField('切段摘要保留天數', 'retention_days_segments', 0)}
            <label className={flow.check}>
              <input
                type="checkbox"
                checked={draft.pii_redaction_required}
                onChange={(event) => set({ pii_redaction_required: event.target.checked })}
              />
              強制個資遮蔽
            </label>
            <label className={flow.check}>
              <input
                type="checkbox"
                checked={draft.cross_border_storage_allowed}
                onChange={(event) => set({ cross_border_storage_allowed: event.target.checked })}
              />
              允許跨境保存
            </label>
            <Input
              inputSize="xl"
              label="跨境地區註記"
              value={draft.cross_border_region ?? ''}
              placeholder="TW"
              onChange={(event) => set({ cross_border_region: event.target.value || null })}
            />
            <Input
              inputSize="xl"
              label="資料處理者名稱"
              value={draft.data_processor_name}
              onChange={(event) => set({ data_processor_name: event.target.value })}
            />
            <Textarea
              label="師生同意條款內文"
              required
              value={draft.consent_text}
              onChange={(event) => set({ consent_text: event.target.value })}
            />
          </SummaryCard>
          {phase === 'failed' ? (
            <SummaryCard
              as="div"
              items={[
                {
                  label: WRITE_FLOW_COPY.statusLabel,
                  value: WRITE_FLOW_COPY.failedStatus,
                  tone: 'danger',
                },
              ]}
            />
          ) : null}
          <div className={flow.actions}>
            {phase === 'failed' ? (
              <Button type="button" size="action" onClick={() => void reload().then(backToEdit)}>
                {WRITE_FLOW_COPY.checkStatus}
              </Button>
            ) : (
              <Button type="button" size="action" onClick={() => setDraft(policy)}>
                {WRITE_FLOW_COPY.cancel}
              </Button>
            )}
            <Button type="submit" variant="primary" size="action">
              {WRITE_FLOW_COPY.reviewContent}
            </Button>
          </div>
        </form>
      </section>
    );
  }

  const purgeItems: SummaryItem[] = [{ label: '清理範圍', value: PURGE_SCOPE }];
  let purgeBlock;
  if (purge === 'confirming' || purge === 'sending') {
    purgeBlock = (
      <WriteConfirmPanel
        title="確認清理過期教學內容"
        items={[...purgeItems, { label: PURGE_ACK, value: '開啟' }]}
        confirmLabel="確認清理內容"
        busy={purge === 'sending'}
        onBack={() => setPurge('editing')}
        onConfirm={() => void runPurge()}
      />
    );
  } else if (purge === 'done' || purge === 'failed') {
    purgeBlock = (
      <WriteResultPanel
        phase={purge}
        action="清理過期教學內容"
        title="過期教學內容已清理"
        items={purgeItems}
        onBack={() => setPurge('editing')}
        onCheckStatus={() => void readUsage().then(() => setPurge('idle'))}
        actions={purge === 'done' ? [{ label: '返回設定', onClick: () => setPurge('idle') }] : undefined}
      />
    );
  } else if (purge === 'editing') {
    purgeBlock = (
      <section className={flow.panel} aria-labelledby="data-purge-title">
        <h2 id="data-purge-title" className={flow.title}>
          清理過期教學內容
        </h2>
        <SummaryCard as="div" items={purgeItems}>
          <label className={flow.check}>
            <input
              type="checkbox"
              checked={purgeAck}
              onChange={(event) => setPurgeAck(event.target.checked)}
            />
            {PURGE_ACK}
          </label>
        </SummaryCard>
        <div className={flow.actions}>
          <Button type="button" size="action" onClick={() => setPurge('idle')}>
            {WRITE_FLOW_COPY.cancel}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="action"
            disabled={!purgeAck}
            onClick={() => setPurge('confirming')}
          >
            {WRITE_FLOW_COPY.reviewContent}
          </Button>
        </div>
      </section>
    );
  } else {
    purgeBlock = (
      <div className={flow.actions}>
        <Button
          type="button"
          variant="danger"
          size="action"
          onClick={() => {
            setPurgeAck(false);
            setPurge('editing');
          }}
        >
          清理過期教學內容
        </Button>
      </div>
    );
  }

  return (
    <div className={flow.panel}>
      {policyBlock}
      {purgeBlock}
      <section className={flow.panel} aria-labelledby="data-usage-title">
        <h2 id="data-usage-title" className={flow.title}>
          資料處理使用量
        </h2>
        <DataTable
          caption="資料處理使用量（最近 500 列）"
          rows={usage}
          getRowKey={(row) => `${row.user_id}:${row.usage_date}`}
          state={usageState}
          columns={[
            { key: 'user', header: '使用者', rowHeader: true, render: (row) => row.user_id },
            { key: 'date', header: '日期', render: (row) => row.usage_date },
            { key: 'used', header: '使用', align: 'end', render: (row) => row.requests },
            { key: 'quota', header: '配額', align: 'end', render: (row) => row.quota },
            {
              key: 'rate',
              header: '使用率',
              align: 'end',
              render: (row) =>
                row.utilization == null ? '—' : `${Math.round(row.utilization * 100)}%`,
            },
            { key: 'over', header: '超限', render: (row) => (row.over_limit ? '是' : '否') },
          ]}
        />
      </section>
    </div>
  );
}
