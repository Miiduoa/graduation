import { beforeEach, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import type { AgentAwarenessMutation } from '@campus/shared/src/agentAwareness';
import { awarenessAlice, awarenessSnapshot } from './agentAwareness.testSupport';
import { AgentAwarenessResultUnknownError, readAgentAwareness, updateAgentAwareness } from './agentAwarenessClient';
import { writeAgentAwarenessWithReadback } from './agentAwarenessWriteReadback';

vi.mock('./agentAwarenessClient', async (original) => ({
  ...(await original<typeof import('./agentAwarenessClient')>()),
  readAgentAwareness: vi.fn(),
  updateAgentAwareness: vi.fn(),
}));

const mutation: AgentAwarenessMutation = {
  schoolId: 'pu',
  expectedRevision: 0,
  command: { type: 'memory.clear' },
};

beforeEach(() => vi.resetAllMocks());

it('confirms only the validated mutation response and does not perform an extra read', async () => {
  const snapshot = { ...awarenessSnapshot(), revision: 1, memories: [] };
  vi.mocked(updateAgentAwareness).mockResolvedValue(snapshot);
  await expect(writeAgentAwarenessWithReadback(awarenessAlice, mutation)).resolves.toEqual({
    status: 'confirmed', snapshot,
  });
  expect(updateAgentAwareness).toHaveBeenCalledTimes(1);
  expect(readAgentAwareness).not.toHaveBeenCalled();
});

it('keeps a lost write unconfirmed even when a read returns matching values and the next revision', async () => {
  const writeError = new NuniError(0, 'NETWORK_ERROR');
  const latest = { ...awarenessSnapshot(), revision: 1, memories: [] };
  vi.mocked(updateAgentAwareness).mockRejectedValue(writeError);
  vi.mocked(readAgentAwareness).mockResolvedValue(latest);
  const signal = new AbortController().signal;
  await expect(writeAgentAwarenessWithReadback(awarenessAlice, mutation, signal)).resolves.toEqual({
    status: 'unconfirmed', latest, writeError,
  });
  expect(updateAgentAwareness).toHaveBeenCalledTimes(1);
  expect(readAgentAwareness).toHaveBeenCalledExactlyOnceWith(awarenessAlice, signal);
});

it('reuses the readback already spent by updateAgentAwareness instead of reading again', async () => {
  const latest = { ...awarenessSnapshot(), revision: 0 };
  const writeError = new AgentAwarenessResultUnknownError(latest);
  vi.mocked(updateAgentAwareness).mockRejectedValue(writeError);
  await expect(writeAgentAwarenessWithReadback(awarenessAlice, mutation)).resolves.toEqual({
    status: 'unconfirmed', latest, writeError,
  });
  expect(readAgentAwareness).not.toHaveBeenCalled();
  const unreadable = new AgentAwarenessResultUnknownError(null);
  vi.mocked(updateAgentAwareness).mockRejectedValue(unreadable);
  await expect(writeAgentAwarenessWithReadback(awarenessAlice, mutation)).resolves.toEqual({
    status: 'unconfirmed', latest: null, writeError: unreadable,
  });
  expect(readAgentAwareness).not.toHaveBeenCalled();
});

it('retains uncertainty when the read fails, without retrying either request', async () => {
  const writeError = new NuniError(502, 'INVALID_RESPONSE');
  const readError = new NuniError(0, 'NETWORK_ERROR');
  vi.mocked(updateAgentAwareness).mockRejectedValue(writeError);
  vi.mocked(readAgentAwareness).mockRejectedValue(readError);
  await expect(writeAgentAwarenessWithReadback(awarenessAlice, mutation)).resolves.toEqual({
    status: 'unconfirmed', latest: null, writeError, readError,
  });
  expect(updateAgentAwareness).toHaveBeenCalledTimes(1);
  expect(readAgentAwareness).toHaveBeenCalledTimes(1);
});

it.each([new NuniError(401, 'UNAUTHENTICATED'), new NuniError(403, 'FORBIDDEN'),
  new NuniError(409, 'SESSION_CHANGED')])('does not read after access or session invalidation: %s', async error => {
  vi.mocked(updateAgentAwareness).mockRejectedValue(error);
  await expect(writeAgentAwarenessWithReadback(awarenessAlice, mutation)).resolves.toMatchObject({
    status: 'unconfirmed', latest: null,
  });
  expect(readAgentAwareness).not.toHaveBeenCalled();
});

it('aborts a stale scope without starting a read or returning private results', async () => {
  const controller = new AbortController();
  vi.mocked(updateAgentAwareness).mockImplementation(async () => {
    controller.abort();
    throw new NuniError(0, 'NETWORK_ERROR');
  });
  await expect(writeAgentAwarenessWithReadback(awarenessAlice, mutation, controller.signal))
    .rejects.toMatchObject({ name: 'AbortError' });
  expect(readAgentAwareness).not.toHaveBeenCalled();
});

it('does not send a mutation for a different school', async () => {
  await expect(writeAgentAwarenessWithReadback(awarenessAlice, { ...mutation, schoolId: 'nthu' }))
    .rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  expect(updateAgentAwareness).not.toHaveBeenCalled();
  expect(readAgentAwareness).not.toHaveBeenCalled();
});
