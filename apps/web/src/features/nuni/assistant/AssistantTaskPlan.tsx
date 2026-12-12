import { AssistantReplyLink } from '@/components/AssistantReplyLink';
import { useEffect, useState } from 'react';
import { getAssistantLibraryCatalog } from '@campus/shared/src/assistantLibraryCatalog';
import { assistantServiceHref, getAssistantService } from '@campus/shared/src/assistantServices';
import { getAssistantServiceCapability, parseAssistantTaskPlan } from '@campus/shared/src/assistantTaskPlan';
import { parseAssistantTaskRetry } from '@campus/shared/src/assistantTaskRetry';
import { inAppHref } from './copy';
import type { V2ActionStates, V2Card } from './types';
import { assistantTaskDisplayStep, ASSISTANT_TASK_STATUS_LABELS } from './taskPresentation';
import styles from './AssistantTaskPlan.module.css';
import { ExternalMark } from '@/components/ExternalMark';

/** The task list describes results; all confirmations remain in the existing cards. */
export function AssistantTaskPlan({ plan, schoolId, cards, states, retry: rawRetry, pending = false, onRetry }: {
  plan: unknown;
  schoolId?: string;
  cards: V2Card[];
  states: V2ActionStates;
  retry?: unknown;
  pending?: boolean;
  onRetry?: (stepIds: string[]) => void;
}) {
  const parsed = parseAssistantTaskPlan(plan);
  const retry = parseAssistantTaskRetry(rawRetry, parsed);
  const expiresAt = retry?.expiresAt;
  const [retryNow, setRetryNow] = useState(() => Date.now());
  useEffect(() => {
    if (expiresAt === undefined) return;
    const remaining = expiresAt - Date.now();
    const delay = Number.isFinite(remaining) ? Math.max(0, Math.min(remaining + 1, 2147483647)) : 0;
    const timer = setTimeout(() => setRetryNow(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [expiresAt]);
  if (!parsed?.steps.length) return null;
  const expired = !!retry && (!Number.isFinite(retryNow) || retryNow >= retry.expiresAt);
  const canRetry = !!retry && !!onRetry;
  const steps = parsed.steps.map((step) => assistantTaskDisplayStep(step, cards, states));
  const completed = steps.filter((step) => step.status === 'completed').length;
  const ready = steps.filter((step) => step.status === 'ready').length;
  return <section className={styles.plan} aria-label="跨功能任務步驟">
    <div className={styles.header}>
      <h3>這次任務</h3>
      <p role="status" aria-live="polite" aria-atomic="true">
        已完成 {completed}/{steps.length} 項{ready ? ` · ${ready} 項待確認` : ''}
      </p>
      {canRetry && <button type="button" className={styles.retry}
        disabled={pending || expired} onClick={() => onRetry(retry!.stepIds)}>
        重查未完成項目
      </button>}
    </div>
    {canRetry && expired && <p className={styles.expired}>這份查詢已過期，請重新描述要查的資料。</p>}
    <ol className={styles.steps}>
      {steps.map(({ step, status, summary }, index) => {
        const service = getAssistantService(step.serviceId);
        const capability = getAssistantServiceCapability(step.serviceId);
        // Event creation has a separate, source-selected preview endpoint, so
        // its cross-service steps remain reads even when preparation is offered.
        // Other mixed services keep failed drafts on their original card path.
        const readSource = !step.cardIds?.length && status === step.status &&
          ['completed', 'partial', 'blocked'].includes(status) &&
          capability?.modes.includes('read') && (!capability.modes.includes('prepare') || step.serviceId === 'events');
        const href = step.href && (status === 'handoff' || readSource) ? inAppHref(step.href) : null;
        // Derive the external URL from this screen's selected school, never the reply text.
        const catalog = schoolId && readSource && status === 'completed' && step.serviceId === 'library' &&
          href === assistantServiceHref('library', schoolId) ? getAssistantLibraryCatalog(schoolId) : null;
        return <li key={step.id} className={styles.step} data-status={status}
          data-assistant-task-step-index={index} tabIndex={-1}>
          <span className={styles.number} aria-hidden="true">{index + 1}</span>
          <div className={styles.body}>
            <div className={styles.stepHeading}>
              <h4>{step.label}</h4>
              <span className={styles.status}>{ASSISTANT_TASK_STATUS_LABELS[status]}</span>
            </div>
            <p className={styles.summary}>{summary}</p>
            {canRetry && retry!.stepIds.includes(step.id) && <button type="button"
              className={styles.retry} aria-label={'重新查詢' + step.label}
              disabled={pending || expired} onClick={() => onRetry([step.id])}>
              重新查詢
            </button>}
            {catalog && <a className={styles.link} href={catalog.catalogUrl} target="_blank" rel="noopener noreferrer">
              開啟官方館藏目錄<ExternalMark glyph={false} />
            </a>}
            {href && service && <AssistantReplyLink className={styles.link} href={href}>
              {status === 'handoff' ? `開啟${service.label}` : '查看來源'}
            </AssistantReplyLink>}
          </div>
        </li>;
      })}
    </ol>
  </section>;
}
