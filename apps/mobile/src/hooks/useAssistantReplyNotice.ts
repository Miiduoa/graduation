import { useEffect, useLayoutEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { notificationPopupAllowed } from '@campus/shared/src/notificationCenter';
import {
  AGENT_ANDROID_CHANNEL,
  agentNotificationPermission,
  ensureAgentNotificationChannel,
} from '../services/agentPerception/notificationScheduler';
import {
  ASSISTANT_REPLY_CONVERSATION_ID,
  ASSISTANT_REPLY_HREF,
  ASSISTANT_REPLY_NOTIFICATION_KIND,
  ASSISTANT_REPLY_POPUP_BODY,
  ASSISTANT_REPLY_POPUP_TITLE,
  markAssistantRepliesRead,
  recordAssistantReply,
} from '../services/assistantReplyNotices';
import { cachedNotificationPreferences, defaultNotificationPreferences } from '../services/notifications';

type ConversationMessage = { role: string; content: string };
export type AssistantReplyNavigation = {
  isFocused?: () => boolean;
  addListener?: (event: 'focus', callback: () => void) => (() => void) | undefined;
};

function awayFromConversation(navigation: AssistantReplyNavigation | undefined): boolean {
  return AppState.currentState !== 'active' || navigation?.isFocused?.() === false;
}

/**
 * Port of apps/web useAssistantReplyNotice. When nuni finishes a reply while nobody is looking at
 * the conversation (the app is in the background, or another tab is open), keep a notice on the
 * notification page; with the app in the background, the notification permission granted and the
 * account's 助理回覆 switch on outside quiet hours, also pop up a system notification. Looking at
 * the conversation again marks its notice read.
 *
 * The pop-up says only that nuni replied: a lock screen or a shared phone shows neither the
 * question nor the answer. Each wait (permission, saved switches, the OS) is followed by a fresh
 * look at the account, the conversation, the app state, the switches and the clock; a pop-up that
 * is no longer wanted once the OS has shown it is taken back.
 */
export function useAssistantReplyNotice({
  owner,
  uid,
  schoolId,
  messages,
  isScopeCurrent,
  navigation,
}: {
  /** `nuni:<account>` or `firebase:<uid>`; empty for a guest, who gets no notices. */
  owner: string;
  /** The school account whose saved switches decide the pop-up; empty for a nuni account. */
  uid: string;
  schoolId: string;
  messages: readonly ConversationMessage[];
  isScopeCurrent: () => boolean;
  navigation?: AssistantReplyNavigation;
}) {
  const latest = useRef({ owner, uid, schoolId, isScopeCurrent, navigation });
  useLayoutEffect(() => {
    latest.current = { owner, uid, schoolId, isScopeCurrent, navigation };
  });
  const seen = useRef({ owner, count: messages.length });
  // Each reply's pop-up belongs to one moment: a newer reply, another account, or leaving the
  // screen drops a pop-up still waiting.
  const popup = useRef(0);
  useEffect(
    () => () => {
      popup.current += 1;
    },
    [],
  );

  useEffect(() => {
    const previous = seen.current;
    seen.current = { owner, count: messages.length };
    if (previous.owner !== owner) {
      popup.current += 1;
      return;
    }
    // A cleared or replaced conversation is not a new reply.
    if (messages.length <= previous.count) return;
    if (!owner || !latest.current.isScopeCurrent() || !awayFromConversation(latest.current.navigation)) return;
    let reply: ConversationMessage | null = null;
    let replyAt = -1;
    for (let index = messages.length - 1; index >= previous.count; index -= 1) {
      if (messages[index]?.role === 'assistant' && messages[index].content.trim()) {
        reply = messages[index];
        replyAt = index;
        break;
      }
    }
    if (!reply) return;
    let question = '';
    for (let index = replyAt - 1; index >= 0; index -= 1) {
      if (messages[index]?.role === 'user') {
        question = messages[index].content;
        break;
      }
    }
    recordAssistantReply(owner, {
      conversationId: ASSISTANT_REPLY_CONVERSATION_ID,
      title: question || '問 nuni',
      body: reply.content,
      href: ASSISTANT_REPLY_HREF,
      at: Date.now(),
    });
    const ticket = ++popup.current;
    const currentOwner = owner;
    const stillAway = () =>
      popup.current === ticket &&
      latest.current.owner === currentOwner &&
      latest.current.isScopeCurrent() &&
      AppState.currentState === 'background';
    if (!stillAway()) return;
    const { uid: currentUid, schoolId: currentSchool } = latest.current;
    // The switches are read again after every wait, not kept from the first read: turning 助理回覆
    // or all notifications off, or changing quiet hours, while the OS is busy still counts. A read
    // that fails counts as no.
    const stillWanted = async () => {
      if (!stillAway()) return false;
      try {
        const preferences = currentUid
          ? ((await cachedNotificationPreferences(currentUid, currentSchool)) ?? defaultNotificationPreferences)
          : defaultNotificationPreferences;
        return stillAway() && notificationPopupAllowed(preferences, 'assistantReplies', Date.now());
      } catch {
        return false;
      }
    };
    void (async () => {
      if ((await agentNotificationPermission()) !== 'granted' || !stillAway()) return;
      if (!(await stillWanted())) return;
      await ensureAgentNotificationChannel();
      if (!(await stillWanted())) return;
      const identifier = await Notifications.scheduleNotificationAsync({
        content: {
          title: ASSISTANT_REPLY_POPUP_TITLE,
          body: ASSISTANT_REPLY_POPUP_BODY,
          data: { kind: ASSISTANT_REPLY_NOTIFICATION_KIND },
          sound: 'default',
          ...(Platform.OS === 'android' ? { channelId: AGENT_ANDROID_CHANNEL } : {}),
        } as Notifications.NotificationContentInput,
        trigger: null,
      });
      if (identifier && !(await stillWanted())) {
        await Notifications.dismissNotificationAsync?.(identifier);
      }
    })().catch(() => {
      // A refused pop-up still leaves the notice on the notification page.
    });
  }, [messages, owner]);

  // Coming back to the conversation reads what it answered.
  useEffect(() => {
    if (!owner) return;
    const check = () => {
      if (!awayFromConversation(latest.current.navigation)) {
        markAssistantRepliesRead(owner, [ASSISTANT_REPLY_CONVERSATION_ID]);
      }
    };
    check();
    const app = AppState.addEventListener('change', check);
    const focus = navigation?.addListener?.('focus', check);
    return () => {
      app.remove();
      focus?.();
    };
  }, [owner, navigation]);
}
