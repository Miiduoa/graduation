'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  parseAssistantCourseworkFollowup,
  type AssistantCourseworkFollowup,
} from '@campus/shared/src/assistantCourseworkFollowup';
import { withAssistantRequestDeadline } from '@/features/nuni/assistant/execution';
import {
  readTodayAgentFollowups,
  subscribeTodayAgentFollowups,
  todayAgentFollowupStorageKey,
  type TodayAgentFollowupEntry,
} from './todayAgentFollowups';

export type AssistantFollowthroughScope = { context: string; accountId: string; schoolId: string };
export type AssistantFollowthroughResult = {
  items: AssistantCourseworkFollowup[];
  error: string;
  checkedAt: string | null;
};
export type AssistantFollowthroughState = {
  scopeKey: string | null;
  items: AssistantCourseworkFollowup[];
  loading: boolean;
  /** Only set when every proof in this sweep was freshly checked. Partial reads stay explicit. */
  checkedAt: string | null;
  error: string;
  paused: boolean;
  refresh: (options?: { force?: boolean }) => Promise<AssistantFollowthroughResult>;
  setPaused: (paused: boolean) => void;
};

const POLL_MS = 5 * 60_000;
const AUTO_COOLDOWN_MS = 60_000;
const MANUAL_COOLDOWN_MS = 5_000;
const CHANGE_DEBOUNCE_MS = 250;
const PAUSE_PREFIX = 'campus.assistant-followthrough.paused.v1:';
const PAUSE_EVENT = 'campus:assistant-followthrough-pause-changed';
const EMPTY: Omit<AssistantFollowthroughState, 'scopeKey' | 'refresh' | 'setPaused'> = {
  items: [], loading: false, checkedAt: null, error: '', paused: false,
};
type Identity = { scope: AssistantFollowthroughScope | null; key: string | null };
type Controls = { identity: Identity; refresh: AssistantFollowthroughState['refresh']; setPaused: (paused: boolean) => void };
type View = typeof EMPTY & { identity: Identity | null };
type Sweep = { controller: AbortController; promise: Promise<void> };

class ReadFailure extends Error {
  constructor(readonly status: number) { super('追蹤來源暫時無法核對。'); }
}

/** Recheck signed, already completed arrangements while this account is active.
 * Stored proofs select reads only; no model, source mutation or notification is dispatched. */
export function useAssistantFollowthrough(scope: AssistantFollowthroughScope | null): AssistantFollowthroughState {
  const context = scope?.context ?? null;
  const accountId = scope?.accountId ?? null;
  const schoolId = scope?.schoolId ?? null;
  const identity = useMemo<Identity>(() => ({
    scope: context !== null && accountId !== null && schoolId !== null ? { context, accountId, schoolId } : null,
    key: context !== null && accountId !== null && schoolId !== null ? JSON.stringify([context, accountId, schoolId]) : null,
  }), [context, accountId, schoolId]);
  const controlsRef = useRef<Controls | null>(null);
  const [view, setView] = useState<View>({ ...EMPTY, identity: null });

  useEffect(() => {
    const target = identity.scope;
    if (!target) return;
    const localScope = { owner: 'platform:' + target.accountId, schoolId: target.schoolId };
    const preferenceKey = PAUSE_PREFIX + [target.accountId, target.schoolId].map(encodeURIComponent).join(':');
    let disposed = false;
    let paused = false;
    let preferenceError = '';
    let currentView = { ...EMPTY };
    let inFlight: Sweep | null = null;
    let lastStarted: number | null = null;
    let dirty = true;
    let authBlocked = false;
    let registrySignature: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let timerAt = 0;
    const controls: Controls = {
      identity,
      refresh: refreshCurrent,
      setPaused: (next) => changePause(next, true),
    };
    controlsRef.current = controls;
    const active = () => !disposed && controlsRef.current === controls;
    const visibleOnline = () => document.visibilityState === 'visible' && navigator.onLine !== false;
    const publish = (patch: Partial<typeof EMPTY>) => {
      if (!active()) return;
      currentView = { ...currentView, ...patch };
      if (Object.hasOwn(patch, 'checkedAt')) {
        if (expiryTimer !== undefined) clearTimeout(expiryTimer);
        expiryTimer = undefined;
        const checkedAt = currentView.checkedAt;
        if (checkedAt !== null) expiryTimer = setTimeout(() => {
          expiryTimer = undefined;
          if (!active() || currentView.checkedAt !== checkedAt) return;
          // Visibility and connectivity can suspend reads, never freshness.
          publish({ checkedAt: null });
          requestAutomatic();
        }, Math.max(0, Date.parse(checkedAt) + POLL_MS - Date.now()));
      }
      setView({ ...currentView, identity });
    };
    const clearTimer = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      timerAt = 0;
    };
    const cancel = () => {
      const previous = inFlight;
      inFlight = null;
      previous?.controller.abort();
      publish({ loading: false });
    };
    async function refreshCurrent(options?: { force?: boolean }): Promise<AssistantFollowthroughResult> {
      await sweep(true, options?.force === true);
      if (!active()) return { items: [], checkedAt: null, error: '登入或校園範圍已變更，這次追蹤已停止。' };
      if (paused) return { items: [], checkedAt: null, error: preferenceError || '自動追蹤目前已暫停。' };
      if (!visibleOnline()) return { items: [], checkedAt: null, error: '回到此頁並恢復連線後，才能重新核對安排。' };
      return { items: currentView.items, checkedAt: currentView.checkedAt,
        error: currentView.error || (currentView.checkedAt === null ? '追蹤資料仍待重新核對。' : '') };
    }
    function readPause(): boolean {
      const raw = localStorage.getItem(preferenceKey);
      if (raw === null) return false;
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
      const record = value as Record<string, unknown>;
      if (Object.keys(record).length !== 4 || record.version !== 1 ||
          record.accountId !== target!.accountId || record.schoolId !== target!.schoolId ||
          typeof record.paused !== 'boolean') throw new Error();
      return record.paused;
    }
    function requestAutomatic() {
      dirty = true;
      if (!active() || paused || authBlocked || !visibleOnline() || inFlight) return;
      const due = Math.max(Date.now() + CHANGE_DEBOUNCE_MS,
        lastStarted === null ? 0 : lastStarted + AUTO_COOLDOWN_MS);
      // Repeated events cannot postpone an already queued refresh indefinitely.
      if (timer !== undefined && timerAt <= due) return;
      clearTimer();
      timerAt = due;
      timer = setTimeout(() => {
        timer = undefined;
        timerAt = 0;
        if (dirty) void sweep(false);
      }, Math.max(0, due - Date.now()));
    }
    function changePause(next: boolean, persist: boolean) {
      if (!active()) return;
      const changed = paused !== next;
      paused = next;
      preferenceError = '';
      if (next) {
        clearTimer();
        cancel();
        dirty = true;
      }
      if (persist) {
        try {
          const encoded = JSON.stringify({ version: 1, accountId: target!.accountId, schoolId: target!.schoolId, paused: next });
          localStorage.setItem(preferenceKey, encoded);
          if (localStorage.getItem(preferenceKey) !== encoded) throw new Error();
          window.dispatchEvent(new CustomEvent(PAUSE_EVENT, { detail: { key: preferenceKey, source: controls } }));
        } catch {
          preferenceError = '追蹤設定尚未保存在這部裝置，這次選擇只適用目前頁面。';
        }
      }
      publish({ paused, ...(next ? { items: [], checkedAt: null } : {}), error: preferenceError });
      if (!next && changed) {
        // Resuming is a new explicit monitoring period, including a cancelled first read.
        lastStarted = null;
        authBlocked = false;
        void sweep(false);
      }
    }
    function updatePreference() {
      try { changePause(readPause(), false); }
      catch {
        changePause(true, false);
        preferenceError = '追蹤設定暫時無法核對，已暫停自動追蹤。';
        publish({ error: preferenceError });
      }
    }
    function registryChanged() {
      if (!active()) return;
      try {
        const signature = JSON.stringify(readTodayAgentFollowups(localScope));
        if (signature === registrySignature) return;
        registrySignature = signature;
        // A newly verified arrangement invalidates the old registry's cache.
        // In particular, an earlier empty scan must not delay the first handoff.
        lastStarted = null;
        // Removal or replacement withdraws the old result immediately, including during a sweep.
        publish({ items: [], checkedAt: null });
        requestAutomatic();
      } catch {
        clearTimer();
        cancel();
        dirty = true;
        publish({ items: [], checkedAt: null, error: '安排追蹤紀錄暫時無法核對，原有紀錄仍保留。' });
      }
    }
    async function sweep(manual: boolean, force = false): Promise<void> {
      if (!active() || paused || !visibleOnline() || (authBlocked && !manual)) return;
      if (inFlight) return inFlight.promise;
      const now = Date.now();
      const cooldown = manual && (dirty || currentView.checkedAt === null || currentView.error)
        ? MANUAL_COOLDOWN_MS : AUTO_COOLDOWN_MS;
      if (!force && lastStarted !== null && now - lastStarted < cooldown) {
        if (!manual) requestAutomatic();
        return;
      }
      clearTimer();
      dirty = false;
      authBlocked = false;
      let entries: TodayAgentFollowupEntry[];
      try { entries = readTodayAgentFollowups(localScope); }
      catch {
        lastStarted = now;
        publish({ items: [], loading: false, checkedAt: null, error: '安排追蹤紀錄暫時無法核對，原有紀錄仍保留。' });
        return;
      }
      const signature = JSON.stringify(entries);
      registrySignature = signature;
      if (!entries.length) {
        lastStarted = now;
        publish({ items: [], loading: false, checkedAt: new Date(now).toISOString(), error: preferenceError });
        return;
      }
      lastStarted = now;
      const run: Sweep = { controller: new AbortController(), promise: Promise.resolve() };
      inFlight = run;
      const current = () => active() && inFlight === run && !paused;
      const canRead = () => current() && !run.controller.signal.aborted;
      publish({ items: [], loading: true, checkedAt: null, error: preferenceError });
      run.promise = (async () => {
        const results = new Map<string, AssistantCourseworkFollowup>();
        const checked: number[] = [];
        let index = 0;
        let failures = 0;
        let fatal = '';
        try {
          await Promise.all(Array.from({ length: Math.min(3, entries.length) }, async () => {
            while (canRead()) {
              const entry = entries[index++];
              if (!entry) return;
              try {
                const requestedAt = Date.now();
                const value = await withAssistantRequestDeadline(run.controller.signal, 15_000, async (signal) => {
                  const response = await fetch('/api/nuni/assistant/followup', {
                    method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
                    headers: { 'Content-Type': 'application/json', 'X-Campus-Session': target!.context },
                    body: JSON.stringify({ schoolId: target!.schoolId, conversationId: entry.conversationId,
                      issuedContext: entry.issuedContext, token: entry.card.token, args: entry.card.args }),
                  });
                  if (!response.ok) throw new ReadFailure(response.status);
                  return response.json() as Promise<unknown>;
                });
                if (!canRead()) return;
                const result = parseAssistantCourseworkFollowup(value, {
                  schoolId: target!.schoolId, mutationId: entry.card.mutationId, event: entry.card.args,
                });
                const at = Date.parse(result.checkedAt);
                if (at > Date.now() + 5_000 || at < requestedAt - 5_000) throw new Error('查核時間無法核對。');
                checked.push(at);
                if (result.status === 'unavailable') failures++;
                // Keep non-coursework and completed results for existing consumers'
                // verified cleanup. This observer itself never retires a stored proof.
                results.set(result.mutationId, result);
              } catch (error) {
                if (!canRead()) return;
                if (error instanceof ReadFailure && [401, 403, 429].includes(error.status)) {
                  fatal = error.status === 429 ? '追蹤查詢較多，請稍後重新核對。'
                    : '登入或課程權限已變更，請重新確認後再追蹤。';
                  authBlocked = error.status !== 429;
                  run.controller.abort();
                  return;
                }
                failures++;
              }
            }
          }));
          if (!current()) return;
          if (fatal) {
            publish({ items: [], loading: false, checkedAt: null, error: fatal });
            return;
          }
          const after = JSON.stringify(readTodayAgentFollowups(localScope));
          if (after !== signature) {
            registrySignature = after;
            dirty = true;
            publish({ items: [], loading: false, checkedAt: null });
            return;
          }
          publish({
            items: entries.flatMap(entry => results.get(entry.card.mutationId) ?? []),
            loading: false,
            checkedAt: failures || checked.length !== entries.length ? null : new Date(Math.min(...checked)).toISOString(),
            error: failures ? `${failures} 筆安排的來源尚未核對完整，請稍後重試。` : preferenceError,
          });
        } catch {
          if (current()) publish({ items: [], loading: false, checkedAt: null, error: '安排追蹤紀錄暫時無法核對，原有紀錄仍保留。' });
        } finally {
          if (inFlight === run) {
            inFlight = null;
            if (dirty) requestAutomatic();
          }
        }
      })();
      return run.promise;
    }
    let proofKey: string;
    try { proofKey = todayAgentFollowupStorageKey(localScope); }
    catch {
      publish({ paused: true, error: '登入帳號或校園尚未確認，暫時無法追蹤安排。' });
      return () => { disposed = true; if (controlsRef.current === controls) controlsRef.current = null; };
    }
    const environmentChanged = () => {
      if (!visibleOnline()) {
        clearTimer();
        if (inFlight) {
          cancel();
          dirty = true;
          publish({ items: [], checkedAt: null });
        }
      } else requestAutomatic();
    };
    const storageChanged = (event: StorageEvent) => {
      if (event.storageArea !== null && event.storageArea !== localStorage) return;
      if (event.key === null || event.key === preferenceKey) updatePreference();
      if (event.key === null || event.key === proofKey) registryChanged();
    };
    const preferenceChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; source?: unknown }>).detail;
      if (detail?.key === preferenceKey && detail.source !== controls) updatePreference();
    };
    const unsubscribe = subscribeTodayAgentFollowups(localScope, registryChanged);
    const interval = setInterval(requestAutomatic, POLL_MS);
    window.addEventListener('storage', storageChanged);
    window.addEventListener(PAUSE_EVENT, preferenceChanged);
    window.addEventListener('online', environmentChanged);
    window.addEventListener('offline', environmentChanged);
    window.addEventListener('pageshow', environmentChanged);
    window.addEventListener('focus', environmentChanged);
    document.addEventListener('visibilitychange', environmentChanged);
    updatePreference();
    void sweep(false);
    return () => {
      disposed = true;
      clearTimer();
      if (expiryTimer !== undefined) clearTimeout(expiryTimer);
      clearInterval(interval);
      unsubscribe();
      inFlight?.controller.abort();
      inFlight = null;
      if (controlsRef.current === controls) controlsRef.current = null;
      window.removeEventListener('storage', storageChanged);
      window.removeEventListener(PAUSE_EVENT, preferenceChanged);
      window.removeEventListener('online', environmentChanged);
      window.removeEventListener('offline', environmentChanged);
      window.removeEventListener('pageshow', environmentChanged);
      window.removeEventListener('focus', environmentChanged);
      document.removeEventListener('visibilitychange', environmentChanged);
    };
  }, [identity]);

  const refresh = useCallback(async (options?: { force?: boolean }) => {
    const controls = controlsRef.current;
    if (controls?.identity === identity) return controls.refresh(options);
    return { items: [], checkedAt: null, error: '登入或校園尚未確認，暫時無法追蹤安排。' };
  }, [identity]);
  const setPaused = useCallback((paused: boolean) => {
    const controls = controlsRef.current;
    if (controls?.identity === identity) controls.setPaused(paused);
  }, [identity]);
  // The object identity also separates A → B → A lifetimes with identical scope strings.
  const current = identity.scope && view.identity === identity ? view : EMPTY;
  return { scopeKey: identity.key, items: current.items, loading: current.loading,
    checkedAt: current.checkedAt, error: current.error, paused: current.paused, refresh, setPaused };
}
