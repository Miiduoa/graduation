'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { WRITE_FLOW_COPY, writeFlowErrorPhase } from '@campus/shared/src/writeFlow';
import { Button } from '@/components/ui/Button';
import { DataTable, type DataTableColumn, type DataTableState } from '@/components/ui/DataTable';
import { PageTitle } from '@/components/ui/Headings';
import { Input, Select } from '@/components/ui/Input';
import { StatusPill } from '@/components/ui/StatusPill';
import { SummaryCard } from '@/components/ui/Summary';
import { WriteConfirmPanel, WriteResultPanel } from '@/components/writeFlow/WriteFlow';
import flow from '@/components/writeFlow/WriteFlow.module.css';
import { getBrowserSupabase } from '@/lib/supabase-browser';

type CapRow = { role_key: string; capability_slug: string; allowed: boolean };

export const ROLE_KEYS = ['teacher', 'assistant', 'moderator', 'student'] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];
export const ROLE_LABEL: Record<RoleKey, string> = {
  teacher: '教師',
  assistant: '助教',
  moderator: '仲裁',
  student: '學生',
};
const DEFAULT_GRANT = '僅教師允許；其他角色不允許';
const SLUG_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;

type EditDraft = { role: RoleKey; slug: string; allowed: boolean };
type Mode =
  | { kind: 'matrix' }
  | { kind: 'edit'; draft: EditDraft; phase: 'editing' | 'confirming' | 'submitting' | 'done' | 'failed' | 'denied' }
  | { kind: 'add'; slug: string; phase: 'editing' | 'submitting' | 'done' | 'failed' | 'denied'; invalid?: boolean };

const allowWord = (value: boolean) => (value ? '允許' : '不允許');

/**
 * 課程角色與權限 (lms.permissions R351D–R358D): matrix → edit → confirm → server receipt or
 * write-failed (draft kept), and 新增權限項目 → receipt or write-failed.
 */
export function RoleMatrixWorkspace() {
  const [rows, setRows] = useState<CapRow[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [mode, setMode] = useState<Mode>({ kind: 'matrix' });

  const reload = useCallback(async () => {
    setLoadError(false);
    setRows(null);
    const supabase = getBrowserSupabase();
    const { data, error } = await supabase
      .from('course_role_capabilities')
      .select('role_key, capability_slug, allowed')
      .order('capability_slug', { ascending: true })
      .order('role_key', { ascending: true });
    if (error) {
      setLoadError(true);
      setRows([]);
      return;
    }
    setRows((data ?? []) as CapRow[]);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const slugs = useMemo(
    () => Array.from(new Set((rows ?? []).map((row) => row.capability_slug))).sort(),
    [rows],
  );
  const byKey = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const row of rows ?? []) map.set(`${row.role_key}::${row.capability_slug}`, row.allowed);
    return map;
  }, [rows]);
  const current = (role: RoleKey, slug: string) => byKey.get(`${role}::${slug}`) ?? false;

  async function submitEdit(draft: EditDraft) {
    setMode({ kind: 'edit', draft, phase: 'submitting' });
    try {
      const { error } = await getBrowserSupabase().rpc('admin_set_course_role_capability', {
        p_role_key: draft.role,
        p_capability_slug: draft.slug,
        p_allowed: draft.allowed,
      });
      if (error) throw error;
      setMode({ kind: 'edit', draft, phase: 'done' });
    } catch (error) {
      setMode({ kind: 'edit', draft, phase: writeFlowErrorPhase(error) });
    }
  }

  async function submitAdd(slug: string) {
    const trimmed = slug.trim();
    if (!SLUG_PATTERN.test(trimmed)) {
      setMode({ kind: 'add', slug, phase: 'editing', invalid: true });
      return;
    }
    setMode({ kind: 'add', slug: trimmed, phase: 'submitting' });
    try {
      const { error } = await getBrowserSupabase().rpc('admin_bulk_set_course_role_capabilities', {
        p_rows: ROLE_KEYS.map((role) => ({
          role_key: role,
          capability_slug: trimmed,
          allowed: role === 'teacher',
        })),
      });
      if (error) throw error;
      setMode({ kind: 'add', slug: trimmed, phase: 'done' });
    } catch (error) {
      setMode({ kind: 'add', slug: trimmed, phase: writeFlowErrorPhase(error) });
    }
  }

  const backToMatrix = () => {
    setMode({ kind: 'matrix' });
    void reload();
  };

  if (mode.kind === 'edit') {
    const { draft, phase } = mode;
    const before = current(draft.role, draft.slug);
    const items = [
      { label: '課程角色', value: ROLE_LABEL[draft.role] },
      { label: '權限項目', value: draft.slug },
      { label: '目前設定', value: allowWord(before) },
      { label: '允許此權限', value: draft.allowed ? '開啟' : '關閉' },
    ];
    if (phase === 'confirming' || phase === 'submitting') {
      return (
        <WriteConfirmPanel
          title="確認修改課程角色權限"
          items={items}
          confirmLabel="確認修改權限"
          busy={phase === 'submitting'}
          onBack={() => setMode({ kind: 'edit', draft, phase: 'editing' })}
          onConfirm={() => void submitEdit(draft)}
        />
      );
    }
    if (phase === 'done' || phase === 'denied') {
      return (
        <WriteResultPanel
          phase={phase}
          action="修改課程角色權限"
          title={phase === 'done' ? '課程角色權限已更新' : '沒有修改課程權限的權限'}
          items={items}
          deniedHint="只有本校教學管理者可以修改課程角色權限。"
          onBack={backToMatrix}
          onCheckStatus={backToMatrix}
          actions={phase === 'done' ? [{ label: '返回權限表', onClick: backToMatrix }] : undefined}
        />
      );
    }
    return (
      <section className={flow.panel} aria-label="修改課程角色權限">
        <PageTitle title={phase === 'failed' ? '修改課程角色權限未完成' : '修改課程角色權限'} />
        <SummaryCard as="div">
          <Select
            label="課程角色 *"
            inputSize="xl"
            value={draft.role}
            error={phase === 'failed' ? WRITE_FLOW_COPY.fieldError : undefined}
            options={ROLE_KEYS.map((role) => ({ value: role, label: ROLE_LABEL[role] }))}
            onChange={(event) => {
              const role = event.target.value as RoleKey;
              setMode({ kind: 'edit', phase: 'editing', draft: { ...draft, role, allowed: current(role, draft.slug) } });
            }}
          />
          <Select
            label="權限項目"
            inputSize="xl"
            value={draft.slug}
            options={slugs.map((slug) => ({ value: slug, label: slug }))}
            onChange={(event) => {
              const slug = event.target.value;
              setMode({ kind: 'edit', phase: 'editing', draft: { ...draft, slug, allowed: current(draft.role, slug) } });
            }}
          />
          <SummaryCard as="div" items={[{ label: '目前設定', value: allowWord(before) }]} />
          <label className={flow.check}>
            <input
              type="checkbox"
              checked={draft.allowed}
              onChange={(event) =>
                setMode({ kind: 'edit', phase: 'editing', draft: { ...draft, allowed: event.target.checked } })
              }
            />
            允許此權限
          </label>
        </SummaryCard>
        {phase === 'failed' ? (
          <WriteResultPanel
            phase="failed"
            action="修改課程角色權限"
            headingLevel={3}
            items={[]}
            onCheckStatus={backToMatrix}
            onBack={() => setMode({ kind: 'edit', draft, phase: 'editing' })}
          />
        ) : (
          <div className={flow.actions}>
            <Button type="button" size="action" onClick={() => setMode({ kind: 'matrix' })}>
              {WRITE_FLOW_COPY.cancel}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="action"
              disabled={draft.allowed === before}
              onClick={() => setMode({ kind: 'edit', draft, phase: 'confirming' })}
            >
              {WRITE_FLOW_COPY.reviewContent}
            </Button>
          </div>
        )}
      </section>
    );
  }

  if (mode.kind === 'add') {
    const { slug, phase } = mode;
    const items = [
      { label: '權限識別名稱', value: slug.trim() },
      { label: '預設授權', value: DEFAULT_GRANT },
    ];
    if (phase === 'done' || phase === 'denied') {
      return (
        <WriteResultPanel
          phase={phase}
          action="新增權限項目"
          title={phase === 'done' ? '權限項目已新增' : '沒有新增權限項目的權限'}
          items={items}
          deniedHint="只有本校教學管理者可以新增權限項目。"
          onBack={backToMatrix}
          onCheckStatus={backToMatrix}
          actions={phase === 'done' ? [{ label: '返回權限表', onClick: backToMatrix }] : undefined}
        />
      );
    }
    return (
      <form
        className={flow.panel}
        aria-label="新增權限項目"
        onSubmit={(event) => {
          event.preventDefault();
          void submitAdd(slug);
        }}
      >
        <PageTitle title={phase === 'failed' ? '新增權限項目未完成' : '新增權限項目'} />
        <SummaryCard as="div">
          <Input
            label="權限識別名稱 *"
            inputSize="xl"
            value={slug}
            required
            autoComplete="off"
            spellCheck={false}
            error={
              phase === 'failed'
                ? WRITE_FLOW_COPY.fieldError
                : mode.invalid
                  ? '請使用小寫英文、數字、底線與點，例如 reports.bi_export'
                  : undefined
            }
            onChange={(event) => setMode({ kind: 'add', slug: event.target.value, phase: 'editing' })}
          />
          <SummaryCard as="div" items={[{ label: '預設授權', value: DEFAULT_GRANT }]} />
        </SummaryCard>
        {phase === 'failed' ? (
          <WriteResultPanel
            phase="failed"
            action="新增權限項目"
            headingLevel={3}
            onCheckStatus={backToMatrix}
            onBack={() => setMode({ kind: 'add', slug, phase: 'editing' })}
          />
        ) : (
          <div className={flow.actions}>
            <Button type="button" size="action" onClick={() => setMode({ kind: 'matrix' })}>
              {WRITE_FLOW_COPY.cancel}
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="action"
              disabled={!slug.trim()}
              loading={phase === 'submitting'}
            >
              新增權限項目
            </Button>
          </div>
        )}
      </form>
    );
  }

  const state: DataTableState =
    rows === null
      ? { kind: 'loading', label: '正在讀取課程角色權限' }
      : loadError
        ? { kind: 'error', title: '無法讀取課程角色權限', onRetry: () => void reload() }
        : slugs.length === 0
          ? { kind: 'empty', title: '尚無權限項目' }
          : { kind: 'ready' };
  const columns: DataTableColumn<string>[] = [
    { key: 'slug', header: '權限項目', rowHeader: true, render: (slug) => slug },
    ...ROLE_KEYS.map((role) => ({
      key: role,
      header: ROLE_LABEL[role],
      render: (slug: string) =>
        current(role, slug) ? (
          <StatusPill tone="success" label="允許" />
        ) : (
          <StatusPill tone="neutral" label="不允許" />
        ),
    })),
  ];
  const firstSlug = slugs[0];
  return (
    <section className={flow.panel} aria-labelledby="role-matrix-title">
      <PageTitle id="role-matrix-title" title="課程角色與權限" />
      <DataTable
        caption="課程角色與權限"
        columns={columns}
        rows={slugs}
        getRowKey={(slug) => slug}
        state={state}
        onRowClick={(slug) =>
          setMode({ kind: 'edit', phase: 'editing', draft: { role: 'assistant', slug, allowed: current('assistant', slug) } })
        }
      />
      <div className={flow.actions}>
        <Button
          type="button"
          size="action"
          onClick={() => setMode({ kind: 'add', slug: '', phase: 'editing' })}
          disabled={rows === null}
        >
          新增權限項目
        </Button>
        <Button
          type="button"
          variant="primary"
          size="action"
          disabled={!firstSlug}
          onClick={() =>
            firstSlug &&
            setMode({
              kind: 'edit',
              phase: 'editing',
              draft: { role: 'assistant', slug: firstSlug, allowed: current('assistant', firstSlug) },
            })
          }
        >
          修改角色權限
        </Button>
      </div>
    </section>
  );
}
