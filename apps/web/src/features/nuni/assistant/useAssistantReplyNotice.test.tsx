import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  AssistantWorkspaceContext,
  type AssistantWorkspace,
} from '@/components/AssistantWorkspaceContext';
import {
  readAssistantReplyNotices,
  rememberNotificationPopupPrefs,
} from '@/lib/notificationCenterStore';
import { normalizeNotificationPreferences } from '@campus/shared/src/notifications';
import { useAssistantReplyNotice } from './useAssistantReplyNotice';
import type { V2Turn } from './types';

const notify = vi.hoisted(() => ({
  permission: 'granted' as NotificationPermission | 'unsupported',
  shown: [] as Array<{ id: string; title: string; body: string; href: string | null }>,
  otherTabVisible: false,
}));
vi.mock('@/lib/agentPerception/notify', () => ({
  agentNotificationPermission: () => notify.permission,
  anotherAgentTabIsVisible: () => Promise.resolve(notify.otherTabVisible),
  showAgentNotification: (notice: (typeof notify.shown)[number]) => {
    notify.shown.push(notice);
    return Promise.resolve(true);
  },
}));

const OWNER = { owner: 'platform:acc-1' };
let visibility: DocumentVisibilityState = 'visible';

function turn(question: string, answer: string): V2Turn {
  return { question, reply: { answer, steps: [], cards: [] } };
}

function workspace(open: boolean) {
  function Workspace({ children }: { children: ReactNode }) {
    return (
      <AssistantWorkspaceContext.Provider value={{ open } as AssistantWorkspace}>
        {children}
      </AssistantWorkspaceContext.Provider>
    );
  }
  return Workspace;
}

function setVisibility(value: DocumentVisibilityState) {
  visibility = value;
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  notify.permission = 'granted';
  notify.shown = [];
  notify.otherTabVisible = false;
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});

afterEach(() => {
  vi.restoreAllMocks();
});

it('keeps a notice and pops up when a reply lands in a background tab', async () => {
  let turns: V2Turn[] = [turn('先前的問題', '先前的回答')];
  const { rerender } = renderHook(
    () => useAssistantReplyNotice({ accountId: 'acc-1', conversationKey: 'conv-1', turns }),
    { wrapper: workspace(true) },
  );
  expect(readAssistantReplyNotices(OWNER)).toEqual([]);
  visibility = 'hidden';
  turns = [...turns, turn('明天要交什麼', '明天要交 **兩份** 作業')];
  rerender();
  const [notice] = readAssistantReplyNotices(OWNER);
  expect(notice).toMatchObject({ conversationId: 'conv-1', title: '明天要交什麼', body: '明天要交 兩份 作業', read: false });
  await waitFor(() => expect(notify.shown).toHaveLength(1));
  expect(notify.shown[0]).toMatchObject({ id: 'assistant-reply:conv-1', body: '明天要交 兩份 作業', href: '/ai-assistant' });

  act(() => setVisibility('visible'));
  expect(readAssistantReplyNotices(OWNER)[0].read).toBe(true);
});

it('stays quiet while the conversation is in front of the user', () => {
  let turns: V2Turn[] = [];
  const { rerender } = renderHook(
    () => useAssistantReplyNotice({ accountId: 'acc-1', conversationKey: 'conv-1', turns }),
    { wrapper: workspace(true) },
  );
  turns = [turn('問題', '回答')];
  rerender();
  expect(readAssistantReplyNotices(OWNER)).toEqual([]);
  expect(notify.shown).toEqual([]);
});

it('keeps a notice without a pop-up when the panel is closed on a visible page', async () => {
  let turns: V2Turn[] = [];
  const { rerender } = renderHook(
    () => useAssistantReplyNotice({ accountId: 'acc-1', conversationKey: 'conv-1', turns }),
    { wrapper: workspace(false) },
  );
  turns = [turn('問題', '回答')];
  rerender();
  expect(readAssistantReplyNotices(OWNER)).toHaveLength(1);
  await Promise.resolve();
  expect(notify.shown).toEqual([]);
});

it('follows the 助理回覆 switch and quiet hours for the pop-up only', async () => {
  rememberNotificationPopupPrefs(OWNER.owner, normalizeNotificationPreferences({ assistantReplies: false }));
  visibility = 'hidden';
  let turns: V2Turn[] = [];
  const { rerender } = renderHook(
    () => useAssistantReplyNotice({ accountId: 'acc-1', conversationKey: 'conv-1', turns }),
    { wrapper: workspace(true) },
  );
  turns = [turn('問題', '回答')];
  rerender();
  expect(readAssistantReplyNotices(OWNER)).toHaveLength(1);
  await Promise.resolve();
  expect(notify.shown).toEqual([]);
});

it('does not treat a restored or switched conversation as a new reply', () => {
  visibility = 'hidden';
  let key = 'conv-1';
  let turns: V2Turn[] = [turn('一', '一')];
  const { rerender } = renderHook(
    () => useAssistantReplyNotice({ accountId: 'acc-1', conversationKey: key, turns }),
    { wrapper: workspace(true) },
  );
  key = 'conv-2';
  turns = [turn('一', '一'), turn('二', '二'), turn('三', '三')];
  rerender();
  expect(readAssistantReplyNotices(OWNER)).toEqual([]);
});
