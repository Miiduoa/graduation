'use client';

import { useSyncExternalStore } from 'react';

/**
 * A remembered cloud-answer consent belongs to one platform account on this
 * browser. It is a convenience, never an authorization: every request still
 * carries its own consent flag and the server still enforces permissions.
 *
 * Bump the version whenever the data-use description changes materially, so
 * an older grant no longer applies and the person is asked again.
 */
export const ASSISTANT_CONSENT_VERSION = 1;
const PREFIX = 'nuni:assistant-consent:';
const CHANGE = 'nuni:assistant-consent-change';

type Grant = { v: number; fallback: boolean; at: string };

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readGrant(accountId: string): Grant | null {
  if (!accountId) return null;
  try {
    const raw = storage()?.getItem(PREFIX + accountId);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return null;
    const { v, fallback, at } = value as Record<string, unknown>;
    if (typeof v !== 'number' || typeof fallback !== 'boolean' || typeof at !== 'string') return null;
    return { v, fallback, at };
  } catch {
    return null;
  }
}

function notify() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGE));
}

/** When the grant was saved, or null when no current grant exists. */
export function assistantConsentGrantedAt(accountId: string): string | null {
  const grant = readGrant(accountId);
  return grant && grant.v === ASSISTANT_CONSENT_VERSION ? grant.at : null;
}

/** A grant covers the current providers only if it was given for all of them. */
export function hasRememberedAssistantConsent(accountId: string, fallback: boolean): boolean {
  const grant = readGrant(accountId);
  return !!grant && grant.v === ASSISTANT_CONSENT_VERSION && (grant.fallback || !fallback);
}

export function rememberAssistantConsent(accountId: string, fallback: boolean): boolean {
  const target = storage();
  if (!accountId || !target) return false;
  try {
    const grant: Grant = { v: ASSISTANT_CONSENT_VERSION, fallback, at: new Date().toISOString() };
    target.setItem(PREFIX + accountId, JSON.stringify(grant));
  } catch {
    return false;
  }
  notify();
  return true;
}

export function forgetAssistantConsent(accountId: string) {
  if (!accountId) return;
  try {
    storage()?.removeItem(PREFIX + accountId);
  } catch {
    // A failed removal leaves nothing newer to announce.
  }
  notify();
}

/** Signing out removes every remembered grant on this browser. */
export function forgetAllAssistantConsent() {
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
    // Storage can be unavailable in private modes; there is then nothing saved.
  }
  notify();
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

export function useRememberedAssistantConsent(accountId: string, fallback: boolean): boolean {
  return useSyncExternalStore(
    subscribe,
    () => hasRememberedAssistantConsent(accountId, fallback),
    () => false,
  );
}

export function useAssistantConsentGrantedAt(accountId: string): string | null {
  return useSyncExternalStore(subscribe, () => assistantConsentGrantedAt(accountId), () => null);
}
