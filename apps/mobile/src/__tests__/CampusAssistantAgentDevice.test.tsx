import React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render } from '@testing-library/react-native';
import { createAgentMind } from '@campus/shared/src/agentMind';
import type { AgentMindMemory } from '@campus/shared/src/agentLearning';
import { CampusAssistantScreen } from '../screens/CampusAssistantScreen';
import { askCampusAssistant } from '../features/campusAssistant';
import { AgentPerceptionContext, type AgentPerceptionValue } from '../state/agentPerceptionContext';

jest.mock('expo-crypto', () => ({ randomUUID: () => require('crypto').randomUUID() }));
jest.mock('../firebase', () => ({
  getAuthInstance: () => ({ currentUser: null }),
  getFunctionsInstance: () => ({}),
  isFirebaseMockMode: () => false,
}));
let mockUid: string | null = 'A';
jest.mock('../state/nuniSession', () => ({
  ...jest.requireActual('../state/nuniSession'), useOptionalNuniSession: () => null,
}));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: mockUid ? { uid: mockUid } : null }) }));
jest.mock('../state/school', () => ({
  useSchool: () => ({ selectionReady: true, selection: { schoolId: 'pu' }, school: { id: 'pu', name: '靜宜大學' } }),
}));
jest.mock('../features/campusAssistant', () => ({
  ...jest.requireActual('../features/campusAssistant'),
  askCampusAssistant: jest.fn(),
  getOnDeviceAssistantReadiness: jest.fn(async () => ({
    available: true, ready: true, modelId: 'qwen2.5-0.5b', reason: null,
  })),
}));
jest.mock('../screens/AssistantClassNowHint', () => ({
  AssistantClassNowHint: ({ children }: { children: (upcoming: boolean) => React.ReactNode }) => children(false),
}));
jest.mock('../screens/LegacyAssignmentReminders', () => ({ LegacyAssignmentReminders: () => null }));
jest.mock('../services/campusAssignmentReminders', () => ({
  scheduleCampusAssignmentReminder: jest.fn(),
  cancelCampusAssignmentReminder: jest.fn(),
  getCampusAssignmentReminderStatus: jest.fn(async () => []),
}));
jest.mock('../components/agentPerception/AgentNoticedCard', () => {
  const { Text } = require('react-native');
  return { AgentNoticedCard: ({ placement }: { placement: string }) => <Text>{`card:${placement}`}</Text> };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const request = askCampusAssistant as jest.Mock;
const NOW = Date.parse('2026-12-07T09:00:00+08:00');

function perceptionFor(owner: string, over: { learn?: boolean; enabled?: boolean } = {}) {
  const base = createAgentMind('pu', NOW);
  const state = { ...base, settings: { ...base.settings, learn: over.learn ?? true } };
  const saved = [{ id: 'm1', text: '住在宿舍' }] as AgentMindMemory[];
  const value = {
    ready: true,
    identity: { owner, schoolId: 'pu', kind: 'firebase', firebaseUid: owner.slice('firebase:'.length), platformAccountId: null },
    state,
    now: NOW,
    enabled: over.enabled ?? true,
    brief: null,
    active: [],
    newCount: 0,
    badgeCount: 0,
    nudge: null,
    coverage: [],
    canAnswer: jest.fn(() => true),
    grounded: jest.fn(() => true),
    ask: jest.fn(async () => null),
    heard: jest.fn(),
    learn: jest.fn(() => saved),
    act: jest.fn(),
    open: jest.fn(),
    markSeen: jest.fn(),
    forget: jest.fn(),
    unwatch: jest.fn(),
    cancelReminders: jest.fn(),
    updateSettings: jest.fn(),
    pause: jest.fn(),
    situation: jest.fn(() => ''),
    refresh: jest.fn(async () => undefined),
    erase: jest.fn(async () => undefined),
    dismissNudge: jest.fn(),
    notificationPermission: 'undetermined',
    requestSystemNotifications: jest.fn(async () => 'undetermined'),
  };
  return value as typeof value & AgentPerceptionValue;
}

function screenWith(perception: AgentPerceptionValue | null) {
  return <AgentPerceptionContext.Provider value={perception}><CampusAssistantScreen /></AgentPerceptionContext.Provider>;
}

async function sendQuestion(view: ReturnType<typeof render>, text: string) {
  fireEvent.changeText(view.getByLabelText('詢問校園助理'), text);
  await act(async () => fireEvent.press(view.getByRole('button', { name: '送出問題' })));
}

beforeEach(async () => {
  jest.clearAllMocks();
  request.mockReset();
  mockUid = 'A';
  await AsyncStorage.clear();
});

test('the card sits in the empty state only for this person’s mind, and the port goes to the chat', async () => {
  const mine = perceptionFor('firebase:A');
  const view = render(screenWith(mine));
  expect(view.getByText('card:assistant')).toBeTruthy();
  request.mockResolvedValue({ content: '本機模型的回答', hasActions: false, source: 'device' });
  await sendQuestion(view, '幫我想一下讀書計畫');
  expect(request.mock.calls[0][0].perception).toMatchObject({ ready: true, enabled: true, learn: true });
  expect(view.queryByText('card:assistant')).toBeNull();
});

test('another person’s mind never reaches this conversation', async () => {
  const theirs = perceptionFor('firebase:B');
  const view = render(screenWith(theirs));
  expect(view.queryByText('card:assistant')).toBeNull();
  request.mockResolvedValue({ content: '本機模型的回答', hasActions: false, source: 'device' });
  await sendQuestion(view, '我住在宿舍，幫我想一下讀書計畫');
  expect(request.mock.calls[0][0].perception).toBeUndefined();
  expect(theirs.learn).not.toHaveBeenCalled();
});

test('after a model answered, what the person said is noted with a receipt that can be undone', async () => {
  const mine = perceptionFor('firebase:A');
  const view = render(screenWith(mine));
  request.mockResolvedValue({ content: '本機模型的回答', hasActions: false, source: 'device' });
  await sendQuestion(view, '我住在宿舍，幫我想一下讀書計畫');
  expect(mine.learn).toHaveBeenCalledWith('我住在宿舍，幫我想一下讀書計畫');
  expect(view.getByText('已記在這支手機：住在宿舍')).toBeTruthy();
  await act(async () => fireEvent.press(view.getByText('不要記這個')));
  expect(mine.forget).toHaveBeenCalledWith(['m1']);
  expect(view.queryByText('已記在這支手機：住在宿舍')).toBeNull();
  expect(view.getByText('已取消，這件事不會被記住。')).toBeTruthy();
});

test('nothing is learned when the message did not go through', async () => {
  const mine = perceptionFor('firebase:A');
  const view = render(screenWith(mine));
  request.mockRejectedValue(new Error('offline'));
  await sendQuestion(view, '我住在宿舍，幫我想一下讀書計畫');
  expect(mine.learn).not.toHaveBeenCalled();
});

test('nothing is learned without consent, or from an answer a tool gave', async () => {
  const off = perceptionFor('firebase:A', { learn: false });
  const view = render(screenWith(off));
  request.mockResolvedValue({ content: '本機模型的回答', hasActions: false, source: 'device' });
  await sendQuestion(view, '我住在宿舍，幫我想一下讀書計畫');
  expect(off.learn).not.toHaveBeenCalled();
  view.unmount();
  const on = perceptionFor('firebase:A');
  const next = render(screenWith(on));
  request.mockResolvedValue({ content: '今天沒有空堂', hasActions: false, source: 'device', tool: 'saved-timetable' });
  await sendQuestion(next, '我住在宿舍，今天有哪些空堂？');
  expect(on.learn).not.toHaveBeenCalled();
});

test('a phone answer is shown as 「nuni 注意到」 with its provenance and links', async () => {
  const mine = perceptionFor('firebase:A');
  const view = render(screenWith(mine));
  request.mockResolvedValue({ content: '好，明天 08:00 提醒你交報告。', hasActions: false, source: 'device', tool: 'agent-device',
    agentReply: { links: [{ label: '查看課表', href: '/timetable' }, { label: '回今日頁面', href: '/' }],
      suggestions: [], basis: '只記在這支手機', saved: [] } });
  await sendQuestion(view, '提醒我明天早上八點交報告');
  expect(view.getByText('nuni 注意到')).toBeTruthy();
  // No standing provenance caption under the reply (DEVELOPMENT.md).
  expect(view.queryByText(/只用這支手機上的資料/)).toBeNull();
  expect(view.getByText('查看課表')).toBeTruthy();
  // This navigation (not signed in to a school) has no Today page: no button that would lead elsewhere.
  expect(view.queryByText('回今日頁面')).toBeNull();
  expect(mine.learn).not.toHaveBeenCalled();
});

test('a phone answer that arrives after the mind changed hands is dropped', async () => {
  let resolve!: (value: unknown) => void;
  request.mockReturnValue(new Promise((done) => { resolve = done; }));
  const view = render(screenWith(perceptionFor('firebase:A')));
  fireEvent.changeText(view.getByLabelText('詢問校園助理'), '提醒我明天早上八點交報告');
  fireEvent.press(view.getByRole('button', { name: '送出問題' }));
  view.rerender(screenWith(perceptionFor('firebase:B')));
  await act(async () => resolve({ content: 'A 的提醒內容', hasActions: false, source: 'device', tool: 'agent-device',
    agentReply: { links: [], suggestions: [], basis: '', saved: [] } }));
  expect(view.queryByText('A 的提醒內容')).toBeNull();
  expect(view.getByText('帳號或學校已變更，這次回覆已捨棄。')).toBeTruthy();
});
