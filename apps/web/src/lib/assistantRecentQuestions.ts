'use client';

import { useSyncExternalStore } from 'react';

/**
 * The last few questions a signed-in account asked on this browser, so the
 * sidebar can offer them again. Text only, clipped, per account; cleared on
 * sign-out or on request. Choosing one goes through the workspace's explicit
 * entry, which never sends and never silently replaces a draft.
 */
const PREFIX = 'nuni:assistant-recent:';
const CHANGE = 'nuni:assistant-recent-change';
const LIMIT = 6;
const MAX_LENGTH = 120;
const EMPTY: readonly string[] = Object.freeze([]);

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function read(accountId: string): string[] {
  if (!accountId) return [];
  try {
    const value: unknown = JSON.parse(storage()?.getItem(PREFIX + accountId) ?? '[]');
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string' && !!item.trim()).slice(0, LIMIT)
      : [];
  } catch {
    return [];
  }
}

function write(accountId: string, items: string[]) {
  try {
    if (items.length) storage()?.setItem(PREFIX + accountId, JSON.stringify(items));
    else storage()?.removeItem(PREFIX + accountId);
  } catch {
    return;
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGE));
}

export function rememberAssistantQuestion(accountId: string, question: string) {
  const text = question.replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH);
  if (!accountId || !text) return;
  write(accountId, [text, ...read(accountId).filter((item) => item !== text)].slice(0, LIMIT));
}

export function clearAssistantQuestions(accountId: string) {
  if (accountId) write(accountId, []);
}

export function clearAllAssistantQuestions() {
  const target = storage();
  if (!target) return;
  try {
    const keys: string[] = [];
    for (let index = 0; index < target.length; index++) {
      const key = target.key(index);
      if (key?.startsWith(PREFIX)) keys.push(key);
    }
    keys.forEach((key) => target.removeItem(key));
  } catch {
    return;
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGE));
}

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(PREFIX)) listener();
  };
  window.addEventListener(CHANGE, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGE, listener);
    window.removeEventListener('storage', onStorage);
  };
}

let cache: { key: string; raw: string | null; value: readonly string[] } | null = null;
function snapshot(accountId: string): readonly string[] {
  if (!accountId) return EMPTY;
  let raw: string | null = null;
  try {
    raw = storage()?.getItem(PREFIX + accountId) ?? null;
  } catch {
    raw = null;
  }
  if (cache && cache.key === accountId && cache.raw === raw) return cache.value;
  const value = raw ? Object.freeze(read(accountId)) : EMPTY;
  cache = { key: accountId, raw, value };
  return value;
}

export function useAssistantRecentQuestions(accountId: string): readonly string[] {
  return useSyncExternalStore(subscribe, () => snapshot(accountId), () => EMPTY);
}
