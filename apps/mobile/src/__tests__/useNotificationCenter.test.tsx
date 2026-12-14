import React from 'react';
import { act, renderHook } from '@testing-library/react-native';
import { useNotificationCenter } from '../hooks/useNotificationCenter';
import { useNotificationBellCount } from '../hooks/useNotificationBellCount';
import { AgentPerceptionContext } from '../state/agentPerceptionContext';
import {
  assistantReplyOwner,
  markAssistantRepliesRead,
  recordAssistantReply,
  resetAssistantReplyNoticesForTests,
} from '../services/assistantReplyNotices';

let mockInbox: { unreadCount: number } | null = { unreadCount: 2 };
jest.mock('../state/notifications', () => ({
  useOptionalNotifications: () => mockInbox,
}));
jest.mock('../app/rootNavigation', () => ({
  rootNavigateNested: jest.fn(),
  rootNavigateNested2: jest.fn(),
  rootNavigateAssistant: jest.fn(),
}));

const NOW = Date.parse('2026-12-13T02:00:00.000Z');
function insight(id: string, kind: string, extra: Record<string, unknown> = {}) {
  return { id, kind, level: 'soon', state: 'new', title: id, body: '', href: '/timetable', raisedAt: NOW, firstAt: NOW, ...extra };
}

function wrapperFor(value: unknown) {
  return ({ children }: { children: React.ReactNode }) => (
    <AgentPerceptionContext.Provider value={value as never}>{children}</AgentPerceptionContext.Provider>
  );
}

const perception = {
  identity: { owner: 'firebase:alice', schoolId: 'pu', kind: 'firebase' },
  active: [
    insight('class:1', 'class_soon'),
    insight('due:1', 'deadline', { state: 'seen' }),
    insight('work:1', 'new_work', { level: 'fyi' }),
    insight('brief:1', 'morning_brief'),
    insight('notice:1', 'notification'),
  ],
  markSeen: jest.fn(),
  open: jest.fn(),
};

beforeEach(() => {
  resetAssistantReplyNoticesForTests();
  mockInbox = { unreadCount: 2 };
  recordAssistantReply('firebase:alice', {
    conversationId: 'campus-assistant',
    title: '問題',
    body: '回答',
    href: '/ai-assistant',
    at: NOW,
  });
  recordAssistantReply('firebase:bob', {
    conversationId: 'campus-assistant',
    title: '別人的',
    body: '別人的',
    href: '/ai-assistant',
    at: NOW,
  });
});

test('the bell adds this phone’s unseen reminders and unread replies to the inbox', () => {
  const view = renderHook(() => useNotificationBellCount(), { wrapper: wrapperFor(perception) });
  // 2 inbox + the class reminder (the seen deadline, the background note and summaries do not count) + 1 reply.
  expect(view.result.current).toBe(4);
  act(() => markAssistantRepliesRead('firebase:alice'));
  expect(view.result.current).toBe(3);
});

test('a guest or a missing provider adds nothing', () => {
  const guest = { ...perception, identity: { owner: 'guest:device', schoolId: 'pu', kind: 'guest' }, active: [] };
  expect(renderHook(() => useNotificationBellCount(), { wrapper: wrapperFor(guest) }).result.current).toBe(2);
  mockInbox = null;
  expect(renderHook(() => useNotificationCenter()).result.current).toEqual(
    expect.objectContaining({ owner: '', rows: [], badgeCount: 0 }),
  );
});

test('notices are filed under the same owner names as the rest of the phone', () => {
  expect(assistantReplyOwner({ platformAccountId: 'acc', uid: '' })).toBe('nuni:acc');
  expect(assistantReplyOwner({ platformAccountId: undefined, uid: 'alice' })).toBe('firebase:alice');
  expect(assistantReplyOwner({ uid: '' })).toBe('');
});
