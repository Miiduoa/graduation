import {
  getMobileQuickActions,
  getMobileActionsForDestinations,
} from '../services/quickCampusActions';
import {
  CAMPUS_QUICK_DESTINATIONS,
  suggestCampusDestinations,
} from '@campus/shared/src/campusIntent';
import { ROUTE_TO_TAB } from '../utils/routeRegistry';

test.each([
  ['圖書館怎麼走', '/map', 'MapV2'],
  ['我要交作業', '/classroom', 'CoursesHome'],
  ['開啟 WOW Class', '/school-courses', 'CoursesHome'],
  ['查看 TronClass', '/school-courses', 'CoursesHome'],
  ['我要看玩課雲', '/school-courses', 'CoursesHome'],
  ['我想查公車到站時間', '/bus', 'BusV2'],
  ['宿舍報修', '/dormitory', 'Dormitory'],
  ['我想找社團', '/clubs', 'Clubs'],
  ['我找不到我的東西', '/lost-found', 'PlatformLostFound'],
  ['遺失錢包了', '/lost-found', 'PlatformLostFound'],
  ['請幫我看今天課表', '/timetable', 'PersonalTimetable'],
])('offers an existing destination for %s', (utterance, destination, screen) => {
  const actions = getMobileQuickActions(utterance);
  expect(actions[0]).toMatchObject({ destination, route: screen });
  expect(ROUTE_TO_TAB[actions[0].route]).toBeTruthy();
});

test('does not invent a write action for ambiguous or high-risk requests', () => {
  expect(getMobileQuickActions('幫我付款')).toEqual([]);
  expect(getMobileQuickActions('幫我刪除全部作業')).toEqual([
    expect.objectContaining({ destination: '/classroom', route: 'CoursesHome' }),
  ]);
  expect(suggestCampusDestinations('')).toEqual([]);
});

test('every allowed voice route lands on a registered native screen', () => {
  const actions = getMobileActionsForDestinations(CAMPUS_QUICK_DESTINATIONS);
  expect(actions).toHaveLength(34);
  for (const action of actions) {
    expect(ROUTE_TO_TAB[action.route]).toBeTruthy();
    expect(action.description.length).toBeGreaterThan(0);
  }
});

test('keeps branded school navigation separate from general course and timetable requests', () => {
  expect(getMobileQuickActions('TronClass 教材').map((action) => action.destination)).toEqual([
    '/school-courses',
    '/classroom',
  ]);
  expect(getMobileQuickActions('課堂教材').map((action) => action.destination)).toEqual([
    '/classroom',
  ]);
  expect(getMobileQuickActions('查課表').map((action) => action.destination)).toEqual([
    '/timetable',
  ]);
  expect(getMobileQuickActions('tronclassroom')).toEqual([]);
});


test('失物捷徑與平台 Google 入口一致，並支援從其他 tab 開啟', () => {
  const [action] = getMobileActionsForDestinations(['/lost-found']);
  expect(action).toEqual({
    destination: '/lost-found',
    route: 'PlatformLostFound',
    label: '失物招領',
    description: '使用 Google 帳號查看、刊登與管理失物',
  });
  expect(ROUTE_TO_TAB.PlatformLostFound).toBe('校園');
  expect(ROUTE_TO_TAB.LostFound).toBe('校園');
});

// International students should reach the same registered screens without AI.
test.each([
  [
    "Where is the library?",
    "/map",
    "MapV2"
  ],
  [
    "Where is the bus stop?",
    "/bus",
    "BusV2"
  ],
  [
    "library catalog",
    "/library",
    "Library"
  ],
  [
    "class schedule",
    "/timetable",
    "PersonalTimetable"
  ],
  [
    "homework deadline",
    "/classroom",
    "CoursesHome"
  ],
  [
    "cafeteria menu",
    "/cafeteria",
    "餐廳總覽"
  ],
  [
    "campus events",
    "/events",
    "活動總覽"
  ],
  [
    "lost and found",
    "/lost-found",
    "PlatformLostFound"
  ],
  [
    "ＢＵＳ arrival",
    "/bus",
    "BusV2"
  ]
])('matches bilingual campus intent %s', (phrase, destination, route) => {
  expect(getMobileQuickActions(phrase)[0]).toMatchObject({ destination, route });
});

test.each(['business plan', 'busyness', 'libraryish', 'where is my wallet'])('does not infer a campus service from a partial word or ungrounded location (%s)', phrase => {
  expect(getMobileQuickActions(phrase)).toEqual([]);
});

// Dictation and pasted text can contain repeated spaces or typographic apostrophes.
test.each([
  [
    "class   schedule",
    "/timetable",
    "PersonalTimetable"
  ],
  [
    "Where’s the library?",
    "/map",
    "MapV2"
  ],
  [
    "campus\t events",
    "/events",
    "活動總覽"
  ],
  [
    "quiz",
    "/classroom",
    "CoursesHome"
  ],
  [
    "quizzes",
    "/classroom",
    "CoursesHome"
  ]
])('normalizes spoken and pasted search text %s', (phrase, destination, route) => {
  expect(getMobileQuickActions(phrase)[0]).toMatchObject({ destination, route });
});

test.each([
  ['Where can I find the library?', '/map', 'MapV2'],
  ['Where are the classrooms?', '/map', 'MapV2'],
  ['Where can I find the campus buildings?', '/map', 'MapV2'],
  ['Where are the libraries?', '/map', 'MapV2'],
  ['lost-and-found', '/lost-found', 'PlatformLostFound'],
  ['lost&found', '/lost-found', 'PlatformLostFound'],
  ['Where can I find a bus stop?', '/bus', 'BusV2'],
])('resolves natural location and directory wording: %s', (phrase, destination, route) => {
  const action = getMobileQuickActions(phrase)[0];
  expect(action).toMatchObject({ destination, route });
  expect(ROUTE_TO_TAB[action.route]).toBeTruthy();
});

test.each(['where are my keys', 'where can i find my wallet', 'lostandfoundry'])(
  'does not invent a service for an unrelated request: %s',
  phrase => {
    expect(getMobileQuickActions(phrase)).toEqual([]);
  },
);

test.each([
  ['Where can I find the library catalog?', '/library', 'Library'],
  ['Where is the library catalogue?', '/library', 'Library'],
  ['Where’s the library catalog?', '/library', 'Library'],
  ['Where can I find the library   catalog?', '/library', 'Library'],
  ['Where can I find the library?', '/map', 'MapV2'],
  ['Where can I find the library cataloging department?', '/map', 'MapV2'],
])('distinguishes online library resources from physical navigation: %s', (phrase, destination, route) => {
  const actions = getMobileQuickActions(phrase);
  expect(actions).toHaveLength(1);
  expect(actions[0]).toMatchObject({ destination, route });
  expect(ROUTE_TO_TAB[route]).toBeTruthy();
});

test.each([
  ['Directions to the library to use the library catalog', '/map'],
  ['Where can I find the library catalog and classrooms?', '/map'],
  ['Where can I find the library catalogue and bus stop?', '/bus'],
])('keeps both the physical route and catalog for an explicit mixed request: %s', (phrase, first) => {
  expect(getMobileQuickActions(phrase).map(action => action.destination)).toEqual([first, '/library']);
});

test.each([
  ["館藏查詢在哪裡？", ["/library"]],
  ["圖書館館藏目錄在哪裡？", ["/library"]],
  ["館藏查詢系統的入口在哪裡？", ["/library"]],
  ["館藏搜尋在哪裡看？", ["/library"]],
  ["圖書館在哪裡？", ["/map"]],
  ["圖書館館藏查詢在哪一層？", ["/map"]],
  ["教室在哪裡？館藏查詢在哪裡？", ["/map","/library"]],
  ["館藏查詢在哪裡，圖書館怎麼走？", ["/map","/library"]],
  ["館藏查詢在哪裡？公車站在哪裡？", ["/bus","/library"]],
  ["館藏查詢在哪裡？今天課表", ["/timetable","/library"]],
])('distinguishes Chinese catalog access from physical navigation: %s', (phrase, expected) => {
  const actions = getMobileQuickActions(phrase);
  expect(actions.map(action => action.destination)).toEqual(expected);
  expect(actions.every(action => Boolean(ROUTE_TO_TAB[action.route]))).toBe(true);
});

test.each([
  ["作業在哪裡交？",["/classroom"]],
  ["作業在哪裡可以上傳？",["/classroom"]],
  ["教材在哪裡下載？",["/classroom"]],
  ["課表在哪裡看？",["/timetable"]],
  ["成績在哪裡查詢？",["/grades"]],
  ["行事曆在哪裡查看？",["/calendar"]],
  ["公告在哪裡看？",["/announcements"]],
  ["通知在哪裡看？",["/messages"]],
  ["課表在哪裡看？教室怎麼走？",["/map","/timetable"]],
  ["作業在哪裡交？圖書館在哪裡？",["/map","/classroom"]],
  ["作業在哪一間教室交？",["/map","/classroom"]],
  ["課表在哪裡看？館藏查詢在哪裡？",["/timetable","/library"]],
  ["課表在哪裡看？公車站在哪裡？",["/bus","/timetable"]],
  ["課表在哪裡看？作業在哪裡交？成績在哪裡查？",["/classroom","/timetable","/grades"]],
  ["作業在哪裡交給老師？",["/map","/classroom"]],
  ["教材在哪一層領取？",["/map","/classroom"]],
])('routes digital coursework and service access without losing physical destinations: %s', (phrase, expected) => {
  const actions = getMobileQuickActions(phrase);
  expect(actions.map(action => action.destination)).toEqual(expected);
  expect(actions.every(action => Boolean(ROUTE_TO_TAB[action.route]))).toBe(true);
});


test.each([
  ["圖書館怎麼走？公車何時到？", ["/map","/bus"]],
  ["公車何時到？教室在哪裡？", ["/map","/bus"]],
  ["Where is the library? Bus arrival", ["/map","/bus"]],
  ["Bus arrival; where are the classrooms?", ["/map","/bus"]],
  ["課表在哪裡看？教室怎麼走？公車何時到？", ["/map","/bus","/timetable"]],
  ["Where is my wallet? Bus arrival", ["/bus"]],
  ["錢包在哪裡？公車何時到？", ["/bus"]],
  ["公車站在哪裡？", ["/bus"]],
])('preserves independent campus wayfinding and transit requests: %s', (phrase, expected) => {
  const actions = getMobileQuickActions(phrase);
  expect(actions.map(action => action.destination)).toEqual(expected);
  expect(actions.every(action => Boolean(ROUTE_TO_TAB[action.route]))).toBe(true);
});


test.each([
  ["我要借書。教室在哪裡？",["/map","/library"]],
  ["教室怎麼走？我要續借",["/map","/library"]],
  ["我要還書；教室在哪裡？",["/map","/library"]],
  ["Borrow books; where are the classrooms?",["/map","/library"]],
  ["Where are the classrooms? Renew books",["/map","/library"]],
  ["Return books; where are the classrooms?",["/map","/library"]],
  ["我要還書",["/library"]],
  ["return books",["/library"]],
  ["Borrow a book",["/library"]],
  ["Renew my books",["/library"]],
  ["Return the book",["/library"]],
  ["Borrow a book; where are the classrooms?",["/map","/library"]],
  ["Where are the classrooms? Renew my books",["/map","/library"]],
  ["Return the book; where are the classrooms?",["/map","/library"]],
  ["Where is the library to borrow a book?",["/map"]],
  ["return a bookshelf",[]],
])('preserves borrowing and returns alongside independent wayfinding: %s', (phrase, expected) => {
  const actions = getMobileQuickActions(phrase);
  expect(actions.map(action => action.destination)).toEqual(expected);
  expect(actions.every(action => Boolean(ROUTE_TO_TAB[action.route]))).toBe(true);
});
