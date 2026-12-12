import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AIButton } from '../../ui/aiFirst';
import { CampusAssistantScreen } from '../../screens/CampusAssistantScreen';
import { askCampusAssistant } from '../../features/campusAssistant';
import { createNativeAssistantV2 } from '../../services/nativeAssistantV2';
import { loadPersonalImports } from '../../services/personalImports';
import { assignmentArgs, assignmentCard, assignmentReceipt, assignmentTargets, calendarReceipt, nativeAccount, nativeCard } from '../helpers/nativeAssistantFixtures';

let mockSchool = 'pu';
let mockAccount = nativeAccount;
let mockContext = 'ctx-a';
const mockRequest = jest.fn(), mockBff = jest.fn(), mockCallable = jest.fn();
jest.mock('firebase/functions', () => ({ httpsCallable: jest.fn(() => mockCallable) }));
jest.mock('../../firebase', () => ({
  getAuthInstance: () => ({ currentUser: { uid: 'stale-firebase' } }),
  getFunctionsInstance: () => ({}), isFirebaseMockMode: () => false,
}));
jest.mock('../../state/auth', () => ({ useAuth: () => ({ user: { uid: 'stale-firebase' } }) }));
jest.mock('../../state/school', () => ({ useSchool: () => ({ selection: { schoolId: mockSchool },
  school: { id: mockSchool, name: '靜宜大學' }, selectionReady: true }) }));
jest.mock('../../state/nuniSession', () => ({ useOptionalNuniSession: () => ({
  session: { platformAccountId: mockAccount, context: mockContext },
  isSessionCurrent: (id: string, context: string) => id === mockAccount && context === mockContext,
  request: mockRequest, bffRequest: mockBff,
}) }));
jest.mock('../../screens/AssistantClassNowHint', () => ({
  AssistantClassNowHint: ({ children }: { children: (upcoming: boolean) => React.ReactNode }) => children(false),
}));
jest.mock('../../screens/LegacyAssignmentReminders', () => ({ LegacyAssignmentReminders: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../../services/localLLMInference', () => ({ localLLM: {
  getRuntimeAvailability: jest.fn(() => ({ available: false })), getSavedModelId: jest.fn(async () => null),
  getDownloadedModels: jest.fn(async () => []), isModelDownloaded: jest.fn(async () => false),
  getState: jest.fn(() => ({ status: 'idle' })), loadModel: jest.fn(), generate: jest.fn(),
}, getDefaultLocalLlmModelId: () => 'unused' }));
const originalGet = jest.mocked(AsyncStorage.getItem).getMockImplementation()!;
const originalSet = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
const nav = () => ({ navigate: jest.fn(), getState: () => ({ routeNames: ['PersonalCalendar', 'NuniWorkspace'] }) });
function backend(card: typeof nativeCard | typeof assignmentCard = nativeCard) {
  mockBff.mockImplementation(async (path, _context, input) => {
    if (path === 'assistant-native/capability') return { enabled: true, version: 2, ready: true, writesEnabled: true };
    if (path === 'assistant-native/assignment-targets') return assignmentTargets;
    if (path === 'assistant-native/ask' || path === 'assistant-native/assignment-preview') return input.routeToken
      ? { answer: '請核對這筆要求。', cards: [card], dataRead: card.tool === 'propose_assignment_submission' }
      : { bootstrap: true, conversationId: 'conv-native-ui', routeToken: 'ui-route-token' };
    return card.tool === 'propose_assignment_submission' ? assignmentReceipt() : calendarReceipt();
  });
}
async function enableCloud(view: ReturnType<typeof render>) {
  await waitFor(() => expect(view.getByRole('button', { name: '使用雲端助理' }).props.accessibilityState.disabled).toBe(false));
  fireEvent.press(view.getByRole('button', { name: '使用雲端助理' }));
  expect(view.getByText(/會將這段對話的問題/)).toBeTruthy();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '同意並使用雲端助理' })));
  await waitFor(() => expect(view.getByRole('button', { name: '改用手機功能' })).toBeTruthy());
}
async function send(view: ReturnType<typeof render>, text: string) {
  await waitFor(() => expect(view.getByLabelText('詢問校園助理').props.editable).not.toBe(false));
  fireEvent.changeText(view.getByLabelText('詢問校園助理'), text);
  await act(async () => fireEvent.press(view.getByRole('button', { name: '送出問題' })));
}
beforeEach(async () => {
  jest.mocked(AsyncStorage.getItem).mockReset().mockImplementation(originalGet);
  jest.mocked(AsyncStorage.setItem).mockReset().mockImplementation(originalSet);
  await AsyncStorage.clear(); jest.clearAllMocks(); mockBff.mockReset(); mockRequest.mockReset();
  mockSchool = 'pu'; mockAccount = nativeAccount; mockContext = 'ctx-a'; backend();
});

test('global AIChat completes explicit consent → native bootstrap/ask → confirm → verified cloud row → exact native calendar', async () => {
  const navigation = nav(); const view = render(<CampusAssistantScreen route={{ name: 'AIChat' }} navigation={navigation} />);
  await waitFor(() => expect(view.getByRole('button', { name: '使用雲端助理' })).toBeTruthy());
  expect(mockBff).not.toHaveBeenCalled();
  await enableCloud(view);
  await send(view, '幫我 2027-02-02 19:00 到 20:00 安排英文讀書');
  expect(view.getByRole('button', { name: '確認加入雲端行事曆' })).toBeTruthy();
  expect(view.queryByRole('button', { name: '確認加入個人行事曆' })).toBeNull();
  expect(mockBff.mock.calls.map(call => call[0])).toEqual(['assistant-native/capability', 'assistant-native/ask', 'assistant-native/ask']);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '確認加入雲端行事曆' })));
  expect(view.getByText('已在雲端保存並核對行程。')).toBeTruthy();
  expect(mockBff.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
  expect((await loadPersonalImports({ owner: `nuni:${nativeAccount}`, schoolId: 'pu' })).records).toEqual([calendarReceipt().record]);
  expect((await loadPersonalImports({ owner: 'firebase:stale-firebase', schoolId: 'pu' })).records).toHaveLength(0);
  fireEvent.press(view.getByRole('button', { name: '查看雲端已建立的行程' }));
  expect(navigation.navigate).toHaveBeenCalledWith('PersonalCalendar', { eventId: calendarReceipt().record.id });
  expect(mockCallable).not.toHaveBeenCalled();
  expect(jest.requireMock('../../services/localLLMInference').localLLM.generate).not.toHaveBeenCalled();
});

test('literal assignment goes through targets and preview without any model consent; only explicit confirmation produces a verified submission', async () => {
  backend(assignmentCard);
  const navigation = nav(); const view = render(<CampusAssistantScreen route={{ name: 'AIChat' }} navigation={navigation} />);
  await send(view, `幫我繳交作業「期末報告」，內容：${assignmentArgs.body}`);
  expect(view.getByRole('button', { name: '確認繳交這段原文' })).toBeTruthy();
  expect(view.getByText(assignmentArgs.body)).toBeTruthy();
  expect(mockBff.mock.calls.map(call => call[0])).toEqual(['assistant-native/assignment-targets', 'assistant-native/assignment-preview', 'assistant-native/assignment-preview']);
  expect(mockBff.mock.calls[2][2].task).toEqual({ workspaceId: assignmentArgs.workspaceId, assignmentId: assignmentArgs.assignmentId, body: assignmentArgs.body });
  await act(async () => fireEvent.press(view.getByRole('button', { name: '確認繳交這段原文' })));
  expect(view.getByText('已讀回相同原文的繳交紀錄。')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '查看已繳交的作業' }));
  expect(navigation.navigate).toHaveBeenCalledWith('NuniWorkspace', { tab: 'courses', workspaceId: assignmentArgs.workspaceId,
    assignmentId: assignmentArgs.assignmentId, assistantAccountId: nativeAccount });
  expect(mockCallable).not.toHaveBeenCalled();
});

test('an incomplete assignment request stays in the conversation for selection and literal text, without opening another page', async () => {
  backend(assignmentCard);
  const navigation = nav(); const view = render(<CampusAssistantScreen route={{ name: 'AIChat' }} navigation={navigation} />);
  await send(view, '幫我繳交這份作業');
  expect(view.getByLabelText('要繳交的作業原文')).toBeTruthy();
  expect(mockBff.mock.calls.map(call => call[0])).toEqual(['assistant-native/assignment-targets']);
  fireEvent.changeText(view.getByLabelText('要繳交的作業原文'), assignmentArgs.body);
  await act(async () => fireEvent.press(view.getByRole('button', { name: '核對作業與原文' })));
  expect(view.getByRole('button', { name: '確認繳交這段原文' })).toBeTruthy();
  expect(navigation.navigate).not.toHaveBeenCalled();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '確認繳交這段原文' })));
  expect(view.getByText('已核對繳交紀錄')).toBeTruthy();
});

test('a lost write response offers only original-operation reconciliation and never creates a second mutation', async () => {
  const view = render(<CampusAssistantScreen route={{ name: 'AIChat' }} />);
  await enableCloud(view); await send(view, '幫我 2027-02-02 19:00 到 20:00 安排英文讀書');
  mockBff.mockRejectedValueOnce(new Error('response lost'));
  await act(async () => fireEvent.press(view.getByRole('button', { name: '確認加入雲端行事曆' })));
  expect(view.getByText('需要核對')).toBeTruthy();
  expect(view.queryByRole('button', { name: '確認加入雲端行事曆' })).toBeNull();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重新核對原操作' })));
  expect(view.getByText('已核對雲端行程')).toBeTruthy();
  expect(mockBff.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
  expect(mockBff.mock.calls.at(-1)?.[0]).toBe('assistant-native/reconcile');
});

test.each(['account', 'school', 'session'] as const)('%s change invalidates the captured confirmation and removes the old review', async change => {
  const view = render(<CampusAssistantScreen route={{ name: 'AIChat' }} />);
  await enableCloud(view); await send(view, '幫我 2027-02-02 19:00 到 20:00 安排英文讀書');
  const confirm = view.UNSAFE_getAllByType(AIButton).find(button => button.props.label === '確認加入雲端行事曆')!.props.onPress;
  if (change === 'account') mockAccount = nativeAccount.replace('11111111', '22222222');
  if (change === 'school') mockSchool = 'nthu';
  if (change === 'session') mockContext = 'ctx-new';
  await act(async () => view.rerender(<CampusAssistantScreen route={{ name: 'AIChat' }} />));
  expect(view.queryByRole('button', { name: '確認加入雲端行事曆' })).toBeNull();
  await act(async () => confirm());
  expect(mockBff.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(0);
});

test('assignment source and literal text are excluded from a later cloud history', async () => {
  const client = createNativeAssistantV2({ accountId: nativeAccount, schoolId: 'pu', context: mockContext, bffRequest: mockBff, isCurrent: () => true });
  const common = { scope: { uid: '', schoolId: 'pu' }, isCurrent: () => true,
    platformTimetable: { accountId: nativeAccount, isCurrent: () => true }, nativeAssistant: client, cloudConsent: true };
  backend(assignmentCard);
  const original = `幫我繳交作業「期末報告」，內容：${assignmentArgs.body}`;
  const first = await askCampusAssistant({ ...common, messages: [{ role: 'user', content: original }] });
  backend();
  await askCampusAssistant({ ...common, messages: [{ role: 'user', content: original }, { role: 'assistant', ...first }, { role: 'user', content: '下週怎麼安排' }] });
  const call = mockBff.mock.calls.filter(row => row[0] === 'assistant-native/ask').at(-1);
  expect(call?.[2].history).toEqual([]);
  expect(JSON.stringify(call?.[2])).not.toContain(assignmentArgs.body);
});

test('StrictMode effect replay creates a fresh native client and keeps explicit confirmation usable', async () => {
  const view = render(<React.StrictMode><CampusAssistantScreen route={{ name: 'AIChat' }} /></React.StrictMode>);
  await enableCloud(view); await send(view, '幫我 2027-02-02 19:00 到 20:00 安排英文讀書');
  await act(async () => fireEvent.press(view.getByRole('button', { name: '確認加入雲端行事曆' })));
  expect(view.getByText('已核對雲端行程')).toBeTruthy();
  expect(mockBff.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
});

test('an explicit cloud calendar request without model consent retains the draft and cannot become a local write', async () => {
  const view = render(<CampusAssistantScreen route={{ name: 'AIChat' }} />);
  const request = '幫我 2027-02-02 19:00 到 20:00 加入雲端行事曆英文讀書';
  await send(view, request);
  expect(view.getByText(/請先選擇「使用雲端助理」/)).toBeTruthy();
  expect(view.getByLabelText('詢問校園助理').props.value).toBe(request);
  expect(view.queryByRole('button', { name: '確認加入個人行事曆' })).toBeNull();
  expect(mockBff).not.toHaveBeenCalled(); expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});

test.each(['teacher', 'merchant', 'school', 'platform', 'club'] as const)('%s work context cannot read or prepare student assignment targets', async taskProfile => {
  const client = createNativeAssistantV2({ accountId: nativeAccount, schoolId: 'pu', context: mockContext,
    bffRequest: mockBff, isCurrent: () => true });
  const result = await askCampusAssistant({ scope: { uid: '', schoolId: 'pu' }, isCurrent: () => true,
    platformTimetable: { accountId: nativeAccount, isCurrent: () => true }, nativeAssistant: client,
    cloudConsent: true, taskProfile,
    messages: [{ role: 'user', content: `幫我繳交作業「期末報告」，內容：${assignmentArgs.body}` }] });
  expect(result.content).toContain('學生與個人');
  expect(result.nativeReply).toBeUndefined();
  expect(mockBff).not.toHaveBeenCalled();
  expect(mockCallable).not.toHaveBeenCalled();
});

test('partial assignment sources retain the literal text and require explicit selection even with an exact title', async () => {
  const client = createNativeAssistantV2({ accountId: nativeAccount, schoolId: 'pu', context: mockContext,
    bffRequest: mockBff, isCurrent: () => true });
  mockBff.mockResolvedValueOnce({ ...assignmentTargets, partial: true });
  const result = await askCampusAssistant({ scope: { uid: '', schoolId: 'pu' }, isCurrent: () => true,
    platformTimetable: { accountId: nativeAccount, isCurrent: () => true }, nativeAssistant: client,
    messages: [{ role: 'user', content: `幫我繳交作業「期末報告」，內容：${assignmentArgs.body}` }] });
  expect(result.nativeAssignmentDraft).toMatchObject({ body: assignmentArgs.body, read: { partial: true } });
  expect(result.nativeReply).toBeUndefined();
  expect(mockBff.mock.calls.map(call => call[0])).toEqual(['assistant-native/assignment-targets']);
});

test('pending literal drafts lock role changes and explicit collapse preserves text in the composer', async () => {
  backend(assignmentCard);
  const view = render(<CampusAssistantScreen route={{ name: 'AIChat' }} />);
  await send(view, '幫我繳交這份作業');
  expect(view.getByRole('button', { name: '切換工作情境' })).toBeDisabled();
  const original = '段落一\n\n\t  第二段保留縮排';
  fireEvent.changeText(view.getByLabelText('要繳交的作業原文'), original);
  fireEvent.press(view.getByRole('button', { name: '收起作業草稿' }));
  expect(view.getByLabelText('詢問校園助理').props.value).toBe(`幫我繳交作業「資料庫／期末報告」，內容：${original}`);
  expect(view.queryByLabelText('要繳交的作業原文')).toBeNull();
  expect(view.getByRole('button', { name: '切換工作情境' })).not.toBeDisabled();
});

test('an unconfirmed or uncertain native card locks role changes until its original receipt is verified', async () => {
  backend(assignmentCard);
  const view = render(<CampusAssistantScreen route={{ name: 'AIChat' }} />);
  await send(view, `幫我繳交作業「期末報告」，內容：${assignmentArgs.body}`);
  expect(view.getByRole('button', { name: '切換工作情境' })).toBeDisabled();
  mockBff.mockRejectedValueOnce(new Error('lost response'));
  await act(async () => fireEvent.press(view.getByRole('button', { name: '確認繳交這段原文' })));
  expect(view.getByRole('button', { name: '切換工作情境' })).toBeDisabled();
  expect(view.queryByRole('button', { name: '取消原提議' })).toBeNull();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重新核對原操作' })));
  expect(view.getByRole('button', { name: '切換工作情境' })).not.toBeDisabled();
  expect(mockBff.mock.calls.filter(call => call[0] === 'assistant-native/confirm')).toHaveLength(1);
});
