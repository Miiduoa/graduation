/**
 * 把這台手機找回的助理行程紀錄（單筆行程與多筆安排）整理成任務紀錄列（Figma M19）。
 * 只讀 useAssistantCalendarRecovery 已找回並核對的結果，不建立、不重送。
 */
import {
  assistantBatchProgressLine,
  assistantEventTimeLabel,
  type AssistantTaskLogItem,
  type AssistantTaskLogStatus,
} from '@campus/shared/src/assistantTaskLog';
import type { AssistantCalendarTask } from '../services/assistantCalendarExecution';
import type { AssistantCalendarBatchView } from '../services/assistantCalendarBatchExecution';

export function assistantTaskStatus(task: AssistantCalendarTask): AssistantTaskLogStatus {
  switch (task.state) {
    case 'review':
      return 'pending';
    case 'saving':
    case 'checking':
      return 'checking';
    case 'verified':
      return 'done';
    case 'unknown':
      return 'needsCheck';
    case 'blocked':
      return 'blocked';
    case 'cancelled':
      return 'cancelled';
  }
}

export function assistantBatchStatus(batch: AssistantCalendarBatchView): AssistantTaskLogStatus {
  const { verified, total } = batch.progress;
  if (batch.checking || batch.state === 'running') return 'checking';
  if (batch.state === 'completed') return verified >= total ? 'done' : 'needsCheck';
  if (batch.state === 'cancelled') return verified > 0 && verified < total ? 'partial' : 'cancelled';
  if (verified > 0) return 'partial';
  return batch.state === 'paused' ? 'needsCheck' : 'pending';
}

export function assistantBatchTitle(batch: AssistantCalendarBatchView): string {
  const first = batch.steps[0]?.event.title ?? '多筆行程';
  return batch.steps.length > 1 ? `${first} 等 ${batch.steps.length} 段行程` : first;
}

/** 多筆安排裡已記錄的單筆操作，只在安排內顯示，不另列一筆。 */
function batchOperationIds(batches: readonly AssistantCalendarBatchView[]): Set<string> {
  return new Set(
    batches.flatMap((batch) =>
      batch.steps.flatMap((step) =>
        step.state === 'recorded' ? [step.task.proposal.mutationId] : [],
      ),
    ),
  );
}

export function assistantTaskLogItems(
  tasks: readonly AssistantCalendarTask[],
  batches: readonly AssistantCalendarBatchView[],
): AssistantTaskLogItem[] {
  const inBatch = batchOperationIds(batches);
  return [
    ...batches.map((batch) => ({
      id: batch.plan.id,
      kind: 'batch' as const,
      title: assistantBatchTitle(batch),
      status: assistantBatchStatus(batch),
      statusLine: assistantBatchProgressLine(batch.progress.verified, batch.progress.total),
      updatedAt: batch.plan.cancelledAt ?? batch.plan.createdAt,
    })),
    ...tasks
      .filter(
        (task) =>
          !inBatch.has(task.proposal.mutationId) && task.proposal.origin?.kind !== 'batch-step',
      )
      .map((task) => ({
        id: task.proposal.mutationId,
        kind: 'event' as const,
        title: task.proposal.event.title,
        status: assistantTaskStatus(task),
        statusLine: assistantEventTimeLabel(task.proposal.event),
        updatedAt: task.proposal.createdAt,
      })),
  ];
}
