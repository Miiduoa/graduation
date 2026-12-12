'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { parseAssistantCalendarEvent, parseAssistantCalendarExecutionResult } from '@campus/shared/src/assistantExecution';
import { assertAssistantCalendarLocalReady, mirrorAssistantCalendarReceipt } from '@/lib/assistantCalendarExecution';
import { needsCourseworkTracking, retainAssistantCourseworkTracking } from '@/lib/assistantCourseworkTracking';
import {
  readAssistantExecutionJournal, removeAssistantExecutionJournal, saveAssistantExecutionJournal,
} from '@/lib/assistantExecutionJournal';
import {
  assertTodayAgentFollowupCapacity, readTodayAgentFollowups, saveTodayAgentFollowup,
  subscribeTodayAgentFollowups, todayAgentFollowupStorageKey,
} from '@/lib/todayAgentFollowups';
import {
  calendarExpectation, canConfirmAction, isAssistantCalendarActionReady,
  priorCalendarActionsVerified, withAssistantRequestDeadline,
} from './assistant/execution';
import type { V2ActionState, V2ActionStates, V2Card } from './assistant/types';

export type StudyWorkloadExecutionScope = { context: string; accountId: string; schoolId: string };
type Pending = 'confirm' | 'reconcile' | 'cancel' | null;
type State = {
  key: string; ready: boolean; pending: Pending; error: string; states: V2ActionStates;
  recoveryCards: V2Card[]; journalBlocked: boolean; previewInvalid: boolean;
};
type Lifetime = {
  key: string; scope: StudyWorkloadExecutionScope; controller: AbortController; busy: boolean;
  dispatched: Set<string>; trackingSnapshot: string; writer: symbol;
};
const CONFIRMATION_MARGIN = 15_000;
const initialState = (key: string): State => ({ key, ready: false, pending: null, error: '', states: {},
  recoveryCards: [], journalBlocked: false, previewInvalid: false });
const sameCard = (left: V2Card, right: V2Card) => left.tool === right.tool && left.token === right.token &&
  left.mutationId === right.mutationId && left.schoolId === right.schoolId &&
  left.conversationId === right.conversationId && left.destination === right.destination &&
  left.coursework === right.coursework && left.sourceBound === right.sourceBound &&
  JSON.stringify(left.args) === JSON.stringify(right.args);
const settled = (state?: V2ActionState) => state?.status === 'cancelled' || state?.status === 'superseded' ||
  isAssistantCalendarActionReady(state);
const scopeKey = (scope: StudyWorkloadExecutionScope) => JSON.stringify([scope.context, scope.accountId, scope.schoolId]);
const localScope = (run: Lifetime) => ({ owner: 'platform:' + run.scope.accountId, schoolId: run.scope.schoolId });
const journalScope = (run: Lifetime) => ({ ...localScope(run), context: run.scope.context });
const messageOf = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

/** Executes server-signed calendar cards; the preview itself never authorizes a write. */
export function useStudyWorkloadExecution(
  scope: StudyWorkloadExecutionScope,
  cards: V2Card[],
  expiresAt: number | null,
  sourceCurrent: boolean,
) {
  const key = scopeKey(scope);
  const signature = JSON.stringify(cards);
  const [state, renderState] = useState<State>(() => initialState(key));
  const stateRef = useRef(state);
  const lifetime = useRef<Lifetime | null>(null);
  const input = useRef({ key, cards, expiresAt, sourceCurrent, signature });
  const active = (run: Lifetime) => lifetime.current === run && input.current.key === run.key && !run.controller.signal.aborted;
  const update = (run: Lifetime, change: Partial<State>) => {
    if (!active(run)) return;
    stateRef.current = { ...stateRef.current, ...change };
    renderState(stateRef.current);
  };
  const setAction = (run: Lifetime, card: V2Card, action: V2ActionState) =>
    update(run, { states: { ...stateRef.current.states, [card.mutationId]: action } });
  const displayed = () => stateRef.current.recoveryCards.length ? stateRef.current.recoveryCards : input.current.cards;
  const begin = (pending: Exclude<Pending, null>, requireReady = true) => {
    const run = lifetime.current;
    if (!run || !active(run) || run.busy || (requireReady && !stateRef.current.ready)) return null;
    run.busy = true;
    update(run, { pending, error: '' });
    return run;
  };
  const finish = (run: Lifetime) => {
    run.busy = false;
    update(run, { pending: null });
  };
  const trackingSnapshot = (run: Lifetime) => JSON.stringify(readTodayAgentFollowups(localScope(run)));

  function adoptRecovery(run: Lifetime, recovered: V2Card[]) {
    const current = displayed();
    const states = { ...stateRef.current.states };
    for (const card of recovered) {
      run.dispatched.add(card.mutationId);
      if (!current.some(existing => sameCard(existing, card)) || !states[card.mutationId])
        states[card.mutationId] = { status: 'unknown', message: '已找回上次操作，請核對原行程結果。' };
    }
    update(run, { recoveryCards: recovered, states, journalBlocked: recovered.length > 0 });
  }
  function checkJournal(run: Lifetime): boolean {
    const recovered: V2Card[] = readAssistantExecutionJournal(journalScope(run)).map(entry => ({
      ...entry.card, args: { ...entry.card.args }, conversationId: entry.conversationId,
    }));
    update(run, { journalBlocked: recovered.length > 0 });
    if (recovered.some(card => !displayed().some(existing => sameCard(existing, card)))) {
      adoptRecovery(run, recovered);
      update(run, { error: '另一次安排還有結果待核對，請先核對原行程。' });
      return false;
    }
    return true;
  }
  function trackingCurrent(run: Lifetime): boolean {
    if (trackingSnapshot(run) === run.trackingSnapshot) return true;
    update(run, { previewInvalid: true, error: '安排紀錄已變更，請先重新讀取課務與行程，再安排時段。' });
    return false;
  }
  function remember(run: Lifetime, card: V2Card) {
    if (!card.conversationId || card.schoolId !== run.scope.schoolId || card.tool !== 'propose_personal_event')
      throw new Error('這份安排的登入或課程範圍無法核對，請重新安排。');
    saveAssistantExecutionJournal(journalScope(run), { conversationId: card.conversationId, card }, () => active(run));
    update(run, { journalBlocked: true });
  }
  function forget(run: Lifetime, card: V2Card) {
    removeAssistantExecutionJournal(journalScope(run), card.mutationId, () => active(run));
    update(run, { journalBlocked: readAssistantExecutionJournal(journalScope(run)).length > 0 });
  }
  async function send(run: Lifetime, action: 'confirm' | 'reconcile' | 'cancel' | 'followup', body: Record<string, unknown>) {
    return withAssistantRequestDeadline(run.controller.signal, 15_000, async signal => {
      const response = await fetch('/api/nuni/assistant/' + action, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', 'X-Campus-Session': run.scope.context },
        body: JSON.stringify({ schoolId: run.scope.schoolId, ...body }),
      });
      const raw: unknown = await response.json();
      if (!active(run) || signal.aborted) throw new Error('這次操作已停止。');
      if (!response.ok) throw new Error(response.status === 401 ? '登入狀態已變更，請重新登入後核對。'
        : response.status === 409 ? '原資料或確認內容已變更，請核對原操作結果。' : '這次操作未能核對，請稍後再確認。');
      return raw;
    });
  }
  const sendCard = (run: Lifetime, action: 'confirm' | 'reconcile' | 'cancel', card: V2Card) => {
    if (!card.conversationId || card.schoolId !== run.scope.schoolId || card.tool !== 'propose_personal_event')
      throw new Error('原操作的登入或校園範圍無法核對。');
    return send(run, action, { conversationId: card.conversationId, token: card.token, args: card.args });
  };

  async function applyResult(run: Lifetime, card: V2Card, raw: unknown): Promise<boolean> {
    if (!active(run)) return false;
    const result = parseAssistantCalendarExecutionResult(raw, calendarExpectation(card));
    if (result.status === 'verified') {
      let localMessage = '';
      let verificationWarning = '';
      try { await mirrorAssistantCalendarReceipt(result, localScope(run), () => active(run)); }
      catch (error) { localMessage = messageOf(error, '這部裝置尚未更新，請重新核對原行程。'); }
      if (!active(run)) return false;
      if (!localMessage && needsCourseworkTracking(card, true)) {
        try {
          // Preserve this verified result even when another tab added tracking;
          // invalidate the remaining preview before our own proof changes the snapshot.
          trackingCurrent(run);
          if (card.coursework === undefined) {
            const followup = await retainAssistantCourseworkTracking({
              scope: localScope(run), context: run.scope.context, conversationId: card.conversationId!,
              card, receipt: result, active: () => active(run), source: run.writer,
              read: request => send(run, 'followup', request),
            });
            if (followup && followup.calendar !== 'matching')
              verificationWarning = '原行程的最新狀態仍待核對，已保留安排紀錄。';
          } else {
            await saveTodayAgentFollowup(localScope(run), {
              issuedContext: run.scope.context, conversationId: card.conversationId!,
              card: { tool: 'propose_personal_event', token: card.token, args: parseAssistantCalendarEvent(card.args),
                mutationId: card.mutationId, schoolId: card.schoolId, destination: card.destination },
            }, result, () => active(run), run.writer);
          }
          if (active(run)) run.trackingSnapshot = trackingSnapshot(run);
        } catch (error) { verificationWarning = messageOf(error, '安排追蹤尚未保留，請重新核對原行程。'); }
      }
      if (!active(run)) return false;
      if (!localMessage && !verificationWarning) {
        try { forget(run, card); }
        catch (error) { verificationWarning = messageOf(error, '待核對紀錄尚未清除，請重新核對原行程。'); }
      }
      setAction(run, card, { status: 'verified', receipt: result, local: localMessage ? 'unavailable' : 'ready',
        ...(localMessage ? { localMessage } : {}), ...(verificationWarning ? { verificationWarning } : {}) });
      return !localMessage && !verificationWarning;
    }
    if (result.status === 'revoked') {
      setAction(run, card, { status: 'cancelled' });
      forget(run, card);
    } else if (result.status === 'conflict') {
      setAction(run, card, { status: 'conflict', message: '原行程與這份安排不同，請先到行事曆核對。' });
    } else {
      setAction(run, card, { status: 'absent', retryable: result.retryable,
        message: result.retryable ? '目前未找到這筆行程，可以重新確認同一份安排。'
          : '目前未找到相符行程，請撤銷原提議後重新安排。' });
    }
    return false;
  }
  async function checkCard(run: Lifetime, card: V2Card) {
    const previous = stateRef.current.states[card.mutationId];
    setAction(run, card, previous?.status === 'verified'
      ? { ...previous, verificationWarning: '正在重新核對原行程。' } : { status: 'checking' });
    update(run, { pending: 'reconcile' });
    try { return await applyResult(run, card, await sendCard(run, 'reconcile', card)); }
    catch {
      if (active(run)) setAction(run, card, previous?.status === 'verified'
        ? { ...previous, verificationWarning: '這次核對未完成，已保留上次結果。' }
        : { status: 'unknown', message: '執行結果尚未確認，請核對原操作。' });
      return false;
    }
  }
  async function initialize(run: Lifetime) {
    try {
      run.trackingSnapshot = trackingSnapshot(run);
      const recovered: V2Card[] = readAssistantExecutionJournal(journalScope(run)).map(entry => ({
        ...entry.card, args: { ...entry.card.args }, conversationId: entry.conversationId,
      }));
      update(run, { journalBlocked: recovered.length > 0 });
      if (recovered.length) {
        adoptRecovery(run, recovered);
        for (const card of recovered) {
          if (!active(run)) break;
          if (!await checkCard(run, card)) break;
        }
      }
      update(run, { ready: true });
    } catch (error) {
      update(run, { ready: false, error: messageOf(error, '先前安排紀錄暫時無法讀取，請重試。') });
    } finally { finish(run); }
  }

  useLayoutEffect(() => {
    const changed = input.current.signature !== signature;
    input.current = { key, cards, expiresAt, sourceCurrent, signature };
    const run = lifetime.current;
    if (changed && run && active(run) && !run.busy) {
      try {
        // Replacing a never-dispatched preview is safe. Recovery proof is never replaced.
        if (!readAssistantExecutionJournal(journalScope(run)).length) {
          // New cards still belong to the snapshot captured before their request.
          // Re-reading here must not adopt proof added while the result was rendering.
          if (!trackingCurrent(run)) return;
          update(run, { recoveryCards: [], previewInvalid: false, journalBlocked: false, error: '' });
        }
      } catch (error) { update(run, { ready: false, error: messageOf(error, '安排紀錄尚待核對。') }); }
    }
    // Inputs must be current before async work or user events can use a previous preview.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, signature, expiresAt, sourceCurrent]);
  useLayoutEffect(() => {
    const run: Lifetime = { key, scope: { ...scope }, controller: new AbortController(), busy: true,
      dispatched: new Set(), trackingSnapshot: '', writer: Symbol('study-workload') };
    lifetime.current = run;
    stateRef.current = initialState(key);
    renderState(stateRef.current);
    void Promise.resolve().then(() => { if (active(run)) void initialize(run); });
    const changed = () => {
      if (!active(run)) return;
      try { trackingCurrent(run); }
      catch (error) { update(run, { previewInvalid: true, error: messageOf(error, '安排紀錄尚待核對。') }); }
    };
    let unsubscribe = () => {};
    let storageKey = '';
    try {
      storageKey = todayAgentFollowupStorageKey(localScope(run));
      unsubscribe = subscribeTodayAgentFollowups(localScope(run), changed, run.writer);
    } catch { /* Initialization reports invalid or unavailable storage. */ }
    const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === storageKey) changed(); };
    window.addEventListener('storage', onStorage);
    return () => { run.controller.abort(); unsubscribe(); window.removeEventListener('storage', onStorage); };
    // One abortable lifetime per account, session and school, even if the parent does not key its panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  function freshPreview(run: Lifetime, card: V2Card): boolean {
    if (!input.current.sourceCurrent || stateRef.current.previewInvalid) {
      update(run, { error: '課務或安排紀錄已變更，請重新讀取後再安排。' });
      return false;
    }
    if (!input.current.cards.some(current => sameCard(current, card)) || input.current.expiresAt === null ||
        !Number.isSafeInteger(input.current.expiresAt) || Date.now() >= input.current.expiresAt - CONFIRMATION_MARGIN) {
      update(run, { error: '這份安排的確認期限已過或無法核對，請撤銷未完成提議後重新安排。' });
      return false;
    }
    return true;
  }
  async function confirm(selected?: V2Card[]) {
    const run = begin('confirm');
    if (!run) return;
    try {
      if (!checkJournal(run) || !trackingCurrent(run)) return;
      const requested = selected ?? [...displayed()];
      for (const card of requested) {
        if (!active(run)) break;
        const currentCards = displayed();
        const index = currentCards.findIndex(current => sameCard(current, card));
        if (index < 0 || card.schoolId !== run.scope.schoolId || card.tool !== 'propose_personal_event') break;
        if (isAssistantCalendarActionReady(stateRef.current.states[card.mutationId])) continue;
        if (!canConfirmAction(stateRef.current.states[card.mutationId]) ||
            !priorCalendarActionsVerified(currentCards, index, stateRef.current.states) || !freshPreview(run, card)) break;
        try {
          if (card.coursework === true) assertTodayAgentFollowupCapacity(localScope(run), card.mutationId);
          await assertAssistantCalendarLocalReady(card.args, localScope(run), () => active(run));
          if (!active(run) || !checkJournal(run) || !trackingCurrent(run) || !freshPreview(run, card)) break;
          if (!displayed().some(current => sameCard(current, card))) break;
          if (card.coursework === true) assertTodayAgentFollowupCapacity(localScope(run), card.mutationId);
          remember(run, card);
        } catch (error) {
          setAction(run, card, { status: 'blocked', message: messageOf(error, '尚未送出，請先確認行事曆。') });
          break;
        }
        run.dispatched.add(card.mutationId);
        setAction(run, card, { status: 'executing' });
        update(run, { pending: 'confirm' });
        try { if (!await applyResult(run, card, await sendCard(run, 'confirm', card))) break; }
        catch {
          if (active(run)) await checkCard(run, card);
          // A transport failure never continues a batch or repeats a write automatically.
          break;
        }
      }
    } catch (error) { update(run, { error: messageOf(error, '操作尚未完成，請先核對原結果。') }); }
    finally { finish(run); }
  }
  async function reconcile(card: V2Card) {
    const run = begin('reconcile');
    if (!run) return;
    try {
      if (!checkJournal(run) || !displayed().some(current => sameCard(current, card))) return;
      await checkCard(run, card);
    } catch (error) { update(run, { error: messageOf(error, '原操作尚待核對。') }); }
    finally { finish(run); }
  }
  async function cancel(index = 0) {
    const run = begin('cancel');
    if (!run) return;
    try {
      if (!checkJournal(run)) return;
      const currentCards = displayed();
      if (!Number.isSafeInteger(index) || index < 0 || index >= currentCards.length) return;
      for (const card of currentCards.slice(index)) {
        if (!active(run)) break;
        const action = stateRef.current.states[card.mutationId];
        if (settled(action) || action?.status === 'verified') continue;
        if (action && ['unknown', 'checking', 'executing'].includes(action.status)) {
          await checkCard(run, card);
          break;
        }
        const journal = readAssistantExecutionJournal(journalScope(run));
        if (!run.dispatched.has(card.mutationId) && !journal.some(entry => entry.card.mutationId === card.mutationId)) {
          setAction(run, card, { status: 'cancelled' });
          continue;
        }
        remember(run, card);
        run.dispatched.add(card.mutationId);
        update(run, { pending: 'cancel' });
        try {
          await applyResult(run, card, await sendCard(run, 'cancel', card));
          const after = stateRef.current.states[card.mutationId];
          if (after?.status !== 'cancelled' && !isAssistantCalendarActionReady(after)) break;
        } catch {
          if (active(run)) await checkCard(run, card);
          break;
        }
      }
    } catch (error) { update(run, { error: messageOf(error, '取消尚未核對，請先確認原結果。') }); }
    finally { finish(run); }
  }
  function checkBeforePreview(phase: 'start' | 'finish' = 'start'): boolean {
    const run = lifetime.current;
    if (!run || !active(run) || run.busy || !stateRef.current.ready) return false;
    try {
      if (!checkJournal(run)) return false;
      if (stateRef.current.journalBlocked) {
        update(run, { error: '上次安排尚待核對，請先確認原行程結果。' });
        return false;
      }
      const currentCards = displayed();
      const hasSaved = currentCards.some(card => stateRef.current.states[card.mutationId]?.status === 'verified');
      if (hasSaved && currentCards.some(card => !settled(stateRef.current.states[card.mutationId]))) {
        update(run, { error: '已有部分時段加入，請先取消尚未送出的時段，再重新安排。' });
        return false;
      }
      if (currentCards.some(card => run.dispatched.has(card.mutationId) && !settled(stateRef.current.states[card.mutationId]))) {
        update(run, { error: '原操作還有結果待核對，請先確認後再安排。' });
        return false;
      }
      if (phase === 'start') run.trackingSnapshot = trackingSnapshot(run);
      else if (!trackingCurrent(run)) return false;
      update(run, { error: '' });
      return true;
    } catch (error) {
      update(run, { ready: false, error: messageOf(error, '先前安排紀錄暫時無法讀取。') });
      return false;
    }
  }
  async function retry() {
    const run = begin('reconcile', false);
    if (run) await initialize(run);
  }
  /** Retire a fully checked batch, including a recovered batch without preview props.
   * The caller clears its preview only after this succeeds. Saved events and source
   * tracking stay intact; an unread or newly added journal always prevents reset. */
  function resetCompleted(): boolean {
    const run = lifetime.current;
    if (!run || !active(run)) return false;
    if (run.busy || !stateRef.current.ready) {
      update(run, { error: '行程核對尚未完成，請完成核對後再安排其他課務。' });
      return false;
    }
    try {
      if (!checkJournal(run)) return false;
      if (stateRef.current.journalBlocked) {
        update(run, { error: '原操作還有結果待核對，請先確認後再安排。' });
        return false;
      }
      const currentCards = displayed();
      if (!currentCards.length || currentCards.some(card => !settled(stateRef.current.states[card.mutationId]))) {
        update(run, { error: '請先核對已送出的行程，並取消尚未完成的提議。' });
        return false;
      }
      const snapshot = trackingSnapshot(run);
      run.dispatched.clear();
      run.trackingSnapshot = snapshot;
      update(run, { states: {}, recoveryCards: [], journalBlocked: false, previewInvalid: false, error: '' });
      return true;
    } catch (error) {
      update(run, { ready: false, error: messageOf(error, '先前安排紀錄暫時無法讀取，請重試行程核對。') });
      return false;
    }
  }

  const visible = state.key === key ? state : initialState(key);
  const displayCards = visible.recoveryCards.length ? visible.recoveryCards : cards;
  const hasUnresolved = visible.journalBlocked || displayCards.some(card => {
    const action = visible.states[card.mutationId];
    return action && !settled(action) && action.status !== 'blocked';
  });
  const partial = displayCards.some(card => visible.states[card.mutationId]?.status === 'verified') &&
    displayCards.some(card => !settled(visible.states[card.mutationId]));
  return {
    states: visible.states, pending: visible.pending, error: visible.error, ready: visible.ready,
    recoveryCards: visible.recoveryCards, displayCards, hasUnresolved,
    canConfirm: visible.ready && !visible.pending && !visible.previewInvalid && sourceCurrent && !visible.recoveryCards.length,
    canPrepare: visible.ready && !visible.pending && !hasUnresolved && !partial,
    confirm, reconcile, cancel, checkBeforePreview, retry, resetCompleted,
  };
}
