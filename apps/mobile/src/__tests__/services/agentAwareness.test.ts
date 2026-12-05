import { NuniError } from '@campus/shared/src/nuni';
import { createNativeAgentAwarenessClient } from '../../services/agentAwareness';
import { awarenessAccount, awarenessDeferred, awarenessSnapshot } from '../agentAwarenessFixtures';

function setup() {
  let current = true;
  const bffRequest = jest.fn().mockResolvedValue(awarenessSnapshot());
  const client = createNativeAgentAwarenessClient({ accountId: awarenessAccount, schoolId: 'pu', context: 'session-A',
    isCurrent: () => current, bffRequest });
  return { client, bffRequest, revoke: () => { current = false; } };
}
test('native reads use the fixed platform route and scoped school query', async () => {
  const { client, bffRequest } = setup();
  const controller = new AbortController();
  await expect(client.read(controller.signal)).resolves.toMatchObject({ accountId: awarenessAccount, schoolId: 'pu' });
  expect(bffRequest).toHaveBeenCalledWith('agent-awareness', 'session-A', undefined, undefined, { schoolId: 'pu' }, controller.signal);
});
test('read receipts reject another account or campus and fail after scope revocation', async () => {
  const { client, bffRequest, revoke } = setup();
  bffRequest.mockResolvedValueOnce(awarenessSnapshot({ schoolId: 'nthu' }));
  await expect(client.read()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  bffRequest.mockResolvedValueOnce(awarenessSnapshot({ accountId: awarenessAccount.replace('1111', '2222') }));
  await expect(client.read()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  const waiting = awarenessDeferred<unknown>(); bffRequest.mockReturnValueOnce(waiting.promise);
  const read = client.read(); revoke(); waiting.resolve(awarenessSnapshot());
  await expect(read).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
});
test('CAS mutations send only the scoped command and require exact committed revision and content', async () => {
  const { client, bffRequest } = setup();
  const previous = awarenessSnapshot();
  const preferences = { ...previous.preferences, enabled: true };
  bffRequest.mockResolvedValueOnce(awarenessSnapshot({ revision: 2, preferences }));
  const command = { type: 'preferences.update' as const, preferences };
  await expect(client.mutate(previous, command)).resolves.toMatchObject({ revision: 2, preferences });
  expect(bffRequest).toHaveBeenCalledWith('agent-awareness', 'session-A', { schoolId: 'pu', expectedRevision: 1, command }, undefined, undefined, undefined);
  bffRequest.mockResolvedValueOnce(awarenessSnapshot({ revision: 2 }));
  await expect(client.mutate(previous, command)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  bffRequest.mockResolvedValueOnce(awarenessSnapshot({ revision: 4, preferences }));
  await expect(client.mutate(previous, command)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});
test('a lost mutation response is not replayed and an abort stops publication', async () => {
  const { client, bffRequest } = setup();
  bffRequest.mockRejectedValueOnce(new NuniError(0, 'NETWORK_ERROR'));
  await expect(client.mutate(awarenessSnapshot(), { type: 'memory.clear' })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  expect(bffRequest).toHaveBeenCalledTimes(1);
  const pending = awarenessDeferred<unknown>(); bffRequest.mockReturnValueOnce(pending.promise);
  const controller = new AbortController(); const read = client.read(controller.signal);
  controller.abort(); pending.resolve(awarenessSnapshot());
  await expect(read).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
});
test('memory and notice acknowledgements prove the requested result rather than just a new revision', async () => {
  const { client, bffRequest } = setup();
  const memory = { id: 'mem_1', kind: 'goal' as const, text: '完成專題', expiresAt: null };
  bffRequest.mockResolvedValueOnce(awarenessSnapshot({ revision: 2 }));
  await expect(client.mutate(awarenessSnapshot(), { type: 'memory.upsert', memory })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  bffRequest.mockResolvedValueOnce(awarenessSnapshot({ revision: 2 }));
  await expect(client.mutate(awarenessSnapshot(), { type: 'notification.read', id: 'att_missing' })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});
