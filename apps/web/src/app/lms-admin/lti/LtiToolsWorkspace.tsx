'use client';

import { useCallback, useEffect, useReducer, useState, type FormEvent } from 'react';
import {
  confirmedWriteReducer,
  initialConfirmedWrite,
  type ConfirmedWriteState,
} from '@campus/shared/src/confirmedWrite';
import { Button } from '@/components/ui/Button';
import { DataTable } from '@/components/ui/DataTable';
import { PageTitle } from '@/components/ui/Headings';
import { Input } from '@/components/ui/Input';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard, type SummaryItem } from '@/components/ui/Summary';
import { ReviewPanel, WriteResultPanel } from '@/components/ui/WriteFlow';
import { getBrowserSupabase } from '@/lib/supabase-browser';
import styles from './lti.module.css';

export type LtiTool = {
  id: string;
  name: string;
  client_id: string;
  issuer: string;
  is_active: boolean;
};

export type LtiDraft = {
  name: string;
  issuer: string;
  client_id: string;
  jwks_url: string;
  auth_login_url: string;
  auth_token_url: string;
  deployment_id: string;
};

const EMPTY_DRAFT: LtiDraft = {
  name: '',
  issuer: '',
  client_id: '',
  jwks_url: '',
  auth_login_url: '',
  auth_token_url: '',
  deployment_id: '',
};

const FIELDS: { key: keyof LtiDraft; label: string; required?: boolean; url?: boolean }[] = [
  { key: 'name', label: '工具名稱', required: true },
  { key: 'issuer', label: 'Issuer URL', required: true, url: true },
  { key: 'client_id', label: 'Client ID', required: true },
  { key: 'jwks_url', label: 'JWKS URL', url: true },
  { key: 'auth_login_url', label: 'OIDC 登入網址', url: true },
  { key: 'auth_token_url', label: 'Token URL', url: true },
  { key: 'deployment_id', label: 'Deployment ID' },
];

/** Field errors for an LTI 1.3 registration draft (empty object = valid). */
export function validateLtiDraft(draft: LtiDraft): Partial<Record<keyof LtiDraft, string>> {
  const errors: Partial<Record<keyof LtiDraft, string>> = {};
  for (const field of FIELDS) {
    const value = draft[field.key].trim();
    if (field.required && !value) errors[field.key] = `請輸入${field.label}`;
    else if (value && field.url && !/^https:\/\/[^\s/]+/i.test(value)) errors[field.key] = '請輸入 https:// 開頭的網址';
  }
  return errors;
}

type ListState = { kind: 'loading' } | { kind: 'ready'; tools: LtiTool[] } | { kind: 'error'; message: string };
type Receipt = { id: string };

export function LtiToolsWorkspace() {
  const [list, setList] = useState<ListState>({ kind: 'loading' });
  const [mode, setMode] = useState<'list' | 'register'>('list');
  const [draft, setDraft] = useState<LtiDraft>(EMPTY_DRAFT);
  const [errors, setErrors] = useState<Partial<Record<keyof LtiDraft, string>>>({});
  const [flow, dispatch] = useReducer(
    confirmedWriteReducer<Receipt>,
    initialConfirmedWrite as ConfirmedWriteState<Receipt>,
  );
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    setList({ kind: 'loading' });
    void (async () => {
      const { data, error } = await getBrowserSupabase()
        .from('lti_tools')
        .select('id, name, client_id, issuer, is_active')
        .order('created_at', { ascending: false });
      if (cancelled) return;
      setList(error ? { kind: 'error', message: error.message } : { kind: 'ready', tools: (data ?? []) as LtiTool[] });
    })();
    return () => {
      cancelled = true;
    };
  }, [revision]);

  const items: SummaryItem[] = FIELDS.map((field) => ({
    label: field.label,
    value: draft[field.key].trim() || '—',
  }));

  function openRegister() {
    setDraft(EMPTY_DRAFT);
    setErrors({});
    dispatch({ type: 'reset' });
    setMode('register');
  }

  function backToList() {
    dispatch({ type: 'reset' });
    setMode('list');
  }

  function review(event: FormEvent) {
    event.preventDefault();
    const next = validateLtiDraft(draft);
    setErrors(next);
    if (Object.keys(next).length === 0) dispatch({ type: 'review' });
  }

  async function submit() {
    if (flow.step !== 'review' || !flow.checked) return;
    dispatch({ type: 'submit' });
    const trimmed = Object.fromEntries(
      Object.entries(draft).map(([key, value]) => [key, value.trim()]),
    ) as LtiDraft;
    try {
      const { data, error } = await getBrowserSupabase()
        .from('lti_tools')
        .insert(trimmed)
        .select('id')
        .single();
      if (error) {
        dispatch({ type: 'failed', message: error.message });
        return;
      }
      const id = (data as { id?: string } | null)?.id;
      dispatch({ type: 'receipt', receipt: id ? { id } : null });
      reload();
    } catch (failure) {
      dispatch({ type: 'failed', message: failure instanceof Error ? failure.message : undefined });
    }
  }

  if (mode === 'register') {
    if (flow.step === 'review' || flow.step === 'submitting') {
      return (
        <div className={styles.page}>
          <PageTitle title="確認登記外部教學工具" />
          <ReviewPanel
            title="確認登記外部教學工具"
            items={items}
            checked={flow.step === 'submitting' || flow.checked}
            onCheckedChange={(checked) => dispatch({ type: 'toggleChecked', checked })}
            submitLabel="登記工具"
            onSubmit={() => void submit()}
            onBack={() => dispatch({ type: 'backToEdit' })}
            busy={flow.step === 'submitting'}
          />
        </div>
      );
    }
    if (flow.step === 'done') {
      return (
        <div className={styles.page}>
          <PageTitle title="教學工具已登記" />
          <WriteResultPanel
            kind="done"
            title="教學工具已登記"
            items={items}
            primary={{ label: '查看工具清單', onClick: backToList }}
          />
        </div>
      );
    }
    return (
      <div className={styles.page}>
        <PageTitle title={flow.step === 'unconfirmed' ? '登記外部教學工具未完成' : '登記外部教學工具'} />
        {flow.step === 'unconfirmed' ? (
          <WriteResultPanel
            kind="unconfirmed"
            title="登記外部教學工具未完成"
            message={flow.message}
            primary={{
              label: '查詢目前狀態',
              onClick: () => {
                reload();
                backToList();
              },
            }}
          />
        ) : null}
        <SummaryCard as="div">
          <form className={styles.form} onSubmit={review} noValidate>
            {FIELDS.map((field) => (
              <Input
                key={field.key}
                label={field.required ? `${field.label} *` : field.label}
                inputSize="xl"
                value={draft[field.key]}
                error={errors[field.key]}
                inputMode={field.url ? 'url' : undefined}
                onChange={(event) => setDraft((current) => ({ ...current, [field.key]: event.target.value }))}
              />
            ))}
            <div className={styles.actions}>
              <Button type="button" size="action" onClick={backToList}>
                取消
              </Button>
              <Button type="submit" variant="primary" size="action">
                確認內容
              </Button>
            </div>
          </form>
        </SummaryCard>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <PageTitle
        title="外部教學工具"
        action={
          <Button type="button" variant="primary" size="action" onClick={openRegister}>
            登記 LTI 工具
          </Button>
        }
      />
      {list.kind === 'loading' ? (
        <StatusView kind="loading" title="正在讀取外部教學工具…" />
      ) : list.kind === 'error' ? (
        <StatusView kind="error" title="外部教學工具暫時無法讀取" description={list.message} onRetry={reload} />
      ) : list.tools.length === 0 ? (
        <StatusView
          kind="empty"
          title="尚未登記外部教學工具"
          action={{ label: '登記 LTI 工具', onClick: openRegister }}
        />
      ) : (
        <DataTable
          caption="外部教學工具"
          rows={list.tools}
          getRowKey={(tool) => tool.id}
          columns={[
            { key: 'name', header: '工具名稱', rowHeader: true, render: (tool) => tool.name },
            { key: 'spec', header: '規格', render: () => 'LTI 1.3', width: '120px' },
            { key: 'issuer', header: 'Issuer URL', render: (tool) => tool.issuer },
            {
              key: 'status',
              header: '狀態',
              width: '140px',
              render: (tool) =>
                tool.is_active ? (
                  <StatusPill status="done" label="已登記" />
                ) : (
                  <StatusPill status="cancelled" label="已停用" />
                ),
            },
          ]}
        />
      )}
    </div>
  );
}
