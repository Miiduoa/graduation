import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { currentAgentAttention, agentAwarenessAnswer } from '@/lib/agentAwarenessView';
import { awarenessSnapshot } from '@/lib/agentAwareness.testSupport';
import { AwarenessBriefing } from './AwarenessBriefing';

it('keeps a compact summary collapsed and navigates to the original task in its campus', () => {
  const snapshot = awarenessSnapshot();
  snapshot.notifications[0].href = '/classroom/course/cw_11111111-1111-4111-8111-111111111111#quiz-task-1';
  render(<AwarenessBriefing awareness={{ snapshot, scopeKey: 'scope', loading: false, stale: false, error: '', refresh: vi.fn() }} />);
  const details = screen.getByText('帳號記憶與提醒').closest('details')!;
  expect(details.open).toBe(false);
  fireEvent.click(screen.getByText('帳號記憶與提醒'));
  expect(details.open).toBe(true);
  expect(screen.getByRole('link', { name: '查看來源' }).getAttribute('href')).toBe('/classroom/course/cw_11111111-1111-4111-8111-111111111111?schoolId=pu#quiz-task-1');
});

it.each(['queued', 'read', 'dismissed', 'expired', 'revoked'] as const)('does not surface a %s reminder as new', state => {
  const snapshot = awarenessSnapshot(); snapshot.notifications[0].state = state;
  expect(currentAgentAttention(snapshot)).toEqual([]);
});

it.each(['completed', 'closed', 'cancelled'] as const)('withdraws reminders when the verified task becomes %s', state => {
  const snapshot = awarenessSnapshot(); snapshot.observations[0].state = state;
  expect(currentAgentAttention(snapshot)).toEqual([]);
});

it('rejects outdated versions, missing observations, expired source evidence, and disabled sources', () => {
  for (const change of [
    (value: ReturnType<typeof awarenessSnapshot>) => { value.observations[0].version = 'replacement'; },
    (value: ReturnType<typeof awarenessSnapshot>) => { value.observations = []; },
    (value: ReturnType<typeof awarenessSnapshot>) => { value.sources[0].validUntil = value.serverTime; },
    (value: ReturnType<typeof awarenessSnapshot>) => { value.preferences.sources.coursework = false; },
  ]) {
    const snapshot = awarenessSnapshot(); change(snapshot); expect(currentAgentAttention(snapshot)).toEqual([]);
  }
});

it('preserves uncertainty in a model-free memory answer and excludes expired memories', () => {
  const snapshot = awarenessSnapshot();
  snapshot.memories[0].expiresAt = snapshot.serverTime;
  snapshot.sources[0] = { source: 'coursework', status: 'unavailable', coverage: 'none', checkedAt: null, validUntil: null, itemCount: 0, message: null };
  const answer = agentAwarenessAnswer(snapshot);
  expect(answer).not.toContain('重要作業提早一天提醒');
  expect(answer).toContain('不能據此判定所有事情都已完成');
});
