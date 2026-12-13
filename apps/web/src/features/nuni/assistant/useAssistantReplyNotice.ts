'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { assistantNoticePreview, notificationPopupAllowed } from '@campus/shared/src/notificationCenter';
import { useOptionalAssistantWorkspace } from '@/components/AssistantWorkspaceContext';
import {
  agentNotificationPermission,
  anotherAgentTabIsVisible,
  showAgentNotification,
} from '@/lib/agentPerception/notify';
import {
  markAssistantRepliesRead,
  readNotificationPopupPrefs,
  recordAssistantReply,
} from '@/lib/notificationCenterStore';
import type { V2Turn } from './types';

export const ASSISTANT_REPLY_HREF = '/ai-assistant';

function replyText(turn: V2Turn): string {
  return turn.reply?.answer?.trim() || '';
}

/**
 * When a reply lands while nobody is looking (the tab is in the background, or the panel is
 * closed and this is not the assistant page), keep a notice on the notification page and, if the
 * browser allows it and the account's 助理回覆 switch is on, pop up a system notification.
 * Looking at the conversation again marks its notice read.
 */
export function useAssistantReplyNotice({
  accountId,
  conversationKey,
  turns,
}: {
  accountId: string;
  conversationKey: string;
  turns: readonly V2Turn[];
}) {
  const workspace = useOptionalAssistantWorkspace();
  const owner = accountId ? `platform:${accountId}` : '';
  const workspaceOpen = workspace ? workspace.open : null;
  const latest = useRef({ owner, workspaceOpen });
  useLayoutEffect(() => {
    latest.current = { owner, workspaceOpen };
  });
  const seen = useRef({ key: conversationKey, count: turns.length });

  useEffect(() => {
    const previous = seen.current;
    seen.current = { key: conversationKey, count: turns.length };
    // A switch to another conversation, or turns restored on mount, is not a new reply.
    if (previous.key !== conversationKey || turns.length <= previous.count) return;
    const { owner: currentOwner, workspaceOpen: open } = latest.current;
    if (!currentOwner || !awayFromConversation(open)) return;
    const turn = turns[turns.length - 1];
    if (!turn) return;
    const at = Date.now();
    const title = turn.question || '問 nuni';
    const body = replyText(turn);
    recordAssistantReply({ owner: currentOwner }, {
      conversationId: conversationKey,
      title,
      body,
      href: ASSISTANT_REPLY_HREF,
      at,
    });
    if (document.visibilityState !== 'hidden' || agentNotificationPermission() !== 'granted') return;
    if (!notificationPopupAllowed(readNotificationPopupPrefs(currentOwner), 'assistantReplies', at)) return;
    anotherAgentTabIsVisible()
      .then((visible) => {
        if (visible) return;
        return showAgentNotification({
          id: `assistant-reply:${conversationKey}`,
          title: 'nuni 回覆了',
          body: assistantNoticePreview(body, 120) || assistantNoticePreview(title, 120),
          href: ASSISTANT_REPLY_HREF,
        });
      })
      .catch(() => {
        // A refused notification still leaves the notice on the notification page.
      });
  }, [turns, conversationKey]);

  // Coming back to the conversation reads what it answered.
  useEffect(() => {
    if (!owner) return;
    const check = () => {
      if (!awayFromConversation(latest.current.workspaceOpen)) markAssistantRepliesRead({ owner }, [conversationKey]);
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [owner, conversationKey, workspaceOpen]);
}

function awayFromConversation(workspaceOpen: boolean | null): boolean {
  if (typeof document === 'undefined') return false;
  if (document.visibilityState === 'hidden') return true;
  // On the assistant page the conversation is the page itself.
  if (window.location.pathname === ASSISTANT_REPLY_HREF) return false;
  return workspaceOpen === false;
}
