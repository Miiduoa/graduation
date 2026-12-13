'use client';

import Link from 'next/link';
import { useId, useState, type ReactNode } from 'react';
import { WRITE_FLOW_COPY, writeFlowFailedTitle } from '@campus/shared/src/writeFlow';
import { Button, buttonClassName } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/StatusPill';
import { SummaryCard, type SummaryItem } from '@/components/ui/Summary';
import kit from '@/components/ui/Kit.module.css';
import styles from './WriteFlow.module.css';

export type WriteFlowAction = { label: string; onClick: () => void } | { label: string; href: string };

function ActionControl({ action, primary }: { action: WriteFlowAction; primary: boolean }) {
  const variant = primary ? 'primary' : 'default';
  if ('href' in action) {
    return (
      <Link className={buttonClassName({ variant, size: 'action' })} href={action.href}>
        {action.label}
      </Link>
    );
  }
  return (
    <Button type="button" variant={variant} size="action" onClick={action.onClick}>
      {action.label}
    </Button>
  );
}

/** Inline field error used when a write failed (form keeps the entered values). */
export function WriteFieldError({ id }: { id?: string }) {
  return (
    <p id={id} className={styles.fieldError} role="alert">
      {WRITE_FLOW_COPY.fieldError}
    </p>
  );
}

/**
 * Awaiting-confirmation step: summary of what will be written, a 「我已核對內容」
 * checkbox gating the confirm button, and 「返回修改」.
 */
export function WriteConfirmPanel({
  title,
  items,
  confirmLabel,
  onConfirm,
  onBack,
  busy = false,
  headingLevel = 2,
}: {
  title: string;
  items: readonly SummaryItem[];
  confirmLabel: string;
  onConfirm: () => void;
  onBack: () => void;
  busy?: boolean;
  headingLevel?: 2 | 3;
}) {
  const [checked, setChecked] = useState(false);
  const headingId = useId();
  const Heading = `h${headingLevel}` as 'h2' | 'h3';
  return (
    <section className={styles.panel} aria-labelledby={headingId} data-write-phase="confirming">
      <Heading id={headingId} className={styles.title}>
        {title}
      </Heading>
      <SummaryCard as="div" items={items}>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
          />
          {WRITE_FLOW_COPY.confirmCheck}
        </label>
      </SummaryCard>
      <div className={styles.actions}>
        <Button type="button" variant="default" size="action" onClick={onBack} disabled={busy}>
          {WRITE_FLOW_COPY.backToEdit}
        </Button>
        <Button
          type="button"
          variant="primary"
          size="action"
          onClick={onConfirm}
          disabled={!checked || busy}
          loading={busy}
        >
          {confirmLabel}
        </Button>
      </div>
    </section>
  );
}

export type WriteResultPanelProps = {
  /** `done` only after a server receipt; `failed` keeps the draft; `denied` has no permission. */
  phase: 'done' | 'failed' | 'denied';
  /** Action name, e.g. 「確認官方幹部」. Failed reads 「{action}未完成」. */
  action: string;
  /** Title for `done` / `denied`, e.g. 「官方幹部身分已確認」. */
  title?: string;
  items?: readonly SummaryItem[];
  /** Screen-reader explanation for `denied` (kept out of visible copy). */
  deniedHint?: string;
  onCheckStatus?: () => void;
  onBack?: () => void;
  actions?: readonly WriteFlowAction[];
  headingLevel?: 2 | 3;
  extra?: ReactNode;
};

/** Server-confirmed receipt, write-failed or permission-denied block. */
export function WriteResultPanel({
  phase,
  action,
  title,
  items = [],
  deniedHint,
  onCheckStatus,
  onBack,
  actions,
  headingLevel = 2,
  extra,
}: WriteResultPanelProps) {
  const headingId = useId();
  const hintId = useId();
  const Heading = `h${headingLevel}` as 'h2' | 'h3';
  const heading = phase === 'failed' ? writeFlowFailedTitle(action) : (title ?? action);
  const statusItem: SummaryItem =
    phase === 'done'
      ? { label: WRITE_FLOW_COPY.statusLabel, value: <StatusPill status="done" label={title ?? action} /> }
      : phase === 'failed'
        ? { label: WRITE_FLOW_COPY.statusLabel, value: WRITE_FLOW_COPY.failedStatus, tone: 'danger' }
        : { label: WRITE_FLOW_COPY.accessLabel, value: <StatusPill status="error" label="未授權" /> };
  const defaultActions: WriteFlowAction[] =
    phase === 'failed'
      ? [
          ...(onCheckStatus ? [{ label: WRITE_FLOW_COPY.checkStatus, onClick: onCheckStatus }] : []),
          ...(onBack ? [{ label: WRITE_FLOW_COPY.backToEdit, onClick: onBack }] : []),
        ]
      : phase === 'denied'
        ? [
            ...(onBack ? [{ label: '返回', onClick: onBack }] : []),
            ...(onCheckStatus
              ? [{ label: WRITE_FLOW_COPY.recheckPermission, onClick: onCheckStatus }]
              : []),
          ]
        : [];
  const list = actions ?? defaultActions;
  return (
    <section
      className={styles.panel}
      aria-labelledby={headingId}
      aria-describedby={phase === 'denied' && deniedHint ? hintId : undefined}
      role={phase === 'done' ? 'status' : 'alert'}
      data-write-phase={phase}
    >
      <Heading id={headingId} className={styles.title}>
        {heading}
      </Heading>
      {phase === 'denied' && deniedHint ? (
        <span id={hintId} className={kit.srOnly}>
          {deniedHint}
        </span>
      ) : null}
      <SummaryCard as="div" items={[...items, statusItem]} />
      {extra}
      {list.length ? (
        <div className={styles.actions}>
          {list.map((item, index) => (
            <ActionControl key={item.label} action={item} primary={index === list.length - 1} />
          ))}
        </div>
      ) : null}
    </section>
  );
}
