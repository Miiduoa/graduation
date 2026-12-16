import { parseAssistantAssignmentSubmissionArgs, parseAssistantAssignmentSubmissionResult } from '@campus/shared/src/assistantAssignmentSubmission';
import { parseAssistantCalendarReceipt } from '@campus/shared/src/assistantExecution';
import { parseAssistantTaskPlan, type AssistantTaskStep } from '@campus/shared/src/assistantTaskPlan';
import { isAssistantCalendarActionReady } from './execution';
import type { V2ActionState, V2ActionStates, V2Card, V2Turn } from './types';

export type AssistantTaskDisplayStatus = AssistantTaskStep['status'] | 'working' | 'unknown' | 'stopped';
export type AssistantTaskDisplayStep = { step: AssistantTaskStep; status: AssistantTaskDisplayStatus; summary: string };

export const ASSISTANT_TASK_STATUS_LABELS: Record<AssistantTaskDisplayStatus, string> = {
  completed: '已完成',
  ready: '待確認',
  partial: '部分完成',
  blocked: '尚未完成',
  handoff: '開啟服務',
  working: '核對中',
  unknown: '待核對',
  stopped: '已停止',
};

export function hasMatchingCalendarReceipt(card: V2Card, state: V2ActionState | undefined): boolean {
  if (card.tool !== 'propose_personal_event' || state?.status !== 'verified') return false;
  try {
    parseAssistantCalendarReceipt(state.receipt, {
      schoolId: card.schoolId, mutationId: card.mutationId, event: card.args, storage: 'synced',
    });
    return true;
  } catch { return false; }
}

function hasMatchingAssignmentReceipt(card: V2Card, state: V2ActionState): boolean {
  if (card.tool !== 'propose_assignment_submission' || state.status !== 'submitted') return false;
  try {
    // The live submission state already validated the authenticated account.
    // Re-check the receipt against this exact card before showing completion.
    return parseAssistantAssignmentSubmissionResult(state.receipt, {
      schoolId: card.schoolId, mutationId: card.mutationId,
      platformAccountId: state.receipt.platformAccountId,
      args: parseAssistantAssignmentSubmissionArgs(card.args),
    }).status === 'verified';
  } catch { return false; }
}

export function assistantActionDisplayStatus(card: V2Card, state: V2ActionState | undefined): AssistantTaskDisplayStatus {
  if (!state) return 'ready';
  // Only this calendar card's exact receipt plus local readiness establishes
  // completion. The same proof also guards partial-success wording below.
  if (state.status === 'verified')
    return hasMatchingCalendarReceipt(card, state) && isAssistantCalendarActionReady(state) ? 'completed' : 'unknown';
  if (state.status === 'submitted') return hasMatchingAssignmentReceipt(card, state) ? 'completed' : 'unknown';
  if (state.status === 'handoff')
    return card.tool === 'propose_open_page' || card.tool === 'propose_food_order' ? 'handoff' : 'unknown';
  if (state.status === 'executing' || state.status === 'checking') return 'working';
  if (state.status === 'unknown' || state.status === 'conflict' ||
      (card.tool === 'propose_assignment_submission' && (state.status === 'historical' || state.status === 'absent'))) return 'unknown';
  if (state.status === 'cancelled' || state.status === 'superseded') return 'stopped';
  return 'blocked';
}

export type AssistantTaskTarget = { turnIndex: number } & (
  | { kind: 'card'; cardIndex: number }
  | { kind: 'step'; stepIndex: number }
);
export type AssistantTaskNavigationItem = {
  key: string;
  title: string;
  status: AssistantTaskDisplayStatus;
  target: AssistantTaskTarget;
  cards?: AssistantTaskNavigationItem[];
};

/** Navigation is derived from the same validated plan and receipt rules as the
 * thread. It never adds a confirmation, retry, source URL or network request. */
export function assistantTaskNavigation(
  turns: V2Turn[], states: V2ActionStates, schoolId?: string,
): AssistantTaskNavigationItem[] {
  return turns.flatMap((turn, turnIndex) => {
    if (turn.reply.simulation || turn.reply.demo) return [];
    const cards = turn.reply.cards;
    const covered = new Set<number>();
    const cardItem = (cardIndex: number): AssistantTaskNavigationItem => {
      const card = cards[cardIndex];
      const supported = ['propose_personal_event', 'propose_food_order', 'propose_open_page', 'propose_assignment_submission'].includes(card.tool);
      const state = Object.prototype.hasOwnProperty.call(states, card.mutationId) ? states[card.mutationId] : undefined;
      return {
        key: `card:${turnIndex}:${cardIndex}`,
        title: supported
          ? (typeof card.args.title === 'string' && card.args.title.trim() ? card.args.title : card.destination)
          : '無法確認的任務',
        status: supported ? assistantActionDisplayStatus(card, state) : 'blocked',
        target: { kind: 'card', turnIndex, cardIndex },
      };
    };
    const steps = parseAssistantTaskPlan(turn.reply.taskPlan)?.steps ?? [];
    const items: AssistantTaskNavigationItem[] = [];
    steps.forEach((step, stepIndex) => {
      if (schoolId && cards.some(card => step.cardIds?.includes(card.mutationId) && card.schoolId !== schoolId)) return;
      const display = assistantTaskDisplayStep(step, cards, states);
      const matches = (step.cardIds ?? []).map((id) => cards.flatMap((card, index) => card.mutationId === id ? [index] : []));
      // Ambiguous or missing bindings remain on the task's explanation. Do not
      // guess a confirmation target from an untrusted or incomplete plan.
      const indices = matches.every((found) => found.length === 1) ? matches.flat() : [];
      indices.forEach((index) => covered.add(index));
      items.push({
        key: `step:${turnIndex}:${stepIndex}`,
        title: step.label,
        status: display.status,
        target: indices.length === 1
          ? { kind: 'card', turnIndex, cardIndex: indices[0] }
          : { kind: 'step', turnIndex, stepIndex },
        ...(indices.length > 1 ? { cards: indices.map(cardItem) } : {}),
      });
    });
    cards.forEach((card, index) => {
      if (!covered.has(index) && (!schoolId || card.schoolId === schoolId)) items.push(cardItem(index));
    });
    return items;
  });
}

export function assistantTaskDisplayStep(step: AssistantTaskStep, cards: V2Card[], states: V2ActionStates): AssistantTaskDisplayStep {
  const ids = step.cardIds ?? [];
  if (!ids.length) return step.status === 'ready'
    ? { step, status: 'blocked', summary: '確認內容尚未備妥，請重新提出這個任務。' }
    : { step, status: step.status, summary: step.summary };
  const selected = ids.map((id) => cards.filter((card) => card.mutationId === id));
  if (selected.some((matches) => matches.length !== 1 ||
      !['propose_personal_event', 'propose_food_order', 'propose_open_page'].includes(matches[0].tool))) {
    return { step, status: 'blocked', summary: '無法對應這個任務的確認內容，請重新核對。' };
  }
  const entries = selected.map(([card]) => {
    const state = Object.prototype.hasOwnProperty.call(states, card.mutationId) ? states[card.mutationId] : undefined;
    return { status: assistantActionDisplayStatus(card, state), localPending:
      state?.status === 'verified' && state.local === 'unavailable' && hasMatchingCalendarReceipt(card, state) };
  });
  const count = (status: AssistantTaskDisplayStatus) => entries.filter((entry) => entry.status === status).length;
  const completed = count('completed');
  const prefix = completed ? `已讀回核對 ${completed}/${entries.length} 筆個人行程。` : '';
  if (completed === entries.length) {
    return { step, status: step.status === 'partial' ? 'partial' : 'completed',
      summary: prefix + '已加入個人行事曆。' +
        (step.status === 'partial' ? `原任務仍有未完成部分：${step.summary}` : '') };
  }
  if (count('working')) return { step, status: 'working', summary: prefix + '正在核對原操作的執行結果。' };
  if (count('unknown')) return { step, status: completed ? 'partial' : 'unknown',
    summary: prefix + (entries.filter(({ status }) => status === 'unknown').every(({ localPending }) => localPending)
      ? '帳號已儲存，此裝置尚未更新。請從下方確認卡核對原結果，不需重新建立行程。'
      : '另有操作結果尚未核對，請從下方確認卡查核原結果。') };
  if (count('stopped') === entries.length) return { step, status: 'stopped',
    summary: '這份提議已撤銷或被新提議取代，沒有刪除已建立的行程。' };
  if (count('handoff') === entries.length) return { step, status: 'handoff',
    summary: '服務入口已備妥，請在服務頁面完成後續操作。' };
  if (completed || count('handoff') || count('stopped')) return { step, status: 'partial',
    summary: prefix + '其餘操作尚未完成，請逐項查看下方確認卡。' };
  if (count('blocked')) return { step, status: 'blocked',
    summary: '這一步尚未完成，請查看下方確認卡的原因。' };
  return { step, status: step.status === 'partial' ? 'partial' : 'ready', summary: step.summary };
}
