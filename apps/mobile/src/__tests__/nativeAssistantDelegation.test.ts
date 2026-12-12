import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import React from 'react';
import { act, render } from '@testing-library/react-native';
import { PersonalEventReminderBridge } from '../components/PersonalEventReminderBridge';
import { createNativeAssistantV2, type NativeAssistantV2Client } from '../services/nativeAssistantV2';
import * as Reminder from '../services/nativeAssistantReminder';
import { __resetPersonalEventReminderWorkerForTests, disablePersonalEventReminder, enableTimedPersonalEventReminder, reconcilePersonalEventReminders } from '../services/personalEventReminders';
import { mutatePersonalEventReminderJournal } from '../services/personalEventReminderJournal';
import { loadPersonalImports } from '../services/personalImports';
import { calendarReceipt, nativeAccount, nativeCard } from './helpers/nativeAssistantFixtures';

jest.mock('expo-device', () => ({ isDevice: true }));
jest.mock('expo-notifications', () => ({
  requestPermissionsAsync: jest.fn(), setNotificationChannelAsync: jest.fn(async () => undefined),
  scheduleNotificationAsync: jest.fn(), cancelScheduledNotificationAsync: jest.fn(), dismissNotificationAsync: jest.fn(),
  getAllScheduledNotificationsAsync: jest.fn(), SchedulableTriggerInputTypes: { DATE: 'date' }, AndroidImportance: { HIGH: 4 },
}));
let mockPermission = { granted: true, canAskAgain: true, status: 'granted' };
jest.mock('../services/notifications', () => ({ checkPushPermission: jest.fn(async () => mockPermission), openNotificationSettings: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn(async () => null), clearLastNotificationResponseAsync: jest.fn(),
}));
jest.mock('../state/personalImportScope', () => ({ usePersonalImportScope: () => mockScope }));
jest.mock('../state/nuniSession', () => ({ useOptionalNuniSession: () => null }));
jest.mock('../services/personalEventReminderNavigation', () => ({
  setPersonalEventReminderScopeProvider: jest.fn(), notifyPersonalEventReminderScopeResolved: jest.fn(),
  subscribePersonalEventReminderNavigationReady: jest.fn(() => jest.fn()),
  flushPendingPersonalEventReminderTap: jest.fn(), handlePersonalEventReminderResponse: jest.fn(),
  discardPendingPersonalEventReminderTap: jest.fn(),
}));
const os = new Map<string, Notifications.NotificationRequest>();
const request = jest.fn();
let active = true;
const journalKey = `campus.native-assistant.v2:${encodeURIComponent(nativeAccount)}:pu`;
const scope = { owner: `nuni:${nativeAccount}`, schoolId: 'pu' };
const mockScope = scope;
const question = '幫我 2027-02-02 19:00 到 20:00 安排英文讀書';
const client = () => createNativeAssistantV2({ accountId: nativeAccount, schoolId: 'pu', context: 'context-a',
  isCurrent: () => active, bffRequest: request });
const ask = (target: NativeAssistantV2Client) => target.ask(question, {
  consent: true, taskProfile: 'student', history: [], reminderLeadMinutes: 30,
});
const savedGet = jest.mocked(AsyncStorage.getItem).getMockImplementation()!;
const savedSet = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
beforeEach(async () => {
  jest.useFakeTimers({ now: new Date('2027-02-01T01:00:00Z'),
    doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask', 'nextTick'] });
  jest.mocked(AsyncStorage.getItem).mockReset().mockImplementation(savedGet);
  jest.mocked(AsyncStorage.setItem).mockReset().mockImplementation(savedSet);
  await AsyncStorage.clear(); jest.clearAllMocks(); os.clear(); active = true;
  __resetPersonalEventReminderWorkerForTests();
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
  mockPermission = { granted: true, canAskAgain: true, status: 'granted' };
  request.mockReset().mockImplementation(async (path, _context, input) => {
    if (path === 'assistant-native/ask') return input.routeToken
      ? { answer: '請確認行程', cards: [nativeCard] }
      : { bootstrap: true, conversationId: 'conv', routeToken: 'route' };
    return calendarReceipt();
  });
  jest.mocked(Notifications.getAllScheduledNotificationsAsync).mockReset().mockImplementation(async () => [...os.values()]);
  jest.mocked(Notifications.scheduleNotificationAsync).mockReset().mockImplementation(async input => {
    os.set(input.identifier!, input as Notifications.NotificationRequest); return input.identifier!;
  });
  jest.mocked(Notifications.cancelScheduledNotificationAsync).mockImplementation(async id => { os.delete(id); });
  jest.mocked(Notifications.setNotificationChannelAsync).mockReset().mockResolvedValue(null);
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

test('the exact reviewed reminder is durable before cloud dispatch and never enters signed args or the model request', async () => {
  const target = client(), [card] = (await ask(target)).cards;
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  request.mockImplementationOnce(async (_path, _context, input) => {
    const journal = JSON.parse((await AsyncStorage.getItem(journalKey))!);
    expect(journal.entries[0]).toMatchObject({ card, reminder: { leadMinutes: 30, authorized: true }, terminal: false });
    expect(input.args).toEqual(nativeCard.args); expect(input).not.toHaveProperty('reminder');
    return calendarReceipt();
  });
  expect(await target.perform('confirm', card)).toMatchObject({ state: 'verified', reminder: { status: 'scheduled', leadMinutes: 30 } });
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  const journal = JSON.parse((await AsyncStorage.getItem(journalKey))!);
  expect(journal.entries[0].reminder).toEqual({ leadMinutes: 30, authorized: true, completed: true });
  expect(request.mock.calls[1][2]).not.toHaveProperty('reminderLeadMinutes');
});

test.each(['multiple', 'title', 'time', 'school', 'tool'])('a %s mismatch cannot acquire the reminder delegation', async mismatch => {
  const changed = { ...nativeCard, args: { ...nativeCard.args } };
  if (mismatch === 'title') changed.args.title = '另一個行程';
  if (mismatch === 'time') changed.args.startTime = '19:30';
  if (mismatch === 'school') changed.schoolId = 'nthu';
  if (mismatch === 'tool') Object.assign(changed, { tool: 'propose_open_page', args: { page: 'calendar' } });
  request.mockResolvedValueOnce({ answer: '請確認', cards: mismatch === 'multiple'
    ? [changed, { ...nativeCard, mutationId: 'av2_' + 'b'.repeat(32) }] : [changed] });
  await expect(ask(client())).rejects.toThrow();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled(); expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
});

test('unknown cloud results never schedule and only an explicit continuation after readback can finish the reminder', async () => {
  const target = client(), [card] = (await ask(target)).cards;
  request.mockRejectedValueOnce(new Error('lost reply'));
  expect(await target.perform('confirm', card)).toMatchObject({ state: 'unknown', reminder: { status: 'blocked' } });
  request.mockRejectedValueOnce(new Error('still unreadable'));
  expect(await target.perform('continue', card)).toMatchObject({ state: 'unknown' });
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  expect(await target.perform('reconcile', card)).toMatchObject({ state: 'verified', local: 'unavailable' });
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  expect(await target.perform('continue', card)).toMatchObject({ state: 'verified', reminder: { status: 'scheduled' } });
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
});

test('an unexpected reminder helper failure retains the verified cloud receipt and unfinished authorization', async () => {
  const target = client(), [card] = (await ask(target)).cards;
  jest.spyOn(Reminder, 'nativeAssistantReminderOutcome').mockRejectedValueOnce(new Error('OS failure'));
  expect(await target.perform('confirm', card)).toMatchObject({ state: 'verified', receipt: calendarReceipt(), reminder: { status: 'unknown' } });
  const journal = JSON.parse((await AsyncStorage.getItem(journalKey))!);
  expect(journal.entries[0]).toMatchObject({ terminal: true, verified: true, reminder: { authorized: true } });
  expect(journal.entries[0].reminder.completed).not.toBe(true);
  expect(await target.perform('continue', card)).toMatchObject({ state: 'verified', reminder: { status: 'scheduled' } });
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
});

test('restart restores the original reminder delegation but status does not prompt or schedule', async () => {
  const target = client(), [card] = (await ask(target)).cards;
  mockPermission = { granted: false, canAskAgain: false, status: 'denied' };
  expect(await target.perform('confirm', card)).toMatchObject({ state: 'verified', reminder: { status: 'permission_needed' } });
  target.dispose(); const restored = client(), [task] = await restored.restore();
  expect(task).toMatchObject({ state: 'unknown', reminder: { leadMinutes: 30, status: 'unknown' } });
  expect(await restored.perform('reconcile', task.card)).toMatchObject({ state: 'verified', reminder: { status: 'permission_needed' } });
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled(); expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  mockPermission = { granted: true, canAskAgain: true, status: 'granted' };
  await restored.perform('continue', task.card);
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
});

test('read-only status does not wake a mounted reminder bridge through an updated cloud ledger revision', async () => {
  jest.useRealTimers();
  const target = client(), [card] = (await ask(target)).cards;
  mockPermission = { granted: false, canAskAgain: false, status: 'denied' };
  await target.perform('confirm', card);
  const view = render(React.createElement(PersonalEventReminderBridge));
  await act(async () => { await reconcilePersonalEventReminders(scope); });
  mockPermission = { granted: true, canAskAgain: true, status: 'granted' };
  request.mockResolvedValueOnce({ ...calendarReceipt(), revision: 2 });
  await act(async () => {
    expect(await target.perform('reconcile', card)).toMatchObject({ state: 'verified', reminder: { status: 'pending' } });
    // A no-op behind the bridge worker drains any event triggered by this read.
    await reconcilePersonalEventReminders(scope, { active: () => false });
  });
  expect((await loadPersonalImports(scope)).sync?.acknowledged?.[0].revision).toBe(1);
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  view.unmount();
});

test('a later manual reminder cancellation is not overwritten by an old continuation', async () => {
  const target = client(), [card] = (await ask(target)).cards;
  await target.perform('confirm', card);
  await disablePersonalEventReminder(scope, calendarReceipt().record, () => active);
  expect(await target.perform('continue', card)).toMatchObject({ state: 'verified', reminder: { status: 'changed' } });
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1); expect(os.size).toBe(0);
});

test('elapsed reminders keep the cloud receipt without prompting or scheduling', async () => {
  const target = client(), [card] = (await ask(target)).cards;
  jest.setSystemTime(new Date('2027-02-02T18:31:00+08:00'));
  expect(await target.perform('confirm', card)).toMatchObject({ state: 'verified', reminder: { status: 'elapsed' } });
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
});

test('journal capacity never evicts cloud-complete operations whose authorized reminders remain unfinished', async () => {
  const entries = Array.from({ length: 64 }, (_, index) => ({
    card: { ...nativeCard, mutationId: 'av2_' + index.toString(16).padStart(32, '0'), conversationId: 'conv' },
    terminal: true, verified: true, reminder: { authorized: true, leadMinutes: 30, completed: false },
  }));
  await AsyncStorage.setItem(journalKey, JSON.stringify({ version: 1, accountId: nativeAccount, schoolId: 'pu', entries }));
  const target = client(), [card] = (await ask(target)).cards;
  await expect(target.perform('confirm', card)).rejects.toThrow('尚未核對');
  expect((await target.restore()).map(task => task.card.mutationId)).toEqual(entries.map(entry => entry.card.mutationId));
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(0);
});

test.each(['elapsed', 'changed'] as const)('a verified %s reminder does not permanently block the next task at journal capacity', async status => {
  const target = client(), [card] = (await ask(target)).cards;
  if (status === 'elapsed') jest.setSystemTime(new Date('2027-02-02T18:31:00+08:00'));
  await target.perform('confirm', card);
  if (status === 'changed') {
    await disablePersonalEventReminder(scope, calendarReceipt().record, () => active);
    expect(await target.perform('continue', card)).toMatchObject({ state: 'verified', reminder: { status } });
  }
  const journal = JSON.parse((await AsyncStorage.getItem(journalKey))!);
  expect(journal.entries[0]).toMatchObject({ terminal: true, verified: true,
    reminder: { authorized: true, completed: false, settled: status } });
  const pending = Array.from({ length: 63 }, (_, index) => ({
    card: { ...nativeCard, mutationId: 'av2_' + index.toString(16).padStart(32, '0'), conversationId: 'conv' },
    terminal: index % 2 === 0, verified: index % 2 === 0,
    reminder: { authorized: true, leadMinutes: 30, completed: false },
  }));
  journal.entries.push(...pending);
  await AsyncStorage.setItem(journalKey, JSON.stringify(journal));
  target.dispose();
  const restored = client();
  expect(await restored.restore()).toHaveLength(64);

  const nextCard = { ...nativeCard, mutationId: 'av2_' + 'b'.repeat(32), args: { ...nativeCard.args, date: '2027-02-03' } };
  const nextReceipt = { ...calendarReceipt(), mutationId: nextCard.mutationId, revision: 2,
    record: { ...calendarReceipt().record, ...nextCard.args, id: nextCard.mutationId, batchId: nextCard.mutationId } };
  request.mockImplementation(async (path, _context, input) => path === 'assistant-native/ask'
    ? input.routeToken ? { answer: '請確認行程', cards: [nextCard] }
      : { bootstrap: true, conversationId: 'conv-next', routeToken: 'route-next' }
    : nextReceipt);
  const [next] = (await restored.ask('幫我 2027-02-03 19:00 到 20:00 安排英文讀書', {
    consent: true, taskProfile: 'student', history: [],
  })).cards;
  expect(await restored.perform('confirm', next)).toMatchObject({ state: 'verified', local: 'ready' });
  const saved = JSON.parse((await AsyncStorage.getItem(journalKey))!);
  expect(saved.entries).toHaveLength(64);
  expect(saved.entries.map((entry: { card: { mutationId: string } }) => entry.card.mutationId))
    .toEqual([...pending.map(entry => entry.card.mutationId), nextCard.mutationId]);
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(2);
});

test('a concurrent journal update with the same reminder preference stays unresolved', async () => {
  const target = client(), [card] = (await ask(target)).cards;
  await target.perform('confirm', card);
  jest.mocked(Notifications.getAllScheduledNotificationsAsync).mockImplementationOnce(async () => {
    await mutatePersonalEventReminderJournal(scope, () => active, journal => ({
      journal: { ...journal, entries: { ...journal.entries, [card.mutationId]: {
        ...journal.entries[card.mutationId], updatedAt: '2027-02-01T01:03:00.000Z',
      } } }, result: undefined,
    }));
    return [...os.values()];
  });
  expect(await target.perform('reconcile', card)).toMatchObject({ state: 'verified', reminder: { status: 'changed' } });
  const saved = JSON.parse((await AsyncStorage.getItem(journalKey))!);
  expect(saved.entries[0].reminder.completed).toBe(false);
  expect(saved.entries[0].reminder).not.toHaveProperty('settled');
});

test('a manually re-enabled reminder loses its old settlement while notification permission remains missing', async () => {
  const target = client(), [card] = (await ask(target)).cards;
  await target.perform('confirm', card);
  await disablePersonalEventReminder(scope, calendarReceipt().record, () => active);
  await target.perform('continue', card);
  mockPermission = { granted: false, canAskAgain: false, status: 'denied' };
  await enableTimedPersonalEventReminder(scope, calendarReceipt().record, 30, () => active);
  expect(await target.perform('reconcile', card)).toMatchObject({ state: 'verified', reminder: { status: 'permission_needed' } });
  const saved = JSON.parse((await AsyncStorage.getItem(journalKey))!);
  expect(saved.entries[0].reminder.completed).toBe(false);
  expect(saved.entries[0].reminder).not.toHaveProperty('settled');
});

test.each(['cloud', 'reminder'] as const)('a failed %s recheck cannot keep an older reminder settlement', async failure => {
  const target = client(), [card] = (await ask(target)).cards;
  await target.perform('confirm', card);
  await disablePersonalEventReminder(scope, calendarReceipt().record, () => active);
  await target.perform('continue', card);
  if (failure === 'cloud') request.mockRejectedValueOnce(new Error('cloud unavailable'));
  else jest.spyOn(Reminder, 'nativeAssistantReminderOutcome').mockRejectedValueOnce(new Error('OS unavailable'));
  await target.perform('reconcile', card);
  const saved = JSON.parse((await AsyncStorage.getItem(journalKey))!);
  expect(saved.entries[0].reminder.completed).toBe(false);
  expect(saved.entries[0].reminder).not.toHaveProperty('settled');
  expect(request.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
});

test('scope changes while Android channel creation is pending never reach the OS scheduler', async () => {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
  const target = client(), [card] = (await ask(target)).cards;
  let release: ((value: null) => void) | undefined;
  jest.mocked(Notifications.setNotificationChannelAsync).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const pending = target.perform('confirm', card);
  for (let turn = 0; turn < 1000 && !release; turn++) await Promise.resolve();
  expect(release).toBeDefined(); active = false; release!(null);
  await expect(pending).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
});
