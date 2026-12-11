import { expect, it } from 'vitest';
import { conversationNavigationBlock } from './conversationNavigation';
import type { V2ActionState, V2Turn } from './types';

const turn: V2Turn = {
  question: '安排作業',
  reply: { answer: '請核對', steps: [], cards: [{
    tool: 'propose_personal_event', args: {}, schoolId: 'pu',
    token: 'token', mutationId: 'operation-1', destination: '行事曆',
  }] },
};
const ready = { pending: false, journalReady: true, recoveredDraft: false };

it('does not detach an operation while executing, checking, uncertain or awaiting confirmation', () => {
  for (const state of [undefined,
    { status: 'executing' }, { status: 'checking' },
    { status: 'unknown', message: '等待核對' },
    { status: 'conflict', message: '資料已變更' },
    { status: 'absent', message: '沒有回條', retryable: true },
  ] as Array<V2ActionState | undefined>) {
    expect(conversationNavigationBlock([turn], state ? { 'operation-1': state } : {}, ready)).not.toBe('');
  }
});

it('keeps an unread journal and recovered draft reachable before a conversation switch', () => {
  expect(conversationNavigationBlock([], {}, { ...ready, journalReady: false })).not.toBe('');
  expect(conversationNavigationBlock([], {}, { ...ready, recoveredDraft: true })).not.toBe('');
  expect(conversationNavigationBlock([], {}, { ...ready, pending: true })).not.toBe('');
});

it('allows an explicitly cancelled proposal and a read-only conversation to be archived', () => {
  expect(conversationNavigationBlock([turn], { 'operation-1': { status: 'cancelled' } }, ready)).toBe('');
  expect(conversationNavigationBlock([], {}, ready)).toBe('');
});
