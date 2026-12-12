import type { V2ActionState, V2ActionStates, V2Card, V2Turn } from './types';

/** A request deadline must not abort the whole account/school conversation. */
export async function withAssistantRequestDeadline<T>(
  lifetime: AbortSignal,
  milliseconds: number,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (lifetime.aborted) throw new Error('已取消');
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop: () => void = () => {};
  let failure: Error | undefined;
  const stopped = new Promise<never>((_resolve, reject) => {
    const fail = (message: string) => {
      if (failure) return;
      // Abort listeners can synchronously settle the transport promise. Record
      // the stop first so a stale success cannot win the cancellation race.
      failure = new Error(message);
      reject(failure);
      controller.abort();
    };
    stop = () => fail('已取消');
    lifetime.addEventListener('abort', stop, { once: true });
    timer = setTimeout(
      () => fail('連線逾時，請核對原操作結果；目前不會自動重新送出。'),
      milliseconds,
    );
  });
  try {
    let pending: Promise<T>;
    try {
      pending = work(controller.signal);
    } catch (error) {
      // Observe both promises even if work cancels the scope and throws.
      pending = Promise.reject(error);
    }
    try {
      const result = await Promise.race([stopped, pending]);
      if (failure) throw failure;
      return result;
    } catch (error) {
      throw failure ?? error;
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    lifetime.removeEventListener('abort', stop);
  }
}

export function calendarExpectation(card: V2Card) {
  if (card.tool !== 'propose_personal_event') throw new Error('這張確認卡不是個人行程。');
  return {
    schoolId: card.schoolId,
    mutationId: card.mutationId,
    event: card.args,
    storage: 'synced' as const,
  };
}

export function canConfirmAction(state: V2ActionState | undefined): boolean {
  return !state || state.status === 'blocked' || (state.status === 'absent' && state.retryable);
}

/** A saved event can still need device or follow-up recovery before its next step. */
export function isAssistantCalendarActionReady(state: V2ActionState | undefined): boolean {
  return state?.status === 'verified' && state.local === 'ready' && !state.verificationWarning;
}

export function priorCalendarActionsVerified(
  cards: V2Card[],
  index: number,
  states: V2ActionStates,
): boolean {
  return cards.slice(0, index).every((card) =>
    card.tool !== 'propose_personal_event' || isAssistantCalendarActionReady(states[card.mutationId]),
  );
}

/** Reconcile the original unresolved action, never a newly generated replacement. */
export function firstUnverifiedCalendarAction(
  cards: V2Card[],
  index: number,
  states: V2ActionStates,
): V2Card | undefined {
  return cards.slice(0, index).find((card) =>
    card.tool === 'propose_personal_event' && !isAssistantCalendarActionReady(states[card.mutationId]));
}

/** Explain the first unresolved calendar dependency without treating it as permission to retry. */
export function priorCalendarActionHint(
  cards: V2Card[],
  index: number,
  states: V2ActionStates,
): string | null {
  const previous = firstUnverifiedCalendarAction(cards, index, states);
  if (!previous) return null;
  const state = states[previous.mutationId];
  if (state?.status === 'cancelled' || state?.status === 'superseded')
    return '前一筆個人行程已停止或被新提議取代。舊計畫不能繼續，請重新規劃後續步驟。';
  if (state?.status === 'conflict')
    return '前一筆個人行程與現有紀錄不一致。請先核對個人行事曆，再重新規劃後續步驟，避免重複建立。';
  if (state?.status === 'unknown' || state?.status === 'checking' || state?.status === 'executing')
    return '前一筆個人行程結果尚未核對，請先讀回原結果。這一步不會自動繼續或重新送出。';
  if (state?.status === 'verified')
    return '前一筆行程已儲存，裝置資料或安排追蹤仍待核對。請先重新核對原操作，再繼續下一步。';
  return '前一筆個人行程尚未確認建立。請先完成並讀回前一筆，無法建立時須重新規劃後續步驟。';
}

/** Only observed results enter memory. Tokens, row IDs and source text stay in the UI. */
export function assistantAnswerWithExecution(turn: V2Turn, states: V2ActionStates): string {
  const calendar = turn.reply.cards.filter((card) => card.tool === 'propose_personal_event');
  const verified = calendar.filter((card) => states[card.mutationId]?.status === 'verified').length;
  const unknown = calendar.filter((card) => ['unknown', 'executing', 'checking'].includes(states[card.mutationId]?.status)).length;
  const submissions = turn.reply.cards.filter(card => card.tool === 'propose_assignment_submission');
  const summary = calendar.length
    ? `個人行程共 ${calendar.length} 項：已儲存並讀回核對 ${verified} 項，結果未明 ${unknown} 項，其餘未完成或已撤銷。結果未明不得視為完成或重新建立。`
    : submissions.length ? `作業 ${submissions.length} 項，已繳交並讀回核對 ${submissions.filter(card => states[card.mutationId]?.status === 'submitted').length} 項。`
      : '服務入口準備結果不代表服務交易已完成。';
  const results = turn.reply.cards.flatMap((card) => {
    const state = states[card.mutationId];
    if (!state) return [];
    if (state.status === 'submitted')
      return [`已繳交使用者提供的作業原文，並於 ${state.receipt.verifiedAt} 讀回核對。${state.verificationWarning ? '後續核對尚未完成，保留的是先前的核對結果。' : ''}`];
    if (state.status === 'verified') {
      const event = state.receipt.record;
      return [`已讀回核對並儲存個人行程「${event.title}」：${event.date} ${event.allDay ? '全天' : `${event.startTime}–${event.endTime}`}。${state.local === 'unavailable' ? '帳號已儲存，此裝置尚未讀回或更新，不能宣稱本機已可見。' : ''}${state.verificationWarning ? `後續核對或安排追蹤尚未完成，保留的是 ${state.receipt.verifiedAt} 的核對結果。` : ''}這是行程儲存結果，沒有設定推播，也不代表作業已完成或繳交。`];
    }
    if (state.status === 'unknown' || state.status === 'checking' || state.status === 'executing')
      return ['這筆操作結果尚未核對，不能宣稱已完成，也不能重新建立同一個安排。'];
    if (state.status === 'cancelled') return ['這份未執行的提議已撤銷，沒有刪除任何已建立的行程。'];
    if (state.status === 'handoff') return ['已備妥服務入口，服務中的提交、付款等操作尚未核對完成。'];
    if (state.status === 'conflict') return ['原提議與現有紀錄不一致，沒有覆寫現有資料。'];
    return ['這份提議尚未核對為完成。'];
  });
  // Put execution facts first: the server deliberately trims history to a small budget.
  return results.length
    ? `系統操作狀態：${summary}\n${results.join('\n')}\n\n原先回覆：${turn.reply.answer}`.slice(0, 4000)
    : turn.reply.answer;
}
