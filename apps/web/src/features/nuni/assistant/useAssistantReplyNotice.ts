'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { notificationPopupAllowed } from '@campus/shared/src/notificationCenter';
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
export const ASSISTANT_REPLY_POPUP_BODY = '點一下回到對話';

function replyText(turn: V2Turn): string {
  return turn.reply?.answer?.trim() || '';
}

/**
 * Every finished reply leaves a notice on the notification page. A reply that lands while the user is
 * looking at the conversation is filed as read; one that lands while nobody is looking (the tab is in
 * the background, or the panel is closed and this is not the assistant page) stays unread and, if the
 * browser allows it and the account's 助理回覆 switch is on, pops up a system notification.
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
  // Each reply's pop-up belongs to one moment: a newer reply, another conversation or account, or
  // unmounting drops a pop-up still waiting on the other-tab check or the service worker.
  const popup = useRef(0);
  useEffect(() => () => {
    popup.current += 1;
  }, []);

  useEffect(() => {
    const previous = seen.current;
    seen.current = { key: conversationKey, count: turns.length };
    if (previous.key !== conversationKey) popup.current += 1;
    // A switch to another conversation, or turns restored on mount, is not a new reply.
    if (previous.key !== conversationKey || turns.length <= previous.count) return;
    const { owner: currentOwner, workspaceOpen: open } = latest.current;
    if (!currentOwner) return;
    const turn = turns[turns.length - 1];
    if (!turn) return;
    const away = awayFromConversation(open);
    const at = Date.now();
    const title = turn.question || '問 nuni';
    const body = replyText(turn);
    recordAssistantReply({ owner: currentOwner }, {
      conversationId: conversationKey,
      title,
      body,
      href: ASSISTANT_REPLY_HREF,
      at,
      read: !away,
    });
    // Seen as it finished: listed for later, with nothing to interrupt.
    if (!away) return;
    const ticket = ++popup.current;
    // Asked before the other-tab check and again after every wait, with the switches and clock of
    // that moment: the user may have come back, changed account or conversation, turned 助理回覆
    // off or entered quiet hours meanwhile. The notice above stays on the notification page.
    const stillWanted = () =>
      popup.current === ticket &&
      latest.current.owner === currentOwner &&
      seen.current.key === conversationKey &&
      document.visibilityState === 'hidden' &&
      agentNotificationPermission() === 'granted' &&
      notificationPopupAllowed(readNotificationPopupPrefs(currentOwner), 'assistantReplies', Date.now());
    if (!stillWanted()) return;
    anotherAgentTabIsVisible()
      .then((visible) => {
        if (visible || !stillWanted()) return;
        return showAgentNotification(
          {
            id: `assistant-reply:${conversationKey}`,
            title: 'nuni 回覆了',
            // A system notification can show on a lock screen or a shared screen, so it carries
            // neither the question nor the answer; both wait on the notification page.
            body: ASSISTANT_REPLY_POPUP_BODY,
            href: ASSISTANT_REPLY_HREF,
          },
          stillWanted,
        );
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
