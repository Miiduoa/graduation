'use client';

import { useSyncExternalStore } from 'react';
import type { GuideAnswer } from './types';

export type GuideTurn = {
  id: number;
  question: string;
  state: 'loading' | 'ready' | 'error';
  answer?: GuideAnswer;
};
type GuideSession = { turns: readonly GuideTurn[]; pendingAsk: string | null };

const EMPTY: GuideSession = { turns: [], pendingAsk: null };
const MAX_TURNS = 30;
let session = EMPTY;
let nextId = 1;
const listeners = new Set<() => void>();

function commit(next: GuideSession) {
  session = next;
  listeners.forEach((listener) => listener());
}

/**
 * The visitor's conversation lives in this document's memory only. It survives
 * the assistant panel remounting when a campus is chosen, and is gone on reload.
 */
export function useGuideSession(): GuideSession {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => session,
    () => EMPTY,
  );
}

/** A question typed outside the conversation (home composer, deep link) to ask once it mounts. */
export function queueGuideQuestion(question: string) {
  const text = question.trim().slice(0, 1000);
  if (text) commit({ ...session, pendingAsk: text });
}

export function takePendingGuideQuestion(): string | null {
  const pending = session.pendingAsk;
  if (pending !== null) commit({ ...session, pendingAsk: null });
  return pending;
}

export function addGuideTurn(question: string): number {
  const id = nextId++;
  commit({
    ...session,
    turns: [...session.turns, { id, question, state: 'loading' as const }].slice(-MAX_TURNS),
  });
  return id;
}

export function updateGuideTurn(id: number, patch: Partial<Omit<GuideTurn, 'id' | 'question'>>) {
  if (!session.turns.some((turn) => turn.id === id)) return;
  commit({
    ...session,
    turns: session.turns.map((turn) => (turn.id === id ? { ...turn, ...patch } : turn)),
  });
}

export function resetGuideSession() {
  if (session !== EMPTY) commit(EMPTY);
}
