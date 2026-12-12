import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAssistantCalendarReceipt, parseAssistantCalendarEvent } from '@campus/shared/src/assistantExecution';
import * as calendar from '@/lib/assistantCalendarExecution';
import * as journal from '@/lib/assistantExecutionJournal';
import * as tracking from '@/lib/todayAgentFollowups';
import { readPersonalImports } from '@/lib/personalImports';
import { useStudyWorkloadExecution, type StudyWorkloadExecutionScope } from './useStudyWorkloadExecution';
import type { V2Card } from './assistant/types';

const scope: StudyWorkloadExecutionScope = { context: 'a'.repeat(43), accountId: 'alice', schoolId: 'pu' };
const localScope = { owner: 'platform:alice', schoolId: 'pu' };
const journalScope = { ...localScope, context: scope.context };
const now = Date.parse('2026-11-13T13:00:00+08:00');
const cardFor = (index = 1): V2Card => ({
  tool: 'propose_personal_event', token: 'signed-workload-' + index, mutationId: 'workload-calendar-' + index,
  schoolId: 'pu', destination: '個人行事曆', conversationId: 'workload-conversation', coursework: true,
  args: { title: '準備作業 ' + index, date: '2026-11-13', allDay: false,
    startTime: `${13 + index}:00`, endTime: `${13 + index}:30` },
});
const receiptFor = (card: V2Card) => createAssistantCalendarReceipt({
  schoolId: card.schoolId, mutationId: card.mutationId, event: card.args,
  storage: 'synced', revision: Number(card.mutationId.split('-').at(-1)) || 1,
  verifiedAt: '2026-11-13T05:01:00.000Z', replay: false,
  record: { ...card.args, id: card.mutationId, batchId: card.mutationId, kind: 'events', schoolId: card.schoolId,
    academicYear: '', semester: '', importedAt: '2026-11-13T05:00:00.000Z',
    source: { type: 'paste', name: '助理確認', line: 1, rawText: '' } },
});
const absentFor = (card: V2Card) => ({
  version: 1, operation: 'calendar.create', status: 'absent', schoolId: card.schoolId,
  mutationId: card.mutationId, storage: 'synced', revision: 0,
  checkedAt: '2026-11-13T05:01:00.000Z', authorizationValid: true, retryable: true,
});
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json' },
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
type Call = { action: string; body: Record<string, unknown>; signal: AbortSignal | null | undefined };
function api(handler: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetcher = vi.fn((url: string, init?: RequestInit) => {
    const call: Call = { action: url.split('/').at(-1)!, body: JSON.parse(String(init?.body)), signal: init?.signal };
    calls.push(call);
    return handler(call);
  });
  vi.stubGlobal('fetch', fetcher);
  return { calls, fetcher, actions: () => calls.map(call => call.action) };
}
type Props = { scope: StudyWorkloadExecutionScope; cards: V2Card[]; expiresAt: number | null; sourceCurrent: boolean };
const propsFor = (cards = [cardFor(1), cardFor(2)]): Props => ({ scope, cards, expiresAt: now + 300000, sourceCurrent: true });
const mount = (props = propsFor()) => renderHook(({ scope: current, cards, expiresAt, sourceCurrent }: Props) =>
  useStudyWorkloadExecution(current, cards, expiresAt, sourceCurrent), { initialProps: props });

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(now);
  localStorage.clear();
  sessionStorage.clear();
  const queues = new Map<string, Promise<unknown>>();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (key: string, action: () => unknown) => {
      const next = (queues.get(key) || Promise.resolve()).then(action);
      queues.set(key, next.catch(() => {}));
      return next;
    },
  } });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('keeps a signed preview read-only and allows replacing never-dispatched cards', async () => {
  const { fetcher } = api(() => { throw new Error('Unexpected request'); });
  const { result } = mount();
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(result.current.canPrepare).toBe(true);
  act(() => { expect(result.current.checkBeforePreview()).toBe(true); });
  expect(fetcher).not.toHaveBeenCalled();
  expect(journal.readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([]);
});

it('journals before dispatch, suppresses double clicks, and verifies each event before sending the next', async () => {
  const first = cardFor(1), second = cardFor(2), waiting = deferred<Response>();
  const { calls, actions } = api(call => {
    expect(journal.readAssistantExecutionJournal(journalScope).some(entry => entry.card.token === call.body.token)).toBe(true);
    return call.body.token === first.token ? waiting.promise : json(receiptFor(second));
  });
  const { result } = mount();
  await waitFor(() => expect(result.current.ready).toBe(true));
  let pending!: Promise<void>;
  act(() => { pending = result.current.confirm(); void result.current.confirm(); });
  await waitFor(() => expect(actions()).toEqual(['confirm']));
  expect(result.current.pending).toBe('confirm');
  expect(result.current.hasUnresolved).toBe(true);
  await act(async () => { waiting.resolve(json(receiptFor(first))); await pending; });
  expect(actions()).toEqual(['confirm', 'confirm']);
  expect(calls.map(call => call.body.token)).toEqual([first.token, second.token]);
  expect(readPersonalImports(localScope)).toHaveLength(2);
  expect(tracking.readTodayAgentFollowups(localScope)).toHaveLength(2);
  expect(journal.readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(result.current.states[first.mutationId]).toMatchObject({ status: 'verified', local: 'ready' });
  expect(result.current.states[second.mutationId]).toMatchObject({ status: 'verified', local: 'ready' });
  expect(result.current.hasUnresolved).toBe(false);
});

it.each(['preflight', 'journal'] as const)('does not dispatch when %s cannot be preserved safely', async phase => {
  if (phase === 'preflight') vi.spyOn(calendar, 'assertAssistantCalendarLocalReady').mockRejectedValueOnce(new Error('行程時間重疊'));
  else vi.spyOn(journal, 'saveAssistantExecutionJournal').mockImplementationOnce(() => { throw new Error('儲存已滿'); });
  const { fetcher } = api(() => { throw new Error('Unexpected request'); });
  const { result } = mount();
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(() => result.current.confirm());
  expect(fetcher).not.toHaveBeenCalled();
  expect(result.current.states[cardFor(1).mutationId]?.status).toBe('blocked');
  expect(journal.readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toEqual([]);
});

it('keeps a lost response unresolved, only reconciles it, and never continues or repeats the batch', async () => {
  const { actions } = api(() => { throw new Error('connection lost'); });
  const { result } = mount();
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(() => result.current.confirm());
  expect(actions()).toEqual(['confirm', 'reconcile']);
  expect(result.current.states[cardFor(1).mutationId]?.status).toBe('unknown');
  expect(result.current.states[cardFor(2).mutationId]).toBeUndefined();
  expect(result.current.canPrepare).toBe(false);
  act(() => { expect(result.current.checkBeforePreview()).toBe(false); });
  await act(() => result.current.confirm());
  expect(actions()).toEqual(['confirm', 'reconcile']);
  await act(() => result.current.cancel());
  expect(actions()).toEqual(['confirm', 'reconcile', 'reconcile']);
  expect(journal.readAssistantExecutionJournal(journalScope)).toHaveLength(1);
});

it('rejects another mutation receipt and does not mirror or report success', async () => {
  const { actions } = api(() => json(receiptFor(cardFor(2))));
  const { result } = mount();
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(() => result.current.confirm());
  expect(actions()).toEqual(['confirm', 'reconcile']);
  expect(result.current.states[cardFor(1).mutationId]?.status).toBe('unknown');
  expect(readPersonalImports(localScope)).toEqual([]);
  expect(tracking.readTodayAgentFollowups(localScope)).toEqual([]);
  expect(journal.readAssistantExecutionJournal(journalScope)).toHaveLength(1);
});

it.each(['mirror', 'tracking'] as const)('retains recovery evidence and blocks the next card until %s is recovered', async phase => {
  const first = cardFor(1);
  if (phase === 'mirror') vi.spyOn(calendar, 'mirrorAssistantCalendarReceipt').mockRejectedValueOnce(new Error('本機同步失敗'));
  else vi.spyOn(tracking, 'saveTodayAgentFollowup').mockRejectedValueOnce(new Error('追蹤保存失敗'));
  const { actions } = api(() => json(receiptFor(first)));
  const { result } = mount();
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(() => result.current.confirm());
  expect(actions()).toEqual(['confirm']);
  expect(result.current.states[first.mutationId]).toMatchObject({ status: 'verified', local: phase === 'mirror' ? 'unavailable' : 'ready' });
  expect(result.current.canPrepare).toBe(false);
  expect(journal.readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  await act(() => result.current.reconcile(first));
  expect(actions()).toEqual(['confirm', 'reconcile']);
  expect(result.current.states[first.mutationId]).toMatchObject({ status: 'verified', local: 'ready' });
  expect(journal.readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(tracking.readTodayAgentFollowups(localScope)).toHaveLength(1);
});

it('restores only the original journal card and conversation before considering a fresh preview', async () => {
  const original = { ...cardFor(3), conversationId: 'prior-conversation' };
  journal.saveAssistantExecutionJournal(journalScope, { conversationId: original.conversationId, card: original }, () => true);
  const { calls, actions } = api(() => json(receiptFor(original)));
  const { result, rerender } = mount();
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(actions()).toEqual(['reconcile']);
  expect(calls[0].body).toMatchObject({ token: original.token, conversationId: 'prior-conversation' });
  expect(result.current.recoveryCards).toHaveLength(1);
  expect(result.current.displayCards[0].mutationId).toBe(original.mutationId);
  expect(result.current.states[original.mutationId]).toMatchObject({ status: 'verified', local: 'ready' });
  act(() => { expect(result.current.checkBeforePreview()).toBe(true); });
  rerender(propsFor([cardFor(4)]));
  expect(result.current.displayCards[0].mutationId).toBe(cardFor(4).mutationId);
  expect(actions()).toEqual(['reconcile']);
});

it('blocks fresh writes when recovered authorization has no known preview expiry', async () => {
  const original = cardFor(3);
  journal.saveAssistantExecutionJournal(journalScope, { conversationId: original.conversationId!, card: original }, () => true);
  const { actions } = api(() => json(absentFor(original)));
  const { result } = mount();
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(result.current.states[original.mutationId]?.status).toBe('absent');
  await act(() => result.current.confirm());
  expect(actions()).toEqual(['reconcile']);
  expect(result.current.error).toContain('確認期限');
  expect(result.current.canPrepare).toBe(false);
});

it.each(['session', 'account', 'school'] as const)('aborts the old %s lifetime and ignores its late response', async changed => {
  const waiting = deferred<Response>();
  const { calls } = api(() => waiting.promise);
  const props = propsFor();
  const { result, rerender } = mount(props);
  await waitFor(() => expect(result.current.ready).toBe(true));
  let pending!: Promise<void>;
  act(() => { pending = result.current.confirm(); });
  await waitFor(() => expect(calls).toHaveLength(1));
  const nextScope = { ...scope, ...(changed === 'session' ? { context: 'b'.repeat(43) }
    : changed === 'account' ? { accountId: 'bob' } : { schoolId: 'nthu' }) };
  rerender({ ...props, scope: nextScope, cards: [] });
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(calls[0].signal?.aborted).toBe(true);
  await act(async () => { waiting.resolve(json(receiptFor(cardFor(1)))); await pending; });
  expect(result.current.states).toEqual({});
  expect(result.current.pending).toBeNull();
  expect(readPersonalImports(localScope)).toEqual([]);
  expect(tracking.readTodayAgentFollowups(localScope)).toEqual([]);
  expect(journal.readAssistantExecutionJournal(journalScope)).toHaveLength(1);
});

it.each(['expiry', 'source'] as const)('does not write a preview with changed %s', async changed => {
  const { fetcher } = api(() => { throw new Error('Unexpected request'); });
  const props = { ...propsFor(), ...(changed === 'expiry' ? { expiresAt: now + 10000 } : { sourceCurrent: false }) };
  const { result } = mount(props);
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(() => result.current.confirm());
  expect(fetcher).not.toHaveBeenCalled();
  expect(journal.readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(result.current.error).toBeTruthy();
});

it.each(['expiry', 'source'] as const)('rechecks %s after awaiting local preflight, before saving recovery or dispatch', async changed => {
  const waiting = deferred<void>();
  vi.spyOn(calendar, 'assertAssistantCalendarLocalReady').mockImplementationOnce(() => waiting.promise);
  const { fetcher } = api(() => { throw new Error('Unexpected request'); });
  const props = propsFor();
  const { result, rerender } = mount(props);
  await waitFor(() => expect(result.current.ready).toBe(true));
  let pending!: Promise<void>;
  act(() => { pending = result.current.confirm(); });
  if (changed === 'expiry') vi.mocked(Date.now).mockReturnValue(now + 400000);
  else rerender({ ...props, sourceCurrent: false });
  await act(async () => { waiting.resolve(); await pending; });
  expect(fetcher).not.toHaveBeenCalled();
  expect(journal.readAssistantExecutionJournal(journalScope)).toEqual([]);
});

it('stops unsent cards after a source change, and cancellation preserves already saved events', async () => {
  const first = cardFor(1), waiting = deferred<Response>();
  const { actions } = api(() => waiting.promise);
  const props = propsFor();
  const { result, rerender } = mount(props);
  await waitFor(() => expect(result.current.ready).toBe(true));
  let pending!: Promise<void>;
  act(() => { pending = result.current.confirm(); });
  await waitFor(() => expect(actions()).toEqual(['confirm']));
  rerender({ ...props, sourceCurrent: false });
  await act(async () => { waiting.resolve(json(receiptFor(first))); await pending; });
  expect(actions()).toEqual(['confirm']);
  expect(readPersonalImports(localScope)).toHaveLength(1);
  expect(result.current.canPrepare).toBe(false);
  act(() => { expect(result.current.checkBeforePreview()).toBe(false); });
  expect(result.current.error).toContain('已有部分時段加入');
  await act(() => result.current.cancel(1));
  expect(result.current.states[cardFor(2).mutationId]?.status).toBe('cancelled');
  expect(actions()).toEqual(['confirm']);
  expect(readPersonalImports(localScope)).toHaveLength(1);
  expect(result.current.canPrepare).toBe(true);
  act(() => { expect(result.current.checkBeforePreview()).toBe(true); });
});

it('discovers journal evidence added by another surface immediately before confirmation', async () => {
  const { fetcher } = api(() => { throw new Error('Unexpected request'); });
  const { result } = mount();
  await waitFor(() => expect(result.current.ready).toBe(true));
  const prior = cardFor(3);
  journal.saveAssistantExecutionJournal(journalScope, { conversationId: prior.conversationId!, card: prior }, () => true);
  await act(() => result.current.confirm());
  expect(result.current.displayCards).toHaveLength(1);
  expect(result.current.displayCards[0].mutationId).toBe(prior.mutationId);
  expect(result.current.hasUnresolved).toBe(true);
  expect(fetcher).not.toHaveBeenCalled();
});

it('requires prior actions to be verified even when a caller requests only a later card', async () => {
  const { fetcher } = api(() => { throw new Error('Unexpected request'); });
  const { result } = mount();
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(() => result.current.confirm([cardFor(2)]));
  expect(fetcher).not.toHaveBeenCalled();
  expect(journal.readAssistantExecutionJournal(journalScope)).toEqual([]);
});

it('does not continue when a verified result could not clear its recovery journal', async () => {
  const first = cardFor(1);
  vi.spyOn(journal, 'removeAssistantExecutionJournal').mockImplementationOnce(() => { throw new Error('原操作紀錄尚未清除'); });
  const { actions } = api(() => json(receiptFor(first)));
  const { result } = mount();
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(() => result.current.confirm());
  expect(actions()).toEqual(['confirm']);
  expect(result.current.states[first.mutationId]).toMatchObject({ status: 'verified', local: 'ready', verificationWarning: '原操作紀錄尚未清除' });
  expect(result.current.hasUnresolved).toBe(true);
  expect(journal.readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  await act(() => result.current.reconcile(first));
  expect(actions()).toEqual(['confirm', 'reconcile']);
  expect(journal.readAssistantExecutionJournal(journalScope)).toEqual([]);
  expect(readPersonalImports(localScope)).toHaveLength(1);
});

it('invalidates an unsent preview when another surface saves a coursework arrangement', async () => {
  const other = cardFor(3);
  const { fetcher } = api(() => { throw new Error('Unexpected request'); });
  const { result } = mount();
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(result.current.canConfirm).toBe(true);
  await act(() => tracking.saveTodayAgentFollowup(localScope, {
    issuedContext: scope.context, conversationId: other.conversationId!,
    card: { tool: 'propose_personal_event', token: other.token, args: parseAssistantCalendarEvent(other.args),
      mutationId: other.mutationId, schoolId: other.schoolId, destination: other.destination },
  }, receiptFor(other), () => true, Symbol('other-surface')));
  expect(result.current.canConfirm).toBe(false);
  await act(() => result.current.confirm());
  expect(fetcher).not.toHaveBeenCalled();
  expect(result.current.error).toContain('安排紀錄已變更');
  expect(journal.readAssistantExecutionJournal(journalScope)).toEqual([]);
  act(() => { expect(result.current.checkBeforePreview()).toBe(true); });
  // Merely refreshing a snapshot does not reauthorize the old preview.
  await act(() => result.current.confirm());
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(['request', 'render'] as const)('does not adopt tracking added during preview %s into new confirmation cards', async phase => {
  const other = cardFor(3), next = cardFor(4);
  const { fetcher } = api(() => json(receiptFor(next)));
  const { result, rerender } = mount(propsFor([]));
  await waitFor(() => expect(result.current.ready).toBe(true));
  act(() => { expect(result.current.checkBeforePreview()).toBe(true); });
  if (phase === 'render') act(() => { expect(result.current.checkBeforePreview('finish')).toBe(true); });
  await act(() => tracking.saveTodayAgentFollowup(localScope, {
    issuedContext: scope.context, conversationId: other.conversationId!,
    card: { tool: 'propose_personal_event', token: other.token, args: parseAssistantCalendarEvent(other.args),
      mutationId: other.mutationId, schoolId: other.schoolId, destination: other.destination },
  }, receiptFor(other), () => true, Symbol('other-surface')));
  if (phase === 'request') act(() => { expect(result.current.checkBeforePreview('finish')).toBe(false); });
  rerender(propsFor([cardFor(1)]));
  await act(() => result.current.confirm());
  expect(fetcher).not.toHaveBeenCalled();
  expect(result.current.error).toContain('安排紀錄已變更');
  expect(journal.readAssistantExecutionJournal(journalScope)).toEqual([]);

  // An explicit new read can use the newer proof; the rejected cards remain invalid until replaced.
  act(() => { expect(result.current.checkBeforePreview()).toBe(true); });
  await act(() => result.current.confirm());
  expect(fetcher).not.toHaveBeenCalled();
  act(() => { expect(result.current.checkBeforePreview('finish')).toBe(true); });
  rerender(propsFor([next]));
  await act(() => result.current.confirm());
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(result.current.states[next.mutationId]).toMatchObject({ status: 'verified', local: 'ready' });
  expect(tracking.readTodayAgentFollowups(localScope)).toHaveLength(2);
});

it('resets a verified recovered batch with empty preview props while retaining saved events and followups', async () => {
  const original = cardFor(1);
  journal.saveAssistantExecutionJournal(journalScope, { conversationId: original.conversationId!, card: original }, () => true);
  const { actions } = api(() => json(receiptFor(original)));
  const { result } = mount({ ...propsFor([]), expiresAt: null });
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(result.current.recoveryCards).toHaveLength(1);
  expect(result.current.states[original.mutationId]).toMatchObject({ status: 'verified', local: 'ready' });
  expect(journal.readAssistantExecutionJournal(journalScope)).toEqual([]);
  const saved = readPersonalImports(localScope), followups = tracking.readTodayAgentFollowups(localScope);
  expect(saved).toHaveLength(1);
  expect(followups).toHaveLength(1);
  act(() => { expect(result.current.resetCompleted()).toBe(true); });
  expect(result.current.recoveryCards).toEqual([]);
  expect(result.current.displayCards).toEqual([]);
  expect(result.current.states).toEqual({});
  expect(result.current.canPrepare).toBe(true);
  act(() => { expect(result.current.checkBeforePreview()).toBe(true); });
  expect(actions()).toEqual(['reconcile']);
  expect(readPersonalImports(localScope)).toEqual(saved);
  expect(tracking.readTodayAgentFollowups(localScope)).toEqual(followups);
});

it('cannot reset an unresolved recovered write or erase its journal', async () => {
  const original = cardFor(1);
  journal.saveAssistantExecutionJournal(journalScope, { conversationId: original.conversationId!, card: original }, () => true);
  const { actions } = api(() => { throw new Error('Offline'); });
  const { result } = mount({ ...propsFor([]), expiresAt: null });
  await waitFor(() => expect(result.current.ready).toBe(true));
  act(() => { expect(result.current.resetCompleted()).toBe(false); });
  expect(result.current.error).toContain('結果待核對');
  expect(result.current.states[original.mutationId]?.status).toBe('unknown');
  expect(result.current.recoveryCards).toHaveLength(1);
  expect(result.current.canPrepare).toBe(false);
  expect(journal.readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  expect(actions()).toEqual(['reconcile']);
});

it('rechecks the journal when retiring a completed batch and preserves work added by another surface', async () => {
  const original = cardFor(1), other = cardFor(3);
  journal.saveAssistantExecutionJournal(journalScope, { conversationId: original.conversationId!, card: original }, () => true);
  api(() => json(receiptFor(original)));
  const { result } = mount({ ...propsFor([]), expiresAt: null });
  await waitFor(() => expect(result.current.ready).toBe(true));
  journal.saveAssistantExecutionJournal(journalScope, { conversationId: other.conversationId!, card: other }, () => true);
  act(() => { expect(result.current.resetCompleted()).toBe(false); });
  expect(result.current.error).toContain('另一次安排');
  expect(result.current.recoveryCards.map(card => card.mutationId)).toEqual([other.mutationId]);
  expect(result.current.hasUnresolved).toBe(true);
  expect(journal.readAssistantExecutionJournal(journalScope)[0].card.mutationId).toBe(other.mutationId);
  expect(readPersonalImports(localScope)).toHaveLength(1);
});

it('keeps an in-flight confirmation intact when reset is requested before its result', async () => {
  const original = cardFor(1), waiting = deferred<Response>();
  const { actions } = api(() => waiting.promise);
  const { result } = mount(propsFor([original]));
  await waitFor(() => expect(result.current.ready).toBe(true));
  let pending!: Promise<void>;
  act(() => { pending = result.current.confirm(); });
  await waitFor(() => expect(actions()).toEqual(['confirm']));
  act(() => { expect(result.current.resetCompleted()).toBe(false); });
  expect(result.current.error).toContain('核對尚未完成');
  expect(result.current.pending).toBe('confirm');
  expect(result.current.states[original.mutationId]?.status).toBe('executing');
  expect(journal.readAssistantExecutionJournal(journalScope)).toHaveLength(1);
  await act(async () => { waiting.resolve(json(receiptFor(original))); await pending; });
  expect(result.current.states[original.mutationId]).toMatchObject({ status: 'verified', local: 'ready' });
  expect(readPersonalImports(localScope)).toHaveLength(1);
});
