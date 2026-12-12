import AsyncStorage from '@react-native-async-storage/async-storage';
import { createNativeAssistantV2, type NativeAssistantAccess } from '../services/nativeAssistantV2';
import { loadPersonalImports, editPersonalImport } from '../services/personalImports';
import { assignmentArgs, assignmentCard, assignmentReceipt, calendarReceipt, nativeAccount, nativeCard, nativeMutation } from './helpers/nativeAssistantFixtures';

let active = true;
const request = jest.fn();
const access = (): NativeAssistantAccess => ({ accountId: nativeAccount, schoolId: 'pu', context: 'local-native-context', isCurrent: () => active,
  bffRequest: request });
const savedSet = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
const savedGet = jest.mocked(AsyncStorage.getItem).getMockImplementation()!;
const ask = (client: ReturnType<typeof createNativeAssistantV2>) => client.ask('請幫我安排英文讀書', { consent: true, taskProfile: 'student', history: [] });
function setup(card = nativeCard) {
  request.mockImplementation(async (path, _context, input) => {
    if (path === 'assistant-native/capability') return { enabled: true, version: 2, ready: true, writesEnabled: true };
    if (path === 'assistant-native/ask' || path === 'assistant-native/assignment-preview') return input.routeToken
      ? { answer: '請確認這筆操作', cards: [card] } : { bootstrap: true, conversationId: 'server-conversation', routeToken: 'route-token' };
    return card.tool === 'propose_assignment_submission' ? assignmentReceipt() : calendarReceipt();
  });
  return createNativeAssistantV2(access());
}
beforeEach(async () => {
  jest.mocked(AsyncStorage.setItem).mockReset().mockImplementation(savedSet);
  jest.mocked(AsyncStorage.getItem).mockReset().mockImplementation(savedGet);
  await AsyncStorage.clear(); jest.clearAllMocks(); request.mockReset(); active = true;
});
afterEach(() => jest.restoreAllMocks());

test('bootstrap and ask produce only a review; explicit confirmation writes once then verifies the exact cloud row and native mirror', async () => {
  const client = setup();
  const reply = await ask(client), card = reply.cards[0];
  expect(request.mock.calls.map(call => call[0])).toEqual(['assistant-native/ask', 'assistant-native/ask']);
  expect(request.mock.calls[0][2]).not.toHaveProperty('routeToken');
  expect(request.mock.calls[1][2]).toMatchObject({ conversationId: 'server-conversation', routeToken: 'route-token', consent: true });
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  const confirmed = await client.perform('confirm', card);
  expect(confirmed).toMatchObject({ state: 'verified', local: 'ready', receipt: calendarReceipt() });
  const ledger = await loadPersonalImports({ owner: `nuni:${nativeAccount}`, schoolId: 'pu' });
  expect(ledger.records).toEqual([calendarReceipt().record]);
  expect(ledger.sync).toMatchObject({ enabled: false, acknowledged: [{ record: calendarReceipt().record, revision: 1 }] });
  expect(request.mock.calls[2][2]).toEqual({ schoolId: 'pu', conversationId: 'server-conversation', token: card.token, args: card.args });
  await client.perform('confirm', card);
  expect(request.mock.calls.map(call => call[0])).toEqual(['assistant-native/ask', 'assistant-native/ask', 'assistant-native/confirm', 'assistant-native/reconcile']);
});

test('cloud data requires explicit consent and cancellation never replays a late ask', async () => {
  const client = setup();
  expect(() => client.ask('任意問題', { consent: false, taskProfile: 'student', history: [] })).toThrow();
  expect(request).not.toHaveBeenCalled();
  const controller = new AbortController();
  let finish!: (raw: unknown) => void;
  request.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const pending = client.ask('測試取消', { consent: true, taskProfile: 'student', history: [], signal: controller.signal });
  for (let i = 0; i < 20 && !finish; i++) await new Promise(resolve => setTimeout(resolve, 0));
  controller.abort(); finish({ bootstrap: true, conversationId: 'conv', routeToken: 'route' });
  await expect(pending).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
  expect(request).toHaveBeenCalledTimes(1);
});

test('a lost confirm reply persists the exact original operation, blocks duplicate writes but permits reads and only read-only reconciliation after remount', async () => {
  const client = setup(); const [card] = (await ask(client)).cards;
  request.mockRejectedValueOnce(new Error('network response lost'));
  expect(await client.perform('confirm', card)).toMatchObject({ state: 'unknown' });
  expect(await ask(client)).toMatchObject({ cards: [], blockedReason: expect.stringContaining('先前操作') });
  client.dispose();
  const restored = createNativeAssistantV2(access());
  const tasks = await restored.restore();
  expect(tasks).toHaveLength(1); expect(tasks[0].card).toEqual(card);
  expect(await restored.perform('confirm', tasks[0].card)).toMatchObject({ state: 'verified' });
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
  expect(request.mock.calls.at(-1)?.[0]).toBe('assistant-native/reconcile');
  expect(request.mock.calls.at(-1)?.[2]).toMatchObject({ conversationId: 'server-conversation', token: card.token, args: card.args });
});

test('storage failure prevents dispatch; duplicate clicks share one in-flight operation', async () => {
  const client = setup(); const [card] = (await ask(client)).cards;
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk full'));
  await expect(client.perform('confirm', card)).rejects.toThrow('disk full');
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(0);
  const results = await Promise.all([client.perform('confirm', card), client.perform('confirm', card)]);
  expect(results.every(result => result.state === 'verified')).toBe(true);
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
});

test.each(['account', 'school', 'dispose'] as const)('%s invalidation rejects late results and cannot mirror another scope', async kind => {
  const client = setup(); const [card] = (await ask(client)).cards;
  let finish!: (raw: unknown) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = client.perform('confirm', card);
  for (let i = 0; i < 20 && !finish; i++) await new Promise(resolve => setTimeout(resolve, 0));
  if (kind === 'dispose') client.dispose(); else active = false;
  finish(calendarReceipt());
  await expect(pending).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect((await loadPersonalImports({ owner: `nuni:${nativeAccount}`, schoolId: 'pu' })).records).toHaveLength(0);
});

test('a receipt with changed content never appears successful and is never locally mirrored', async () => {
  const client = setup(); const [card] = (await ask(client)).cards;
  const receipt = calendarReceipt(); receipt.record.title = '其他行程';
  request.mockResolvedValueOnce(receipt);
  expect(await client.perform('confirm', card)).toMatchObject({ state: 'unknown' });
  expect((await loadPersonalImports({ owner: `nuni:${nativeAccount}`, schoolId: 'pu' })).records).toHaveLength(0);
});

test('cloud readback cannot overwrite a locally edited row', async () => {
  const client = setup(); const [card] = (await ask(client)).cards;
  await client.perform('confirm', card);
  await editPersonalImport({ owner: `nuni:${nativeAccount}`, schoolId: 'pu' }, (await loadPersonalImports({ owner: `nuni:${nativeAccount}`, schoolId: 'pu' })).records[0], { ...calendarReceipt().record, title: '手機更改的名稱' });
  expect(await client.perform('reconcile', card)).toMatchObject({ state: 'verified', local: 'unavailable' });
  expect((await loadPersonalImports({ owner: `nuni:${nativeAccount}`, schoolId: 'pu' })).records[0].title).toBe('手機更改的名稱');
});

test('assignment literal preview and verified submission never use model ask or calendar storage', async () => {
  const client = setup(assignmentCard as typeof nativeCard);
  const [card] = (await client.previewAssignment({ workspaceId: assignmentArgs.workspaceId, assignmentId: assignmentArgs.assignmentId, body: assignmentArgs.body })).cards;
  expect(request.mock.calls.map(call => call[0])).toEqual(['assistant-native/assignment-preview', 'assistant-native/assignment-preview']);
  expect(request.mock.calls[1][2].task.body).toBe(assignmentArgs.body);
  expect(await client.perform('confirm', card)).toMatchObject({ state: 'submitted', receipt: assignmentReceipt() });
  expect(jest.mocked(AsyncStorage.setItem).mock.calls.every(([key]) => key.startsWith('campus.native-assistant.v2:'))).toBe(true);
});

test('a verified assignment receipt survives a final journal publication failure with a visible warning and no replay', async () => {
  const client = setup(assignmentCard as typeof nativeCard);
  const [card] = (await client.previewAssignment({ workspaceId: assignmentArgs.workspaceId,
    assignmentId: assignmentArgs.assignmentId, body: assignmentArgs.body })).cards;
  jest.mocked(AsyncStorage.setItem).mockImplementationOnce(savedSet).mockRejectedValueOnce(new Error('disk full'));
  expect(await client.perform('confirm', card)).toMatchObject({ state: 'submitted', receipt: assignmentReceipt(),
    message: '已核對雲端結果；此裝置的後續紀錄尚未完整保存，請重新核對。' });
  expect(await client.restore()).toMatchObject([{ state: 'unknown', card }]);
  expect(await client.perform('reconcile', card)).toMatchObject({ state: 'submitted', receipt: assignmentReceipt() });
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
  expect(request.mock.calls.at(-1)?.[0]).toBe('assistant-native/reconcile');
});

test.each(['account', 'body', 'hash', 'operation'])('assignment %s mismatch remains unknown', async changed => {
  const client = setup(assignmentCard as typeof nativeCard);
  const [card] = (await client.previewAssignment({ workspaceId: assignmentArgs.workspaceId, assignmentId: assignmentArgs.assignmentId, body: assignmentArgs.body })).cards;
  const receipt: Record<string, unknown> = assignmentReceipt();
  if (changed === 'account') receipt.platformAccountId = nativeAccount.replace('11111111', '22222222');
  if (changed === 'body') receipt.body = 'different';
  if (changed === 'hash') receipt.bodyHash = 'd'.repeat(64);
  if (changed === 'operation') receipt.operation = 'calendar.create';
  request.mockResolvedValueOnce(receipt);
  expect(await client.perform('confirm', card)).toMatchObject({ state: 'unknown' });
});

test('a verified submission remains available after restart only as a readback of its original card', async () => {
  const client = setup(assignmentCard as typeof nativeCard);
  const [card] = (await client.previewAssignment({ workspaceId: assignmentArgs.workspaceId, assignmentId: assignmentArgs.assignmentId, body: assignmentArgs.body })).cards;
  expect(await client.perform('confirm', card)).toMatchObject({ state: 'submitted' });
  client.dispose();
  const next = createNativeAssistantV2(access()); const tasks = await next.restore();
  expect(tasks).toHaveLength(1); expect(tasks[0].state).toBe('unknown');
  expect(await next.perform('confirm', tasks[0].card)).toMatchObject({ state: 'submitted' });
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
  expect(request.mock.calls.at(-1)?.[0]).toBe('assistant-native/reconcile');
});

test('cancellation retires an unconfirmed proposal without invoking the writer', async () => {
  const client = setup(); const [card] = (await ask(client)).cards;
  request.mockResolvedValueOnce({ version: 1, operation: 'calendar.create', schoolId: 'pu', mutationId: nativeMutation,
    storage: 'synced', status: 'revoked', checkedAt: '2027-02-01T01:02:04.000Z', revision: 0,
    authorizationValid: false, retryable: false, alreadyRevoked: false });
  expect(await client.perform('cancel', card)).toMatchObject({ state: 'revoked' });
  expect(await client.restore()).toEqual([]);
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(0);
  expect((await loadPersonalImports({ owner: `nuni:${nativeAccount}`, schoolId: 'pu' })).records).toHaveLength(0);
});

test('unresolved assignment blocks another preview of that target while unrelated read questions still work', async () => {
  const client = setup(assignmentCard as typeof nativeCard);
  const task = { workspaceId: assignmentArgs.workspaceId, assignmentId: assignmentArgs.assignmentId, body: assignmentArgs.body };
  const [card] = (await client.previewAssignment(task)).cards;
  request.mockRejectedValueOnce(new Error('response lost'));
  expect(await client.perform('confirm', card)).toMatchObject({ state: 'unknown' });
  await expect(client.previewAssignment(task)).rejects.toThrow('先前操作');
  request.mockResolvedValueOnce({ answer: '今天沒有其他作業', cards: [], dataRead: true });
  expect(await ask(client)).toMatchObject({ answer: '今天沒有其他作業', cards: [] });
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
});

test('concurrent previews cannot replace a bootstrap binding while its response is in flight', async () => {
  const client = setup(); let finish!: (raw: unknown) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = ask(client);
  for (let i = 0; i < 20 && !finish; i++) await new Promise(resolve => setTimeout(resolve, 0));
  await expect(ask(client)).rejects.toThrow('目前的查詢');
  finish({ answer: '唯讀回答', cards: [] });
  expect(await pending).toMatchObject({ answer: '唯讀回答' });
  expect(request).toHaveBeenCalledTimes(1);
});

test.each(['"', '\\'])('accepts the full 8,000-character literal body when JSON escapes %s', async character => {
  const args = { ...assignmentArgs, body: character.repeat(8000) };
  const client = setup({ ...assignmentCard, args } as typeof nativeCard);
  const reply = await client.previewAssignment({ workspaceId: args.workspaceId, assignmentId: args.assignmentId, body: args.body });
  expect(reply.cards[0].args.body).toBe(args.body);
  expect(request.mock.calls.at(-1)?.[2].task.body).toHaveLength(8000);
});

test.each(['body', 'target', 'tool', 'missing', 'multiple'])('assignment preview rejects a %s mismatch before issuing a confirmable card', async changed => {
  const client = setup(assignmentCard as typeof nativeCard);
  const altered = { ...assignmentCard, args: { ...assignmentArgs } };
  if (changed === 'body') altered.args.body = '原文遭改寫';
  if (changed === 'target') altered.args.assignmentId = assignmentArgs.assignmentId.replace('11111111', '22222222');
  const cards = changed === 'tool' ? [nativeCard] : changed === 'missing' ? []
    : changed === 'multiple' ? [altered, { ...altered, mutationId: 'av2_' + 'f'.repeat(32) }] : [altered];
  request.mockResolvedValueOnce({ answer: '核對', cards });
  await expect(client.previewAssignment({ workspaceId: assignmentArgs.workspaceId,
    assignmentId: assignmentArgs.assignmentId, body: assignmentArgs.body })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  expect(request.mock.calls.some(call => call[0] === 'assistant-native/confirm')).toBe(false);
});

test.each(['absent', 'conflict'])('a %s write result cannot be cancelled or resubmitted through a captured handler', async status => {
  const client = setup(assignmentCard as typeof nativeCard);
  const [card] = (await client.previewAssignment({ workspaceId: assignmentArgs.workspaceId,
    assignmentId: assignmentArgs.assignmentId, body: assignmentArgs.body })).cards;
  const result = { version: 1, operation: 'assignment.submit', schoolId: 'pu', mutationId: nativeMutation,
    workspaceId: assignmentArgs.workspaceId, assignmentId: assignmentArgs.assignmentId,
    status, checkedAt: '2027-02-01T01:02:04.000Z', authorizationValid: true, retryable: false };
  request.mockResolvedValueOnce(result);
  expect(await client.perform('confirm', card)).toMatchObject({ state: status });
  request.mockResolvedValueOnce(result);
  await client.perform('cancel', card);
  expect(request.mock.calls.at(-1)?.[0]).toBe('assistant-native/reconcile');
  expect(request.mock.calls.some(call => call[0] === 'assistant-native/cancel')).toBe(false);
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
});

test('an unrelated read preserves the earlier unconfirmed card and duplicate target previews cannot replace it', async () => {
  const client = setup(assignmentCard as typeof nativeCard);
  const task = { workspaceId: assignmentArgs.workspaceId, assignmentId: assignmentArgs.assignmentId, body: assignmentArgs.body };
  const [card] = (await client.previewAssignment(task)).cards;
  request.mockResolvedValueOnce({ answer: '另一個唯讀回答', cards: [] });
  await ask(client);
  expect(client.isIssued(card)).toBe(true);
  await expect(client.previewAssignment(task)).rejects.toThrow('先前操作');
  expect(client.isIssued(card)).toBe(true);
  expect(await client.perform('confirm', card)).toMatchObject({ state: 'submitted' });
});

test('an old session operation never lends its in-flight promise to the new session reconciliation', async () => {
  const previous = setup();
  const [card] = (await ask(previous)).cards;
  let finish!: (raw: unknown) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = previous.perform('confirm', card);
  for (let i = 0; i < 20 && !finish; i++) await new Promise(resolve => setTimeout(resolve, 0));
  previous.dispose();
  const next = createNativeAssistantV2({ ...access(), context: 'different-session' });
  const [restored] = await next.restore();
  expect(await next.perform('reconcile', restored.card)).toMatchObject({ state: 'verified' });
  finish(calendarReceipt());
  await expect(pending).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/reconcile')).toHaveLength(1);
});
