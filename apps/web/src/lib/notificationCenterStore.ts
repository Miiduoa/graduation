'use client';

import { useSyncExternalStore } from 'react';
import {
  CLASS_REMINDER_KINDS,
  markAssistantReplyNoticesRead,
  parseAssistantReplyNotices,
  recordAssistantReplyNotice,
  type AssistantReplyNotice,
} from '@campus/shared/src/notificationCenter';
import type { AgentInsightKind } from '@campus/shared/src/agentInsights';
import {
  normalizeNotificationPreferences,
  type NotificationPreferences,
} from '@campus/shared/src/notifications';

/**
 * The parts of the notification page that live in this browser: what the device noticed (read from
 * the attention layer) and replies nuni finished while nobody was looking. Replies are kept in
 * session storage for this signed-in account only, like the conversations they point to.
 */

/** `platform:<account id>`, `school:<uid>` or `guest`, as the device stores name their owner. */
export type NotificationCenterScope = { owner: string };

/** The owner name the device stores use (see usePersonalImportScope). */
export function notificationOwner(platformAccountId: string | null | undefined, uid: string | null | undefined): string {
  return platformAccountId ? `platform:${platformAccountId}` : uid ? `school:${uid}` : 'guest';
}

const REPLY_PREFIX = 'campus-one:assistant-replies:v1:';
const POPUP_PREFIX = 'campus-one:notification-popups:v1:';
const INBOX_KEY = 'campus-one:inbox-unread:v1';
export const EMPTY_ASSISTANT_REPLY_NOTICES: readonly AssistantReplyNotice[] = [];
const EMPTY = EMPTY_ASSISTANT_REPLY_NOTICES;

const listeners = new Set<() => void>();
function emit() {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // One broken listener must not stop the others.
    }
  }
}

export function subscribeNotificationCenter(onChange: () => void): () => void {
  listeners.add(onChange);
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key.startsWith(REPLY_PREFIX) || event.key.startsWith(POPUP_PREFIX)) onChange();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onStorage);
  };
}

function replyKey(scope: NotificationCenterScope): string {
  return `${REPLY_PREFIX}${encodeURIComponent(scope.owner)}`;
}

/** Parsed lists are cached by their stored text so React sees a stable value between changes. */
const parsed = new Map<string, { raw: string; list: readonly AssistantReplyNotice[] }>();

export function readAssistantReplyNotices(scope: NotificationCenterScope): readonly AssistantReplyNotice[] {
  const key = replyKey(scope);
  let raw = '';
  try {
    raw = window.sessionStorage.getItem(key) ?? '';
  } catch {
    return EMPTY;
  }
  if (!raw) return EMPTY;
  const cached = parsed.get(key);
  if (cached?.raw === raw) return cached.list;
  let list: readonly AssistantReplyNotice[] = EMPTY;
  try {
    list = parseAssistantReplyNotices(JSON.parse(raw));
  } catch {
    list = EMPTY;
  }
  parsed.set(key, { raw, list });
  return list;
}

function writeAssistantReplyNotices(scope: NotificationCenterScope, list: readonly AssistantReplyNotice[]) {
  try {
    if (list.length) window.sessionStorage.setItem(replyKey(scope), JSON.stringify(list));
    else window.sessionStorage.removeItem(replyKey(scope));
  } catch {
    // Without storage the reply still shows in the conversation itself.
  }
  emit();
}

export function recordAssistantReply(
  scope: NotificationCenterScope,
  notice: Omit<AssistantReplyNotice, 'read'>,
): void {
  writeAssistantReplyNotices(scope, recordAssistantReplyNotice(readAssistantReplyNotices(scope), notice));
}

export function markAssistantRepliesRead(scope: NotificationCenterScope, conversationIds?: readonly string[]): void {
  const current = readAssistantReplyNotices(scope);
  const next = markAssistantReplyNoticesRead(current, conversationIds);
  if (next !== current) writeAssistantReplyNotices(scope, next);
}

/**
 * Pop-up switches from the account settings, mirrored on this device for the signed-in owner, so a
 * background tab can decide without reading the server. Missing or unreadable means the defaults.
 */
export function rememberNotificationPopupPrefs(owner: string, preferences: NotificationPreferences): void {
  try {
    window.localStorage.setItem(`${POPUP_PREFIX}${encodeURIComponent(owner)}`, JSON.stringify(preferences));
  } catch {
    // The defaults apply until storage works again.
  }
  emit();
}

export function readNotificationPopupPrefs(owner: string | null | undefined): NotificationPreferences {
  if (!owner) return normalizeNotificationPreferences(null);
  try {
    const raw = window.localStorage.getItem(`${POPUP_PREFIX}${encodeURIComponent(owner)}`);
    return normalizeNotificationPreferences(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizeNotificationPreferences(null);
  }
}

/** Whether a noticed thing of this kind follows the 上課提醒 switch. */
export function isClassReminderKind(kind: AgentInsightKind): boolean {
  return CLASS_REMINDER_KINDS.has(kind);
}

/**
 * The account inbox's unread count, as last read by a list watching it in this tab (the notification
 * page or Today). The bell adds it to what this device holds; it is never fetched just for the bell.
 */
type InboxUnread = { owner: string; count: number };
let inboxUnread: InboxUnread | null = null;

function readStoredInboxUnread(): InboxUnread | null {
  if (inboxUnread) return inboxUnread;
  try {
    const value = JSON.parse(window.sessionStorage.getItem(INBOX_KEY) ?? 'null') as Partial<InboxUnread> | null;
    if (value && typeof value.owner === 'string' && typeof value.count === 'number' && value.count >= 0) {
      inboxUnread = { owner: value.owner, count: Math.floor(value.count) };
    }
  } catch {
    // Nothing known yet.
  }
  return inboxUnread;
}

export function publishInboxUnread(owner: string, count: number): void {
  const current = readStoredInboxUnread();
  if (current?.owner === owner && current.count === count) return;
  inboxUnread = { owner, count };
  try {
    window.sessionStorage.setItem(INBOX_KEY, JSON.stringify(inboxUnread));
  } catch {
    // Kept in memory for this page.
  }
  emit();
}

export function useInboxUnread(owner: string | null | undefined): number {
  return useSyncExternalStore(
    subscribeNotificationCenter,
    () => {
      const current = readStoredInboxUnread();
      return owner && current?.owner === owner ? current.count : 0;
    },
    () => 0,
  );
}

