import { useSyncExternalStore } from 'react';
import {
  markAssistantReplyNoticesRead,
  recordAssistantReplyNotice,
  type AssistantReplyNotice,
} from '@campus/shared/src/notificationCenter';

/** The app keeps one conversation with nuni at a time, so one notice stands for it. */
export const ASSISTANT_REPLY_CONVERSATION_ID = 'campus-assistant';
export const ASSISTANT_REPLY_HREF = '/ai-assistant';
export const ASSISTANT_REPLY_POPUP_TITLE = 'nuni 回覆了';
export const ASSISTANT_REPLY_POPUP_BODY = '點一下回到對話';
export const ASSISTANT_REPLY_NOTIFICATION_KIND = 'campus-one-assistant-reply';

/** A tap on our pop-up opens the conversation; the pop-up itself carries nothing else. */
export function isAssistantReplyNotificationData(data: unknown): boolean {
  return (
    !!data &&
    typeof data === 'object' &&
    (data as Record<string, unknown>).kind === ASSISTANT_REPLY_NOTIFICATION_KIND
  );
}

/**
 * Replies nuni finished while nobody was looking at the conversation, for the notification page
 * and the bell. Kept in memory for this run of the app only, like the conversation they point to:
 * nothing of the question or the answer is written to the phone, and each account sees only its
 * own (the owner is `nuni:<account>` or `firebase:<uid>`, the same names usePersonalImportScope
 * gives).
 */
const EMPTY: readonly AssistantReplyNotice[] = Object.freeze([]);
const lists = new Map<string, readonly AssistantReplyNotice[]>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of [...listeners]) listener();
}

/** The owner a conversation's notices are filed under; empty for a guest or an unresolved account. */
export function assistantReplyOwner(input: {
  platformAccountId?: string | null;
  uid?: string | null;
}): string {
  if (input.platformAccountId) return `nuni:${input.platformAccountId}`;
  if (input.uid) return `firebase:${input.uid}`;
  return '';
}

export function readAssistantReplyNotices(owner: string | null | undefined): readonly AssistantReplyNotice[] {
  return (owner && lists.get(owner)) || EMPTY;
}

export function subscribeAssistantReplyNotices(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function recordAssistantReply(
  owner: string,
  notice: Omit<AssistantReplyNotice, 'read'> & { read?: boolean },
): void {
  if (!owner) return;
  lists.set(owner, recordAssistantReplyNotice(readAssistantReplyNotices(owner), notice));
  emit();
}

/** Mark some (or, with no ids, all) of this owner's notices read. */
export function markAssistantRepliesRead(owner: string, conversationIds?: readonly string[]): void {
  if (!owner) return;
  const list = readAssistantReplyNotices(owner);
  const next = markAssistantReplyNoticesRead(list, conversationIds);
  if (next === list) return;
  lists.set(owner, next);
  emit();
}

export function useAssistantReplyNotices(owner: string | null | undefined): readonly AssistantReplyNotice[] {
  return useSyncExternalStore(
    subscribeAssistantReplyNotices,
    () => readAssistantReplyNotices(owner),
    () => EMPTY,
  );
}

/** Tests only. */
export function resetAssistantReplyNoticesForTests(): void {
  lists.clear();
  emit();
}
