import { getPathFromState } from '@react-navigation/native';
import { schoolLinking } from '../app/schoolLinking';
import { preAuthLinking } from '../app/preAuthLinking';

jest.unmock('@react-navigation/native');
jest.mock('expo-linking', () => ({ createURL: () => 'campus://' }));

const exchangePaths = [
  ['community', 'CampusSocialScreen', undefined],
  ['board/board-1', 'BoardDetail', { boardId: 'board-1' }],
  ['post/new', 'PostCompose', undefined],
  ['post/post-1', 'PostDetail', { postId: 'post-1' }],
  ['story/new', 'StoryCompose', undefined],
  ['community/member/member-1', 'CreatorProfile', { memberUid: 'member-1' }],
  ['notifications', 'Notifications', undefined],
] as const;

test.each(exchangePaths)('既有 %s 路徑開啟交流並可返回收件匣', (path, screen, params) => {
  const state = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
  expect(state).toBeDefined();
  const tab = state!.routes[0];
  expect(tab.name).toBe('訊息');
  expect(tab.state?.routes.map((route) => route.name)).toEqual(['Inbox', screen]);
  expect(tab.state?.index).toBe(1);
  expect(tab.state?.routes[1].params).toEqual(params);
  // The tab ownership changes without changing any previously shared URI path.
  expect(getPathFromState(state!, schoolLinking.config)).toBe(`/${path}`);
});

test('發文深層連結保留看板參數，且不誤解成 postId=new 或公開作者草稿', () => {
  const state = schoolLinking.getStateFromPath?.(
    'post/new?boardId=campus-board&boardName=%E6%A0%A1%E5%9C%92%E6%9D%BF',
    schoolLinking.config,
  );
  const route = state?.routes[0].state?.routes[1];
  expect(route?.name).toBe('PostCompose');
  expect(route?.params).toEqual({ boardId: 'campus-board', boardName: '校園板' });
});

test.each(exchangePaths)('未連線學校帳號的路由仍不開放 %s', (path) => {
  expect(preAuthLinking.getStateFromPath?.(path, preAuthLinking.config)).toBeUndefined();
});

test.each([
  ['home', 'Today', 'TodayHome'],
  ['announcement/notice-1', 'Today', '公告詳情'],
  ['event/event-1', 'Today', '活動詳情'],
  ['personal-timetable', '學習', 'PersonalTimetable'],
  ['map', '校園', 'Map'],
  ['profile', '我的', 'MeHome'],
  ['notification-settings', '我的', 'NotificationSettings'],
  ['sso-login', '我的', 'SSOLogin'],
] as const)('其餘既有 %s 路徑保持原本分區', (path, tabName, screen) => {
  const state = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
  expect(state?.routes[0].name).toBe(tabName);
  const stack = state?.routes[0].state;
  expect(stack?.routes[stack.index ?? 0].name).toBe(screen);
});

test('同一個職涯連結在學校容器返回探索，在訪客容器返回公開入口', () => {
  const path = 'career?schoolId=ncku';
  const school = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
  expect(school?.routes[0]).toMatchObject({
    name: '校園',
    state: {
      index: 1,
      routes: [{ name: 'Explore' }, { name: 'Career', params: { schoolId: 'ncku' } }],
    },
  });
  expect(getPathFromState(school!, schoolLinking.config)).toBe(`/${path}`);

  const guest = preAuthLinking.getStateFromPath?.(path, preAuthLinking.config);
  expect(guest).toMatchObject({
    index: 1,
    routes: [{ name: 'LoginLanding' }, { name: 'Career', params: { schoolId: 'ncku' } }],
  });
  expect(getPathFromState(guest!, preAuthLinking.config)).toBe(`/${path}`);
});

test.each([
  ['tronclass?schoolId=pu', { schoolId: 'pu' }],
  ['tronclass?campus=pu&courseId=10&homeworkId=20', { campus: 'pu', courseId: '10', homeworkId: '20' }],
  ['tronclass?courseId=10&view=materials', { courseId: '10', view: 'materials' }],
] as const)('TronClass 連結在學校與平台登入容器保留目的地與返回路徑 %s', (path, params) => {
  const school = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
  expect(school?.routes[0]).toMatchObject({
    name: '學習',
    state: {
      index: 1,
      routes: [{ name: 'LearnHome' }, { name: 'TronClassWorkspace', params }],
    },
  });
  expect(getPathFromState(school!, schoolLinking.config)).toBe(`/${path}`);

  const platform = preAuthLinking.getStateFromPath?.(path, preAuthLinking.config);
  expect(platform).toMatchObject({
    index: 1,
    routes: [{ name: 'LoginLanding' }, { name: 'TronClassWorkspace', params }],
  });
  expect(getPathFromState(platform!, preAuthLinking.config)).toBe(`/${path}`);
});

test.each([
  ['clubs', 'Clubs', undefined],
  ['clubs/photo', 'ClubDetail', { groupId: 'photo' }],
] as const)('社團連結 %s 可返回探索，訪客不會取得學校社團入口', (path, screen, params) => {
  const state = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
  expect(state?.routes[0]).toMatchObject({
    name: '校園',
    state: { index: 1, routes: [{ name: 'Explore' }, { name: screen }] },
  });
  expect(state?.routes[0].state?.routes[1].params).toEqual(params);
  expect(getPathFromState(state!, schoolLinking.config)).toBe(`/${path}`);
  expect(preAuthLinking.getStateFromPath?.(path, preAuthLinking.config)).toBeUndefined();
});

test('抽出配置後，舊店家入口仍只保留校園提示並轉平台餐飲', () => {
  const state = schoolLinking.getStateFromPath?.(
    'shops?schoolId=pu&role=admin&tab=merchant&returnUrl=%2Fadmin',
    schoolLinking.config,
  );
  expect(state?.routes[0].name).toBe('我的');
  const stack = state?.routes[0].state;
  expect(stack?.routes[0].name).toBe('MeHome');
  expect(stack?.routes[stack.index ?? 0]).toMatchObject({
    name: 'NuniWorkspace',
    params: { tab: 'food', schoolId: 'pu' },
  });
  expect(stack?.routes[stack.index ?? 0].params).toEqual({ tab: 'food', schoolId: 'pu' });
});

test('探索使用相同公開路徑，舊campus生活頁與地圖路徑仍可開啟', () => {
  const school = schoolLinking.getStateFromPath?.('explore', schoolLinking.config);
  expect(school?.routes[0]).toMatchObject({ name: '校園', state: { routes: [{ name: 'Explore' }] } });
  expect(getPathFromState(school!, schoolLinking.config)).toBe('/explore');
  const guest = preAuthLinking.getStateFromPath?.('explore', preAuthLinking.config);
  expect(guest).toMatchObject({ index: 1, routes: [{ name: 'LoginLanding' }, { name: 'Explore' }] });
  expect(getPathFromState(guest!, preAuthLinking.config)).toBe('/explore');
  const legacy = schoolLinking.getStateFromPath?.('campus', schoolLinking.config);
  expect(legacy?.routes[0].state?.routes.at(-1)?.name).toBe('CampusHome');
  expect(getPathFromState(legacy!, schoolLinking.config)).toBe('/campus');
});

test('nuni 首頁有自己的路徑，不提供帶問題自動開啟對話的連結', () => {
  const state = schoolLinking.getStateFromPath?.('nuni', schoolLinking.config);
  expect(state?.routes[0]).toMatchObject({ name: 'Nuni', state: { routes: [{ name: 'NuniHome' }] } });
  expect(getPathFromState(state!, schoolLinking.config)).toBe('/nuni');
  const screens = schoolLinking.config?.screens as Record<string, { screens?: Record<string, unknown> }>;
  expect(Object.keys(screens.Nuni.screens ?? {})).toEqual(['NuniHome']);
  expect(preAuthLinking.getStateFromPath?.('nuni', preAuthLinking.config)).toBeUndefined();
});

test.each([
  ['personal-timetable', '學習'],
  ['map', '校園'],
  ['community', '訊息'],
] as const)('分頁列收進「我」的 %s 深層連結仍開在原本的 %s 分頁', (path, tabName) => {
  expect(schoolLinking.getStateFromPath?.(path, schoolLinking.config)?.routes[0].name).toBe(tabName);
});
