import { getPathFromState } from '@react-navigation/native';
import { schoolLinking } from '../app/schoolLinking';
import { preAuthLinking } from '../app/preAuthLinking';

jest.unmock('@react-navigation/native');
jest.mock('expo-linking', () => ({ createURL: () => 'campus://' }));

type PathState = { index?: number; routes: readonly { name: string; state?: PathState }[] };

/** 走到底層堆疊目前畫面的名稱（穿過分頁與各自的堆疊）。 */
function leafName(state: PathState | undefined): string | undefined {
  const routes = state?.routes;
  if (!routes?.length) return undefined;
  const current = routes[state.index ?? routes.length - 1];
  return current?.state ? leafName(current.state) : current?.name;
}

/** 走到底層堆疊最後一條路由的名稱（深層連結解析的末端）。 */
function deepLastName(state: PathState | undefined): string | undefined {
  const routes = state?.routes;
  if (!routes?.length) return undefined;
  const last = routes[routes.length - 1];
  return last?.state ? deepLastName(last.state) : last?.name;
}

const exchangePaths = [
  ['inbox', 'Inbox', undefined],
  ['community', 'CampusSocialScreen', undefined],
  ['board/board-1', 'BoardDetail', { boardId: 'board-1' }],
  ['post/new', 'PostCompose', undefined],
  ['post/post-1', 'PostDetail', { postId: 'post-1' }],
  ['story/new', 'StoryCompose', undefined],
  ['community/member/member-1', 'CreatorProfile', { memberUid: 'member-1' }],
  ['notifications', 'Notifications', undefined],
] as const;

test.each(exchangePaths)('既有 %s 路徑開啟交流並可返回交流首頁', (path, screen, params) => {
  const state = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
  expect(state).toBeDefined();
  const messages = state!.routes[0];
  expect(messages.name).toBe('訊息');
  expect(messages?.state?.routes.map((route) => route.name)).toEqual(['ConnectHome', screen]);
  expect(messages?.state?.index).toBe(1);
  expect(messages?.state?.routes[1].params).toEqual(params);
  // The tab ownership changes without changing any previously shared URI path.
  expect(getPathFromState(state!, schoolLinking.config)).toBe(`/${path}`);
});

test('發文深層連結保留看板參數，且不誤解成 postId=new 或公開作者草稿', () => {
  const state = schoolLinking.getStateFromPath?.(
    'post/new?boardId=campus-board&boardName=%E6%A0%A1%E5%9C%92%E6%9D%BF',
    schoolLinking.config,
  );
  const messages = state?.routes[0];
  const route = messages?.state?.routes[1];
  expect(route?.name).toBe('PostCompose');
  expect(route?.params).toEqual({ boardId: 'campus-board', boardName: '校園板' });
});

test.each(exchangePaths)('未連線學校帳號的路由仍不開放 %s，改在交流分頁說明需要學校連線', (path, screen) => {
  const state = preAuthLinking.getStateFromPath?.(path, preAuthLinking.config);
  // 公開交流首頁不會開啟學校專屬頁面，也不轉送連結裡的參數。
  expect(state).toEqual({
    routes: [
      {
        name: 'PublicConnect',
        state: {
          index: 1,
          routes: [
            { name: 'PublicConnectHome' },
            { name: 'SchoolConnection', params: { feature: expect.any(String) } },
          ],
        },
      },
    ],
  });
  expect(JSON.stringify(state)).not.toContain(`"${screen}"`);
  for (const segment of path.split('/').filter((part) => part.endsWith('-1'))) {
    expect(JSON.stringify(state)).not.toContain(segment);
  }
});

test.each([
  ['home', 'Today', 'TodayHome'],
  ['announcement/notice-1', 'Today', '公告詳情'],
  ['event/event-1', 'Today', '活動詳情'],
  ['personal-timetable', '學習', 'PersonalTimetable'],
  ['map', '校園', 'MapV2'],
  ['assistant', '助理', 'AIChat'],
  ['assistant/awareness', '助理', 'AssistantAwareness'],
  ['assistant/memory', '助理', 'AssistantMemory'],
  ['profile', '我的', 'MeHome'],
  ['notification-settings', '我的', 'NotificationSettings'],
  ['sso-login', '我的', 'SSOLogin'],
] as const)('其餘既有 %s 路徑保持原本分區', (path, tabName, screen) => {
  const state = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
  expect(state?.routes[0].name).toBe(tabName);
  expect(leafName(state)).toBe(screen);
});

test.each([
  ['calendar', 'SmartCalendarScreen'],
  ['event/event-1', '活動詳情'],
  ['announcement/notice-1', '公告詳情'],
  ['events', '活動總覽'],
] as const)('冷啟動今天的 %s 連結把今天首頁留在下面，返回有路可走', (path, screen) => {
  const state = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
  expect(state?.routes[0]).toMatchObject({
    name: 'Today',
    state: { index: 1, routes: [{ name: 'TodayHome' }, { name: screen }] },
  });
  expect(getPathFromState(state!, schoolLinking.config)).toBe(`/${path}`);
});

test('今天首頁連結只有首頁一層', () => {
  const state = schoolLinking.getStateFromPath?.('home', schoolLinking.config);
  expect(state?.routes[0]).toMatchObject({ name: 'Today', state: { routes: [{ name: 'TodayHome' }] } });
  expect(state?.routes[0].state?.routes).toHaveLength(1);
});

test('同一個職涯連結在學校殼層與公開殼層都開在校園分頁並返回校園', () => {
  const path = 'career?schoolId=ncku';
  const school = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
  expect(school?.routes[0]).toMatchObject({
    name: '校園',
    state: { index: 1, routes: [{ name: 'CampusDirectory' }, { name: 'Career', params: { schoolId: 'ncku' } }] },
  });
  expect(getPathFromState(school!, schoolLinking.config)).toBe(`/${path}`);

  const guest = preAuthLinking.getStateFromPath?.(path, preAuthLinking.config);
  expect(guest?.routes[0]).toMatchObject({
    name: 'PublicExplore',
    state: {
      index: 1,
      routes: [{ name: 'CampusDirectory' }, { name: 'Career', params: { schoolId: 'ncku' } }],
    },
  });
  expect(getPathFromState(guest!, preAuthLinking.config)).toBe(`/${path}`);
});

test('語言設定連結在學校與訪客殼層都開在我的並可返回', () => {
  const path = 'settings/language';
  const school = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
  const guest = preAuthLinking.getStateFromPath?.(path, preAuthLinking.config);
  expect(school?.routes[0]).toMatchObject({
    name: '我的',
    state: { index: 1, routes: [{ name: 'MeHome' }, { name: 'LanguageSettings' }] },
  });
  expect(guest?.routes[0]).toMatchObject({
    name: 'PublicMe',
    state: { index: 1, routes: [{ name: 'LoginLanding' }, { name: 'LanguageSettings' }] },
  });
  expect(getPathFromState(school!, schoolLinking.config)).toBe(`/${path}`);
  expect(getPathFromState(guest!, preAuthLinking.config)).toBe(`/${path}`);
});

test.each([
  ['tronclass?schoolId=pu', { schoolId: 'pu' }],
  ['tronclass?schoolId=pu&tab=attendance', { schoolId: 'pu', tab: 'attendance' }],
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
  expect(platform?.routes[0]).toMatchObject({
    name: 'PublicLearn',
    state: {
      index: 1,
      routes: [{ name: 'PublicLearnHome' }, { name: 'TronClassWorkspace', params }],
    },
  });
  expect(getPathFromState(platform!, preAuthLinking.config)).toBe(`/${path}`);
});

test.each([
  ['clubs', 'Clubs', undefined],
  ['clubs/photo', 'ClubDetail', { groupId: 'photo' }],
] as const)('社團連結 %s 可返回校園，訪客不會取得學校社團入口', (path, screen, params) => {
  const state = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
  expect(state?.routes[0]).toMatchObject({
    name: '校園',
    state: { index: 1, routes: [{ name: 'CampusDirectory' }, { name: screen }] },
  });
  const campus = state?.routes[0];
  expect(campus?.state?.routes[1].params).toEqual(params);
  expect(getPathFromState(state!, schoolLinking.config)).toBe(`/${path}`);
  // 訪客留在探索分頁，只看到需要學校連線的說明，不會掛載學校社團頁或帶入社團 ID。
  const guest = preAuthLinking.getStateFromPath?.(path, preAuthLinking.config);
  expect(guest).toEqual({
    routes: [
      {
        name: 'PublicExplore',
        state: {
          index: 1,
          routes: [{ name: 'CampusDirectory' }, { name: 'SchoolConnection', params: { feature: '社團' } }],
        },
      },
    ],
  });
  expect(JSON.stringify(guest)).not.toMatch(/Clubs|ClubDetail|photo/);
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

test('收件匣連結開在交流分頁，並保留 ConnectHome 返回路徑', () => {
  const state = schoolLinking.getStateFromPath?.('inbox', schoolLinking.config);
  expect(state?.routes[0]).toMatchObject({
    name: '訊息',
    state: {
      index: 1,
      routes: [{ name: 'ConnectHome' }, { name: 'Inbox' }],
    },
  });
  expect(state?.routes.some((route) => route.name === '我的')).toBe(false);
  expect(getPathFromState(state!, schoolLinking.config)).toBe('/inbox');
});

test('探索使用相同公開路徑，舊campus生活頁與地圖路徑仍可開啟', () => {
  const school = schoolLinking.getStateFromPath?.('explore', schoolLinking.config);
  expect(school?.routes[0]).toMatchObject({
    name: '校園',
    state: { index: 1, routes: [{ name: 'CampusDirectory' }, { name: 'Explore' }] },
  });
  expect(getPathFromState(school!, schoolLinking.config)).toBe('/explore');
  const guest = preAuthLinking.getStateFromPath?.('explore', preAuthLinking.config);
  expect(guest?.routes[0]).toMatchObject({
    name: 'PublicExplore',
    state: { index: 1, routes: [{ name: 'CampusDirectory' }, { name: 'Explore' }] },
  });
  expect(getPathFromState(guest!, preAuthLinking.config)).toBe('/explore');
  const legacy = schoolLinking.getStateFromPath?.('campus', schoolLinking.config);
  expect(deepLastName(legacy)).toBe('CampusHome');
  expect(getPathFromState(legacy!, schoolLinking.config)).toBe('/campus');
});

test('舊 campus-game 深連結改開今天', () => {
  const state = schoolLinking.getStateFromPath?.('home/campus-game', schoolLinking.config);
  expect(state?.routes[0].name).toBe('Today');
  expect(leafName(state)).toBe('TodayHome');
});

test('舊 AR 導航深連結改開 MapV2 並帶上目的地', () => {
  const state = schoolLinking.getStateFromPath?.('ar-nav/lib-east', schoolLinking.config);
  expect(state?.routes[0].name).toBe('校園');
  expect(leafName(state)).toBe('MapV2');
  const campus = state?.routes[0];
  expect(campus?.state?.routes.at(-1)).toMatchObject({
    name: 'MapV2',
    params: { focusPoiId: 'lib-east', toPoiId: 'lib-east' },
  });
});

test('舊花園與學伴深連結改開成就', () => {
  const state = schoolLinking.getStateFromPath?.('campus-garden', schoolLinking.config);
  expect(state?.routes[0].name).toBe('我的');
  expect(leafName(state)).toBe('Achievements');
});

test('已封鎖對象是我的分頁內的現行畫面', () => {
  const state = schoolLinking.getStateFromPath?.('blocked-users', schoolLinking.config);
  expect(state?.routes[0].name).toBe('我的');
  expect(leafName(state)).toBe('BlockedUsers');
});

test('orders?source=campus 開 StudentOrders 並保留 source', () => {
  const state = schoolLinking.getStateFromPath?.('orders?source=campus', schoolLinking.config);
  expect(state?.routes[0].name).toBe('校園');
  expect(leafName(state)).toBe('StudentOrders');
  expect(state?.routes[0].state?.routes.at(-1)).toMatchObject({
    name: 'StudentOrders',
    params: { source: 'campus' },
  });
});

test('map/accessibility 開 AccessibleRoute，可選目的地', () => {
  const bare = schoolLinking.getStateFromPath?.('map/accessibility', schoolLinking.config);
  expect(bare?.routes[0].name).toBe('校園');
  expect(leafName(bare)).toBe('AccessibleRoute');
  const withDest = schoolLinking.getStateFromPath?.(
    'map/accessibility?destination=圖書館',
    schoolLinking.config,
  );
  expect(leafName(withDest)).toBe('AccessibleRoute');
  expect(withDest?.routes[0].state?.routes.at(-1)?.params).toEqual(
    expect.objectContaining({ destination: '圖書館' }),
  );
});

test.each([
  ['trip-planner', 'TripPlanner'],
  ['transport', 'TransportHub'],
] as const)('%s 開 %s', (path, screen) => {
  const state = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
  expect(state?.routes[0].name).toBe('校園');
  expect(leafName(state)).toBe(screen);
});

test('assistant 與 personal-timetable 對上小工具深連結', () => {
  expect(leafName(schoolLinking.getStateFromPath?.('assistant', schoolLinking.config))).toBe(
    'AIChat',
  );
  expect(
    leafName(schoolLinking.getStateFromPath?.('personal-timetable', schoolLinking.config)),
  ).toBe('PersonalTimetable');
});

test('grades?tab=feedback 保留 tab', () => {
  const state = schoolLinking.getStateFromPath?.('grades?tab=feedback', schoolLinking.config);
  expect(state?.routes[0].name).toBe('學習');
  expect(leafName(state)).toBe('Grades');
  expect(state?.routes[0].state?.routes.at(-1)?.params).toEqual(
    expect.objectContaining({ tab: 'feedback' }),
  );
});

test('訪客容器的舊 AR 路徑也改開地圖並帶上目的地', () => {
  const guest = preAuthLinking.getStateFromPath?.('ar-nav/lib-east', preAuthLinking.config);
  expect(guest).toMatchObject({
    routes: [
      {
        name: 'PublicExplore',
        state: {
          index: 1,
          routes: [
            { name: 'CampusDirectory' },
            { name: 'Map', params: { focusPoiId: 'lib-east', toPoiId: 'lib-east' } },
          ],
        },
      },
    ],
  });
});
