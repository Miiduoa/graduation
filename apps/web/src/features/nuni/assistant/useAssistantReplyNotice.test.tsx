import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  /** When set, the other-tab check waits until the test resolves it. */
  pendingCheck: null as null | { resolve: (visible: boolean) => void },
}));
vi.mock('@/lib/agentPerception/notify', () => ({
  agentNotificationPermission: () => notify.permission,
  anotherAgentTabIsVisible: () =>
    notify.pendingCheck
      ? new Promise<boolean>((resolve) => {
          notify.pendingCheck!.resolve = resolve;
        })
      : Promise.resolve(notify.otherTabVisible),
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
  notify.pendingCheck = null;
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
  // The pop-up may show on a lock screen: it says a reply is ready, never what was asked or answered.
  expect(notify.shown[0]).toEqual({ id: 'assistant-reply:conv-1', title: 'nuni 回覆了', body: '點一下回到對話', href: '/ai-assistant' });

  act(() => setVisibility('visible'));
  expect(readAssistantReplyNotices(OWNER)[0].read).toBe(true);
});

it('lists a reply seen as it finished as read, with no pop-up', async () => {
  let turns: V2Turn[] = [];
  const { rerender } = renderHook(
    () => useAssistantReplyNotice({ accountId: 'acc-1', conversationKey: 'conv-1', turns }),
    { wrapper: workspace(true) },
  );
  turns = [turn('問題', '回答')];
  rerender();
  expect(readAssistantReplyNotices(OWNER)).toEqual([
    expect.objectContaining({ conversationId: 'conv-1', title: '問題', body: '回答', read: true }),
  ]);
  await Promise.resolve();
  expect(notify.shown).toEqual([]);
});

it('lists a reply on the assistant page as read even with the panel closed', () => {
  window.history.pushState({}, '', '/ai-assistant');
  try {
    let turns: V2Turn[] = [];
    const { rerender } = renderHook(
      () => useAssistantReplyNotice({ accountId: 'acc-1', conversationKey: 'conv-1', turns }),
      { wrapper: workspace(false) },
    );
    turns = [turn('問題', '回答')];
    rerender();
    expect(readAssistantReplyNotices(OWNER)).toEqual([expect.objectContaining({ read: true })]);
  } finally {
    window.history.pushState({}, '', '/');
  }
});

it('keeps a reply for its own account only', () => {
  let turns: V2Turn[] = [];
  const { rerender } = renderHook(
    () => useAssistantReplyNotice({ accountId: 'acc-1', conversationKey: 'conv-1', turns }),
    { wrapper: workspace(true) },
  );
  turns = [turn('問題', '回答')];
  rerender();
  expect(readAssistantReplyNotices(OWNER)).toHaveLength(1);
  expect(readAssistantReplyNotices({ owner: 'platform:acc-2' })).toEqual([]);
});

it('keeps a notice without a pop-up when the panel is closed on a visible page', async () => {
  let turns: V2Turn[] = [];
  const { rerender } = renderHook(
    () => useAssistantReplyNotice({ accountId: 'acc-1', conversationKey: 'conv-1', turns }),
    { wrapper: workspace(false) },
  );
  turns = [turn('問題', '回答')];
  rerender();
  expect(readAssistantReplyNotices(OWNER)).toEqual([expect.objectContaining({ read: false })]);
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

describe('a pop-up still waiting on the other-tab check', () => {
  function quietNow() {
    const taipei = new Date(Date.now() + 8 * 60 * 60_000);
    const minute = taipei.getUTCHours() * 60 + taipei.getUTCMinutes();
    const clock = (value: number) =>
      `${String(Math.floor(((value + 1440) % 1440) / 60)).padStart(2, '0')}:${String(((value + 1440) % 1440) % 60).padStart(2, '0')}`;
    return { quietHoursEnabled: true, quietHoursStart: clock(minute - 5), quietHoursEnd: clock(minute + 60) };
  }

  function replyWhileAway(open = true) {
    visibility = 'hidden';
    notify.pendingCheck = { resolve: () => undefined };
    const props = { accountId: 'acc-1', conversationKey: 'conv-1', turns: [] as V2Turn[] };
    const view = renderHook((current: typeof props) => useAssistantReplyNotice(current), {
      wrapper: workspace(open),
      initialProps: props,
    });
    const next = { ...props, turns: [turn('明天要交什麼', '兩份作業')] };
    view.rerender(next);
    expect(readAssistantReplyNotices(OWNER)).toHaveLength(1);
    const settle = async (visible: boolean) => {
      await act(async () => {
        notify.pendingCheck!.resolve(visible);
        await Promise.resolve();
        await Promise.resolve();
      });
    };
    return { ...view, props: next, settle };
  }

  it('pops up when the page stays in the background and no other tab is in front', async () => {
    const { settle } = replyWhileAway();
    await settle(false);
    expect(notify.shown).toHaveLength(1);
  });

  it('stays quiet when another tab is in front', async () => {
    const { settle } = replyWhileAway();
    await settle(true);
    expect(notify.shown).toEqual([]);
  });

  it('stays quiet when the user comes back to this tab meanwhile', async () => {
    const { settle } = replyWhileAway();
    act(() => setVisibility('visible'));
    await settle(false);
    expect(notify.shown).toEqual([]);
  });

  it('stays quiet when the account changes meanwhile', async () => {
    const { settle, rerender, props } = replyWhileAway();
    rerender({ ...props, accountId: 'acc-2' });
    await settle(false);
    expect(notify.shown).toEqual([]);
  });

  it('stays quiet when 助理回覆 is turned off meanwhile', async () => {
    const { settle } = replyWhileAway();
    rememberNotificationPopupPrefs(OWNER.owner, normalizeNotificationPreferences({ assistantReplies: false }));
    await settle(false);
    expect(notify.shown).toEqual([]);
  });

  it('stays quiet when quiet hours start meanwhile', async () => {
    const { settle } = replyWhileAway();
    rememberNotificationPopupPrefs(OWNER.owner, normalizeNotificationPreferences(quietNow()));
    await settle(false);
    expect(notify.shown).toEqual([]);
  });

  it('stays quiet once the conversation is gone', async () => {
    const { settle, unmount } = replyWhileAway();
    unmount();
    await settle(false);
    expect(notify.shown).toEqual([]);
  });

  it('stays quiet when the user switches to another conversation meanwhile', async () => {
    const { settle, rerender, props } = replyWhileAway();
    rerender({ ...props, conversationKey: 'conv-2', turns: [] });
    await settle(false);
    expect(notify.shown).toEqual([]);
  });
});
