'use client';
import { useId, useState } from 'react';
import { Select, Textarea } from '@/components/ui/Input';
import { parseAssistantAssignmentSubmissionTask } from '@campus/shared/src/assistantAssignmentSubmission';
import { selectAssistantAssignmentTarget, type AssistantAssignmentTarget } from '@campus/shared/src/assistantAssignmentTargets';
import styles from './AssistantReply.module.css';

export function AssistantAssignmentComposer({ targets, initialBody = '', selector = '', expanded = false,
  pending, onPrepare }: {
  targets: AssistantAssignmentTarget[]; initialBody?: string; selector?: string;
  expanded?: boolean; pending: boolean; onPrepare: (target: AssistantAssignmentTarget, body: string) => void;
}) {
  const id = useId();
  const [selected, setSelected] = useState(() => {
    const match = selectAssistantAssignmentTarget(targets, selector);
    return match ? match.workspaceId + ':' + match.assignmentId : '';
  });
  const [body, setBody] = useState(initialBody);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(expanded);
  if (!targets.length) return null;
  return <details open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>繳交文字作業</summary>
    <form onSubmit={event => {
      event.preventDefault();
      if (pending) return;
      const target = targets.find(t => t.workspaceId + ':' + t.assignmentId === selected);
      if (!target) { setError('請選擇要繳交的作業。'); return; }
      try {
        const task = parseAssistantAssignmentSubmissionTask({
          workspaceId: target.workspaceId, assignmentId: target.assignmentId, body,
        });
        setError(''); onPrepare(target, task.body);
      } catch { setError('請填入要繳交的文字，最多 8,000 字。'); }
    }}>
      <Select label="作業" id={id + '-target'} value={selected} disabled={pending}
        placeholder="選擇作業" onChange={event => setSelected(event.target.value)}
        options={targets.map(target => ({ value: target.workspaceId + ':' + target.assignmentId,
          label: target.courseTitle + '／' + target.assignmentTitle }))} />
      <Textarea label="繳交內容" id={id + '-body'} value={body} maxLength={8000} rows={7} disabled={pending}
        onChange={event => setBody(event.target.value)} aria-describedby={error ? id + '-error' : undefined} />
      {error && <p id={id + '-error'} role="alert">{error}</p>}
      <button className={styles.primary} type="submit" disabled={pending}>核對繳交內容</button>
    </form>
  </details>;
}
