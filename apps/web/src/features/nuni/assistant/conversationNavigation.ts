import { canConfirmAction } from './execution';
import { hasUnresolvedAssistantAction } from './planRevision';
import type { V2ActionStates, V2Turn } from './types';

/** Moving a conversation must never detach an operation that still needs a decision or readback. */
export function conversationNavigationBlock(
  turns: V2Turn[],
  states: V2ActionStates,
  options: { pending: boolean; journalReady: boolean; recoveredDraft: boolean },
): string {
  if (options.pending) return '這次處理完成後，就能切換對話。';
  if (!options.journalReady) return '正在找回先前操作，完成核對後就能切換對話。';
  if (hasUnresolvedAssistantAction(states)) return '請先核對目前操作的結果，再切換對話。';
  if (turns.some((turn) => turn.reply.cards.some((card) => canConfirmAction(states[card.mutationId]))))
    return '請先確認或取消目前的操作卡，再切換對話。';
  if (options.recoveredDraft) return '請先處理找回的修改草稿，再切換對話。';
  return '';
}

export function conversationTitle(turns: V2Turn[], draft: string): string {
  const text = turns.find((turn) => turn.question.trim())?.question || draft;
  return text.trim().replace(/\s+/g, ' ').slice(0, 60) || '新對話';
}

export type AssistantConversationNavigation = {
  activeId: string;
  items: Array<{ id: string; title: string }>;
  blockedReason: string;
  onCreate: () => void;
  onSelect: (id: string, turnIndex?: number) => void;
  initialTurn?: number;
  taskScope?: {
    accountId: string;
    schoolId: string;
    previous: Array<{ id: string; turns: V2Turn[]; states: V2ActionStates }>;
  };
};
