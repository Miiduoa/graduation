import { parseAssistantTaskPlan } from '@campus/shared/src/assistantTaskPlan';
import {
  parseAssistantAssignmentSubmissionArgs,
  parseAssistantAssignmentSubmissionResult,
} from '@campus/shared/src/assistantAssignmentSubmission';
import {
  assistantTaskDisplayStep as displayStep, hasMatchingCalendarReceipt, ASSISTANT_TASK_STATUS_LABELS as STATUS_LABELS,
} from './taskPresentation';
import type { V2ActionState, V2ActionStates, V2Card, V2Turn } from './types';

type Scope = { schoolId: string; accountId: string };
type RecordStatus = { label: string; completed: boolean };
export type TaskRecord = RecordStatus & {
  title: string;
  turnIndex: number;
  conversationId: string;
};

const pending = (label: string): RecordStatus => ({ label, completed: false });

export function cardStatus(card: V2Card, state: V2ActionState | undefined, scope?: Scope): RecordStatus {
  if (!state) return pending('待確認');
  if (scope && scope.schoolId !== card.schoolId) return pending('待核對');
  switch (state.status) {
    case 'executing':
      return pending('處理中');
    case 'checking':
      return pending('核對中');
    case 'unknown':
      return pending('結果待核對');
    case 'blocked':
      return pending('需要處理');
    case 'conflict':
      return pending('內容有變動');
    case 'absent':
      return pending('尚未完成');
    case 'cancelled':
      return pending('已取消');
    case 'superseded':
      return pending('已更新提議');
    case 'handoff':
      return pending('待接續');
    case 'historical':
      return pending('原操作已結束');
    case 'verified':
      if (!hasMatchingCalendarReceipt(card, state)) return pending('待核對');
      if (state.verificationWarning || state.local !== 'ready') return pending('部分完成');
      return { label: '已核對', completed: true };
    case 'submitted':
      if (!scope || card.tool !== 'propose_assignment_submission') return pending('待核對');
      try {
        const receipt = parseAssistantAssignmentSubmissionResult(state.receipt, {
          schoolId: scope.schoolId,
          platformAccountId: scope.accountId,
          mutationId: card.mutationId,
          args: parseAssistantAssignmentSubmissionArgs(card.args),
        });
        if (receipt.status !== 'verified') return pending('待核對');
        return state.verificationWarning
          ? pending('部分完成')
          : { label: '已繳交', completed: true };
      } catch {
        return pending('待核對');
      }
  }
}

/** Derived from the mounted session. No extra copy of questions, attachments or signed tokens. */
export function taskRecords(
  conversationId: string,
  turns: V2Turn[],
  states: V2ActionStates,
  scope?: Scope,
) {
  const records: TaskRecord[] = [];
  for (let turnIndex = turns.length - 1; turnIndex >= 0; turnIndex--) {
    const { reply } = turns[turnIndex];
    if (reply.simulation || reply.demo) continue;
    const plan = parseAssistantTaskPlan(reply.taskPlan);
    const grouped = new Set<string>();
    for (const step of plan?.steps ?? []) {
      const ids = step.cardIds ?? [];
      const linked = reply.cards.filter((card) => ids.includes(card.mutationId));
      if (scope && linked.some((card) => card.schoolId !== scope.schoolId)) continue;
      const result = displayStep(step, reply.cards, states);
      ids.forEach((id) => grouped.add(id));
      records.push({
        conversationId,
        turnIndex,
        title: step.label,
        label: STATUS_LABELS[result.status],
        completed: result.status === 'completed',
      });
    }
    for (const card of reply.cards) {
      if (grouped.has(card.mutationId) || (scope && card.schoolId !== scope.schoolId)) continue;
      const title =
        typeof card.args.title === 'string' && card.args.title.trim()
          ? card.args.title
          : card.destination;
      records.push({
        conversationId,
        turnIndex,
        title,
        ...cardStatus(card, states[card.mutationId], scope),
      });
    }
  }
  return records;
}
