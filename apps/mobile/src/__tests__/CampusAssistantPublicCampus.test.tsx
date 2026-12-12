import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { CampusAssistantScreen } from '../screens/CampusAssistantScreen';
import { loadCampusAnnouncementFeed, loadCampusEventPage } from '../services/publicCampusContent';

let mockSchool = 'pu', mockAccount = 'platform-a';
const mockRequest = jest.fn(), mockBffRequest = jest.fn(), mockCallable = jest.fn();
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: null }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ selectionReady: true,
  selection: { schoolId: mockSchool }, school: { id: mockSchool, name: '靜宜大學' } }) }));
jest.mock('../state/nuniSession', () => ({ useOptionalNuniSession: () => ({
  session: { platformAccountId: mockAccount, context: `ctx-${mockAccount}` },
  isSessionCurrent: (accountId: string, context: string) => accountId === mockAccount && context === `ctx-${mockAccount}`,
  request: mockRequest, bffRequest: mockBffRequest,
}) }));
jest.mock('firebase/functions', () => ({ httpsCallable: jest.fn(() => mockCallable) }));
jest.mock('../firebase', () => ({ getAuthInstance: () => ({ currentUser: null }), isFirebaseMockMode: () => false }));
jest.mock('../services/release', () => ({ ...jest.requireActual('../services/release'), getRawAppEnv: () => 'production' }));
jest.mock('../services/publicCampusContent', () => ({ loadCampusAnnouncementFeed: jest.fn(), loadCampusEventPage: jest.fn() }));
jest.mock('../screens/AssistantClassNowHint', () => ({
  AssistantClassNowHint: ({ children }: { children: (upcoming: boolean) => React.ReactNode }) => children(false),
}));
jest.mock('../screens/LegacyAssignmentReminders', () => ({ LegacyAssignmentReminders: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
const feed = jest.mocked(loadCampusAnnouncementFeed), events = jest.mocked(loadCampusEventPage);
const navigation = () => ({ navigate: jest.fn(), getState: () => ({ routeNames: ['公告詳情', '活動詳情', 'CourseCatalog'] }) });
const route = { name: 'AIChat' };
const announcement = { id: 'notice-1', schoolId: 'pu', title: '校方選課公告', body: '公告內容', publishedAt: '2026-12-01T01:00:00.000Z' };
const noticeFeed = () => ({ announcements: [announcement], sources: [{ sourceId: 'office', office: '教務處', status: 'healthy' as const, message: '' }], allUnavailable: false });
async function ask(view: ReturnType<typeof render>, question = '查校園公告，查看近期活動') {
  await waitFor(() => expect(view.getByLabelText('詢問校園助理').props.editable).not.toBe(false));
  fireEvent.changeText(view.getByLabelText('詢問校園助理'), question);
  await act(async () => fireEvent.press(view.getByRole('button', { name: '送出問題' })));
}
beforeEach(() => {
  jest.clearAllMocks(); mockSchool = 'pu'; mockAccount = 'platform-a';
  feed.mockReset().mockResolvedValue(noticeFeed());
  events.mockReset().mockResolvedValue({ source: 'school-events', nextCursor: null,
    items: [{ id: 'event-1', schoolId: 'pu', source: 'school-events', title: '校園公開講座', description: '活動內容',
      startsAt: new Date(Date.now() + 86400000).toISOString(), location: '演講廳' }] });
});

test('the signed-in global entry reads two sources and opens each exact native record with its provenance', async () => {
  const nav = navigation(), view = render(<CampusAssistantScreen route={route} navigation={nav} />);
  await ask(view);
  expect(await view.findByRole('button', { name: '校方選課公告' })).toBeTruthy();
  expect(view.getByRole('button', { name: '校園公開講座' })).toBeTruthy();
  fireEvent.changeText(view.getByLabelText('詢問校園助理'), '尚未送出的下一個問題');
  fireEvent.press(view.getByRole('button', { name: '校方選課公告' }));
  expect(nav.navigate).toHaveBeenCalledWith('公告詳情', { id: 'notice-1', schoolId: 'pu', sourceKind: 'school-announcement' });
  fireEvent.press(view.getByRole('button', { name: '校園公開講座' }));
  expect(nav.navigate).toHaveBeenCalledWith('活動詳情', { id: 'event-1', schoolId: 'pu', source: 'school-events' });
  expect(view.getByLabelText('詢問校園助理').props.value).toBe('尚未送出的下一個問題');
  expect(mockRequest).not.toHaveBeenCalled(); expect(mockBffRequest).not.toHaveBeenCalled(); expect(mockCallable).not.toHaveBeenCalled();
});

test('missing registered detail routes show source data without dead buttons', async () => {
  const nav = { navigate: jest.fn(), getState: () => ({ routeNames: ['AIChat'] }) };
  const view = render(<CampusAssistantScreen route={route} navigation={nav} />);
  await ask(view);
  expect(await view.findByText('校方選課公告')).toBeTruthy();
  expect(view.queryByRole('button', { name: '校方選課公告' })).toBeNull();
  expect(view.queryByRole('button', { name: '校園公開講座' })).toBeNull();
  expect(nav.navigate).not.toHaveBeenCalled();
});

test('a partial request keeps the exact unhandled action visible without executing it', async () => {
  const view = render(<CampusAssistantScreen route={route} navigation={navigation()} />);
  await ask(view, '查校園公告，幫我報名活動');
  expect(await view.findByRole('button', { name: '校方選課公告' })).toBeTruthy();
  expect(view.getByText('尚未處理：幫我報名活動')).toBeTruthy();
  expect(events).not.toHaveBeenCalled(); expect(mockRequest).not.toHaveBeenCalled();
});

test.each(['school', 'account'] as const)('a pending %s change clears results and prevents late source navigation', async change => {
  let finish!: (value: ReturnType<typeof noticeFeed>) => void;
  feed.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const nav = navigation(), view = render(<CampusAssistantScreen route={route} navigation={nav} />);
  await ask(view);
  if (change === 'school') mockSchool = 'nthu'; else mockAccount = 'platform-b';
  view.rerender(<CampusAssistantScreen route={route} navigation={nav} />);
  await act(async () => finish(noticeFeed()));
  expect(view.queryByText('校方選課公告')).toBeNull(); expect(view.queryByText('校園公開講座')).toBeNull();
  expect(events).not.toHaveBeenCalled(); expect(nav.navigate).not.toHaveBeenCalled();
});

test('cancelling a public read retains the question and never advances to the next source', async () => {
  let finish!: (value: ReturnType<typeof noticeFeed>) => void;
  feed.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const view = render(<CampusAssistantScreen route={route} navigation={navigation()} />);
  await ask(view);
  fireEvent.press(view.getByRole('button', { name: '取消公告與活動查詢' }));
  expect(await view.findByText('已取消公告與活動查詢。')).toBeTruthy();
  expect(view.getByLabelText('詢問校園助理').props.value).toBe('查校園公告，查看近期活動');
  await act(async () => finish(noticeFeed()));
  expect(view.queryByText('校方選課公告')).toBeNull(); expect(events).not.toHaveBeenCalled();
});
