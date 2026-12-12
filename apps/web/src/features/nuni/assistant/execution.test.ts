import { createAssistantCalendarReceipt } from '@campus/shared/src/assistantExecution';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canConfirmAction, firstUnverifiedCalendarAction, isAssistantCalendarActionReady,
  assistantExecutionFollowupAnswer, assistantExecutionFollowupSource, assistantExecutionNeedsReadback,
  priorCalendarActionHint, priorCalendarActionsVerified,
  withAssistantRequestDeadline,
} from './execution';
import type { V2ActionState, V2ActionStates, V2Card, V2Turn } from './types';

afterEach(() => vi.useRealTimers());

it('releases a hung request at its own deadline without cancelling the conversation', async () => {
  vi.useFakeTimers();
  const lifetime = new AbortController();
  let requestSignal!: AbortSignal;
  let finish!: (value: string) => void;
  const outcome = withAssistantRequestDeadline(lifetime.signal, 15000, (signal) => {
    requestSignal = signal;
    return new Promise<string>((resolve) => { finish = resolve; });
  }).catch((error: Error) => error);
  await vi.advanceTimersByTimeAsync(15000);
  expect(await outcome).toBeInstanceOf(Error);
  expect((await outcome as Error).message).toContain('連線逾時');
  expect(requestSignal.aborted).toBe(true);
  expect(lifetime.signal.aborted).toBe(false);
  finish('late success');
  expect(await outcome).toBeInstanceOf(Error);
  expect(await withAssistantRequestDeadline(lifetime.signal, 15000, async () => 'later read')).toBe('later read');
  expect(vi.getTimerCount()).toBe(0);
});

it('stops an old scope immediately even when the transport ignores AbortSignal', async () => {
  vi.useFakeTimers();
  const lifetime = new AbortController();
  let requestSignal!: AbortSignal;
  const outcome = withAssistantRequestDeadline(lifetime.signal, 15000, (signal) => {
    requestSignal = signal;
    return new Promise<string>(() => {});
  }).catch((error: Error) => error);
  lifetime.abort();
  expect((await outcome as Error).message).toBe('已取消');
  expect(requestSignal.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  const work = vi.fn();
  await expect(withAssistantRequestDeadline(lifetime.signal, 15000, work)).rejects.toThrow('已取消');
  expect(work).not.toHaveBeenCalled();
});

it('clears its deadline after a completed request', async () => {
  vi.useFakeTimers();
  const lifetime = new AbortController();
  expect(await withAssistantRequestDeadline(lifetime.signal, 15000, async () => 1)).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['cancel', 'timeout'] as const)(
  'ignores a stale success delivered by the transport abort listener on %s',
  async (mode) => {
    vi.useFakeTimers();
    const lifetime = new AbortController();
    const outcome = withAssistantRequestDeadline(lifetime.signal, 15000, (signal) =>
      new Promise<string>((resolve) => {
        signal.addEventListener('abort', () => resolve('stale success'), { once: true });
      }),
    );
    const rejected = expect(outcome).rejects.toThrow(mode === 'cancel' ? '已取消' : '連線逾時');
    if (mode === 'cancel') lifetime.abort();
    else await vi.advanceTimersByTimeAsync(15000);
    await rejected;
    expect(lifetime.signal.aborted).toBe(mode === 'cancel');
    expect(vi.getTimerCount()).toBe(0);
  },
);

it('does not publish an already-settled response after the lifetime is cancelled', async () => {
  vi.useFakeTimers();
  const lifetime = new AbortController();
  const outcome = withAssistantRequestDeadline(lifetime.signal, 15000, () => Promise.resolve('old account'));
  const rejected = expect(outcome).rejects.toThrow('已取消');
  lifetime.abort();
  await rejected;
  expect(vi.getTimerCount()).toBe(0);
});

it('preserves the deadline reason instead of a transport abort error', async () => {
  vi.useFakeTimers();
  const lifetime = new AbortController();
  const outcome = withAssistantRequestDeadline(lifetime.signal, 15000, (signal) =>
    new Promise<string>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('transport aborted')), { once: true });
    }),
  );
  const rejected = expect(outcome).rejects.toThrow('連線逾時');
  await vi.advanceTimersByTimeAsync(15000);
  await rejected;
  expect(lifetime.signal.aborted).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['resolve', 'throw'] as const)(
  'handles a synchronous scope change followed by transport %s',
  async (mode) => {
    vi.useFakeTimers();
    const lifetime = new AbortController();
    const outcome = withAssistantRequestDeadline(lifetime.signal, 15000, () => {
      lifetime.abort();
      if (mode === 'throw') throw new Error('transport failed');
      return Promise.resolve('stale success');
    });
    await expect(outcome).rejects.toThrow('已取消');
    expect(vi.getTimerCount()).toBe(0);
  },
);

it('preserves ordinary transport failures when the lifetime remains active', async () => {
  vi.useFakeTimers();
  const lifetime = new AbortController();
  const failure = new Error('ordinary transport failure');
  await expect(withAssistantRequestDeadline(lifetime.signal, 15000, () => Promise.reject(failure)))
    .rejects.toBe(failure);
  expect(lifetime.signal.aborted).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

const calendarCard = (mutationId: string): V2Card => ({
  tool: 'propose_personal_event', token: 'signed-' + mutationId, mutationId, schoolId: 'pu',
  destination: '個人行事曆', coursework: true,
  args: { title: '準備資料庫作業', date: '2030-11-04', allDay: false, startTime: '11:00', endTime: '11:30' },
});
type VerifiedState = Extract<V2ActionState, { status: 'verified' }>;
function verified(card: V2Card): VerifiedState {
  return {
    status: 'verified', local: 'ready', receipt: createAssistantCalendarReceipt({
      schoolId: card.schoolId, mutationId: card.mutationId, event: card.args, storage: 'synced',
      revision: 1, verifiedAt: '2030-11-04T02:30:00.000Z',
      record: { ...card.args, id: card.mutationId, batchId: card.mutationId, kind: 'events',
        schoolId: card.schoolId, academicYear: '', semester: '', importedAt: '2030-11-04T02:29:00.000Z',
        source: { type: 'paste', line: 1, rawText: '', name: '助理確認' } },
    }),
  };
}
const incompleteReadbacks: { name: string; patch: Partial<VerifiedState> }[] = [
  { name: 'local mirror unavailable', patch: { local: 'unavailable', localMessage: '此裝置尚未更新' } },
  { name: 'follow-up verification warning', patch: { verificationWarning: '安排追蹤尚未接續' } },
  { name: 'local mirror and follow-up unavailable', patch: {
    local: 'unavailable', localMessage: '此裝置尚未更新', verificationWarning: '這次查核未完成',
  } },
];

describe('calendar confirmation dependencies', () => {
  it('allows the next calendar action only after preceding receipts are locally ready without warnings', () => {
    const first = calendarCard('calendar-ready-first'), next = calendarCard('calendar-ready-next');
    const states: V2ActionStates = { [first.mutationId]: verified(first) };
    expect(isAssistantCalendarActionReady(states[first.mutationId])).toBe(true);
    expect(isAssistantCalendarActionReady(undefined)).toBe(false);
    expect(priorCalendarActionsVerified([first, next], 1, states)).toBe(true);
    expect(firstUnverifiedCalendarAction([first, next], 1, states)).toBeUndefined();
    expect(canConfirmAction(states[first.mutationId])).toBe(false);
    expect(canConfirmAction(states[next.mutationId])).toBe(true);
  });

  it.each(incompleteReadbacks)('keeps $name on the original read-only recheck and blocks the next confirmation', ({ patch }) => {
    const settled = calendarCard('calendar-settled');
    const original = calendarCard('calendar-original');
    const next = calendarCard('calendar-next');
    const page: V2Card = { tool: 'propose_open_page', args: { page: 'calendar' },
      mutationId: 'page-calendar', schoolId: 'pu', token: 'signed-page-calendar', destination: '/calendar' };
    const state: VerifiedState = { ...verified(original), ...patch };
    const states: V2ActionStates = { [settled.mutationId]: verified(settled), [original.mutationId]: state };
    const cards = [settled, page, original, next];
    const before = JSON.stringify({ cards, states });

    // A server receipt is retained evidence, never permission to submit it again.
    expect(canConfirmAction(state)).toBe(false);
    expect(isAssistantCalendarActionReady(state)).toBe(false);
    expect(priorCalendarActionsVerified(cards, 3, states)).toBe(false);
    expect(firstUnverifiedCalendarAction(cards, 3, states)).toBe(original);
    expect(priorCalendarActionHint(cards, 3, states)).toContain('已儲存');
    expect(priorCalendarActionHint(cards, 3, states)).toContain('重新核對原操作');
    expect(state.receipt.mutationId).toBe(original.mutationId);
    expect(JSON.stringify({ cards, states })).toBe(before);

    // Only a completed recheck of this same action clears the dependency.
    const checked: V2ActionStates = {
      ...states, [original.mutationId]: { status: 'verified', local: 'ready', receipt: state.receipt },
    };
    expect(priorCalendarActionsVerified(cards, 3, checked)).toBe(true);
    expect(firstUnverifiedCalendarAction(cards, 3, checked)).toBeUndefined();
    expect(isAssistantCalendarActionReady(checked[original.mutationId])).toBe(true);
    expect(priorCalendarActionHint(cards, 3, checked)).toBeNull();
    expect(canConfirmAction(checked[original.mutationId])).toBe(false);
  });
});

describe('literal execution follow-up', () => {
  const scope = { schoolId: 'pu', accountId: 'pa_33333333-3333-4333-8333-333333333333' };
  const turn = (cards: V2Card[]): V2Turn => ({
    question: '幫我安排', reply: { answer: '模型宣稱全部已完成，已設定通知', cards, steps: [] },
  });

  it('selects the latest original operation across status replies without reviving an older foreign result', () => {
    const first = turn([calendarCard('first-operation')]);
    const latest = turn([calendarCard('latest-operation')]);
    const status: V2Turn = { question: '剛才有完成嗎', reply: { answer: '核對結果', steps: [], cards: [], dataRead: true } };
    expect(assistantExecutionFollowupSource([first, latest, status], 'pu')).toBe(latest);
    const foreign = turn([{ ...calendarCard('foreign-operation'), schoolId: 'nthu' }]);
    expect(assistantExecutionFollowupSource([first, foreign, status], 'pu')).toBeUndefined();
  });

  it('does not mistake an unfinished assignment draft for an earlier completed calendar', () => {
    const draft: V2Turn = { question: '幫我繳交作業', reply: { answer: '', cards: [], steps: [],
      assignmentDraft: { targets: [], body: '', selector: '', partial: false } } };
    const source = assistantExecutionFollowupSource([turn([calendarCard('older-operation')]), draft], 'pu');
    expect(assistantExecutionFollowupAnswer(source, {}, scope)).toContain('還在準備內容');
  });

  it.each([
    { question: '改查未交作業', answer: '目前沒有尚未繳交的作業。' },
    { question: '幫我處理另一件事情', answer: '這項操作尚未接通。' },
    { question: '幫我繳交新的作業', answer: '請先開啟作業讀取權限。' },
  ])('does not skip the newer request $question to reuse an old operation', ({ question, answer }) => {
    const older = turn([calendarCard('older-operation')]);
    const latest: V2Turn = { question, reply: { answer, cards: [], steps: [], dataRead: true } };
    const followup: V2Turn = { question: '繼續', reply: { answer: '', cards: [], steps: [], dataRead: true } };
    expect(assistantExecutionFollowupSource([older, latest, followup], 'pu')).toBeUndefined();
  });

  it('honours a newer request boundary even when failure or cancellation appended no result', () => {
    const older = turn([calendarCard('older-operation')]);
    const followup: V2Turn = { question: '剛才有完成嗎', reply: { answer: '', cards: [], steps: [], dataRead: true } };
    expect(assistantExecutionFollowupSource([older], 'pu', 1)).toBeUndefined();
    expect(assistantExecutionFollowupSource([older, followup], 'pu', 1)).toBeUndefined();
    const latest = turn([calendarCard('latest-operation')]);
    expect(assistantExecutionFollowupSource([older, latest, followup], 'pu', 1)).toBe(latest);
    for (const boundary of [-1, 0.5, 4, NaN])
      expect(assistantExecutionFollowupSource([older], 'pu', boundary)).toBeUndefined();
  });

  it('keeps same-request TronClass supplements with their planner without crossing an unrelated request', () => {
    const older = turn([calendarCard('older-operation')]);
    const planner = { ...turn([calendarCard('latest-operation')]), question: '查作業並安排複習' };
    const supplement: V2Turn = { question: '查作業', reply: { answer: '', cards: [], steps: [], dataRead: true },
      tronClass: { compoundQuestion: planner.question } };
    const followup: V2Turn = { question: '繼續', reply: { answer: '', cards: [], steps: [], dataRead: true } };
    expect(assistantExecutionFollowupSource([older, planner, supplement, followup], 'pu', 1)).toBe(planner);
    expect(assistantExecutionFollowupSource([older, supplement, followup], 'pu')).toBeUndefined();
    const unrelated: V2Turn = { question: '換一件事', reply: { answer: '', cards: [], steps: [] } };
    expect(assistantExecutionFollowupSource([planner, unrelated, supplement, followup], 'pu')).toBeUndefined();
  });

  it('reports a verified receipt with its timestamp and leaves reminder completion unclaimed', () => {
    const card = calendarCard('verified-operation');
    const answer = assistantExecutionFollowupAnswer(turn([card]), { [card.mutationId]: verified(card) }, scope);
    expect(answer).toContain('已儲存並讀回確認');
    expect(answer).toContain('最後核對：2030/11/4 上午10:30:00');
    expect(answer).toContain('尚未設定裝置提醒');
    expect(answer).not.toContain('模型宣稱');
    expect(answer).not.toContain(card.token);
    expect(answer).not.toContain(card.mutationId);
  });

  it('rejects a different operation receipt even when a state was labelled verified', () => {
    const card = calendarCard('original-operation'), other = calendarCard('another-operation');
    const answer = assistantExecutionFollowupAnswer(turn([card]), { [card.mutationId]: verified(other) }, scope);
    expect(answer).toContain('回執尚未通過核對');
    expect(answer).not.toContain('已儲存');
  });

  it('keeps old verified evidence explicitly historical after a read or local mirror failure', () => {
    const card = calendarCard('historical-operation');
    const state: V2ActionState = { ...verified(card), local: 'unavailable', verificationWarning: '讀取失敗' };
    const answer = assistantExecutionFollowupAnswer(turn([card]), { [card.mutationId]: state }, scope);
    expect(answer).toContain('保留的是上述時間的核對結果');
    expect(answer).toContain('此裝置的行事曆資料尚待更新');
    expect(assistantExecutionNeedsReadback(card, state)).toBe(true);
    expect(canConfirmAction(state)).toBe(false);
  });

  it('never turns review, cancellation or navigation into completion or readback authority', () => {
    const review = calendarCard('review-operation'), cancelled = calendarCard('cancelled-operation');
    const page: V2Card = { ...calendarCard('page-operation'), tool: 'propose_open_page' };
    const states: V2ActionStates = { [cancelled.mutationId]: { status: 'cancelled' },
      [page.mutationId]: { status: 'handoff', href: '/calendar', message: '入口已備妥' } };
    const answer = assistantExecutionFollowupAnswer(turn([review, cancelled, page]), states, scope);
    expect(answer).toContain('仍在等待確認');
    expect(answer).toContain('未執行提議已撤銷');
    expect(answer).toContain('尚未取得服務中的執行回執');
    for (const card of [review, cancelled, page]) expect(assistantExecutionNeedsReadback(card, states[card.mutationId])).toBe(false);
    expect(answer).not.toContain('模型宣稱');
  });

  it('uses exact assignment identity and body hashes but excludes the original body from the answer', () => {
    const card: V2Card = { tool: 'propose_assignment_submission', token: 'assignment.signature', mutationId: 'assignment-operation',
      schoolId: 'pu', destination: '課程作業', args: {
        workspaceId: 'cw_11111111-1111-4111-8111-111111111111', assignmentId: 'cwa_22222222-2222-4222-8222-222222222222',
        courseTitle: '資料庫', assignmentTitle: '正規化作業', body: '使用者不應進入對話記憶的原文',
        bodyHash: 'a'.repeat(64), sourceFingerprint: 'b'.repeat(64), dueAt: null,
      } };
    const state: Extract<V2ActionState, { status: 'submitted' }> = { status: 'submitted', receipt: {
      version: 1, operation: 'assignment.submit', status: 'verified', schoolId: 'pu', mutationId: card.mutationId,
      platformAccountId: scope.accountId, workspaceId: String(card.args.workspaceId), assignmentId: String(card.args.assignmentId),
      body: String(card.args.body), bodyHash: String(card.args.bodyHash), submittedAt: '2030-11-04T02:29:00.000Z',
      verifiedAt: '2030-11-04T02:30:00.000Z', replay: false,
    } };
    const answer = assistantExecutionFollowupAnswer(turn([card]), { [card.mutationId]: state }, scope);
    expect(answer).toContain('正規化作業');
    expect(answer).toContain('已繳交使用者提供的原文並讀回確認');
    expect(answer).not.toContain(String(card.args.body));
    expect(assistantExecutionFollowupAnswer(turn([card]), { [card.mutationId]: state }, { ...scope, accountId: 'other' }))
      .toContain('回執尚未通過核對');
  });
});
