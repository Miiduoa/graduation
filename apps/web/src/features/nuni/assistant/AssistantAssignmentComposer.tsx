'use client';
import { useId, useRef, useState } from 'react';
import { Select, Textarea } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { parseAssistantAssignmentSubmissionTask } from '@campus/shared/src/assistantAssignmentSubmission';
import { selectAssistantAssignmentTarget, type AssistantAssignmentTarget } from '@campus/shared/src/assistantAssignmentTargets';
import styles from './AssistantAssignmentComposer.module.css';

export function AssistantAssignmentComposer({ targets, initialBody = '', selector = '', expanded = false,
  pending, onPrepare }: {
  targets: AssistantAssignmentTarget[]; initialBody?: string; selector?: string;
  expanded?: boolean; pending: boolean; onPrepare: (target: AssistantAssignmentTarget, body: string) => void;
}) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [selected, setSelected] = useState(() => {
    const match = selectAssistantAssignmentTarget(targets, selector);
    return match ? match.workspaceId + ':' + match.assignmentId : '';
  });
  const [body, setBody] = useState(initialBody);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(expanded);
  if (!targets.length) return null;
  return <details className={styles.composer} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>繳交文字作業</summary>
    <form ref={form} className={styles.form} aria-label="nuni 課程作業" onSubmit={event => {
      event.preventDefault();
      if (pending) return;
      const target = targets.find(t => t.workspaceId + ':' + t.assignmentId === selected);
      if (!target) {
        setError('請選擇要繳交的作業。');
        form.current?.querySelector<HTMLSelectElement>('select')?.focus();
        return;
      }
      try {
        const task = parseAssistantAssignmentSubmissionTask({
          workspaceId: target.workspaceId, assignmentId: target.assignmentId, body,
        });
        setError(''); onPrepare(target, task.body);
      } catch {
        setError('請填入要繳交的文字，最多 8,000 字。');
        form.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
      }
    }}>
      <h3>nuni 課程作業</h3>
      <Select label="作業" id={id + '-target'} value={selected} disabled={pending}
        placeholder="選擇作業" aria-invalid={!!error && !selected}
        aria-describedby={error && !selected ? id + '-error' : undefined}
        onChange={event => { setSelected(event.target.value); setError(''); }}
        options={targets.map(target => ({ value: target.workspaceId + ':' + target.assignmentId,
          label: target.courseTitle + '／' + target.assignmentTitle }))} />
      <Textarea label="繳交內容" id={id + '-body'} value={body} maxLength={8000} rows={7} disabled={pending}
        onChange={event => { setBody(event.target.value); setError(''); }}
        aria-invalid={!!error && !!selected}
        aria-describedby={error ? id + '-error' : id + '-limit'} />
      <span className="srOnly" id={id + '-limit'}>最多 8,000 字。</span>
      {error && <p id={id + '-error'} role="alert">{error}</p>}
      <Button className={styles.prepare} variant="primary" type="submit" disabled={pending}>核對繳交內容</Button>
    </form>
    <div className={styles.services}>
      <h3>權限與服務</h3>
      <a href="/settings?section=assistant">
        <img src="/design/nuni/assignment-services.svg" width="22" height="22" alt="" />
        <span>繳交課程作業權限</span>
        <img src="/design/nuni/assignment-arrow.svg" width="20" height="20" alt="" />
      </a>
    </div>
  </details>;
}
