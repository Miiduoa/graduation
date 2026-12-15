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
    description: '查看學校失物招領，登入後刊登與管理',
  });
  expect(ROUTE_TO_TAB.PlatformLostFound).toBe('校園');
  expect(ROUTE_TO_TAB.LostFound).toBe('校園');
});

test('same-intent mobile entries land on the canonical screens used by web', () => {
  expect(getMobileActionsForDestinations(['/messages'])[0]).toMatchObject({
    destination: '/messages',
    route: 'Notifications',
  });
  expect(getMobileActionsForDestinations(['/profile'])[0]).toMatchObject({
    destination: '/profile',
    route: 'MeHome',
  });
  expect(ROUTE_TO_TAB.Inbox).toBe('訊息');
  expect(ROUTE_TO_TAB.Notifications).toBe('訊息');
  expect(ROUTE_TO_TAB.ProfileEdit).toBe('我的');
  expect(ROUTE_TO_TAB.MeHome).toBe('我的');
});

test('成績回饋捷徑把 tab=feedback 帶進 Grades', () => {
  const [action] = getMobileActionsForDestinations(['/grades?tab=feedback']);
  expect(action).toMatchObject({
    destination: '/grades?tab=feedback',
    route: 'Grades',
    params: { tab: 'feedback' },
  });
});

test('校園管理入口標明校方管理或編輯權限', () => {
  const [action] = getMobileActionsForDestinations(['/admin']);
  expect(action).toMatchObject({
    route: 'AdminDashboard',
    label: '校園管理',
    accessNote: '需校方管理或編輯權限',
  });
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

test.each([
  ["我要借書以及教室在哪裡",["/map","/library"]],
  ["Borrow a book and where are the classrooms?",["/map","/library"]],
  ["Where are the classrooms and renew my books",["/map","/library"]],
  ["我要還書並且教室在哪裡",["/map","/library"]],
  ["教室在哪裡而且我要續借",["/map","/library"]],
  ["Return the book and also find my classroom",["/map","/library"]],
  ["Find my classroom as well as renew my books",["/map","/library"]],
  ["I want to borrow a book and where are the classrooms?",["/map","/library"]],
  ["Where are the classrooms and can I borrow a book?",["/map","/library"]],
  ["教室在哪裡以及我想要借書",["/map","/library"]],
  ["教室在哪裡以及請幫我借書",["/map","/library"]],
  ["Where are the classrooms and please help me renew my books",["/map","/library"]],
  ["Where are the classrooms and can you help me return a book?",["/map","/library"]],
  ["Where are the classrooms and borrow my books tomorrow",["/map","/library"]],
  ["Where are the classrooms, don't borrow a book, return my books",["/map","/library"]],
  ["教室在哪裡，不要借書，請幫我還書",["/map","/library"]],
  ["我要借書。教室在哪裡",["/map","/library"]],
  ["Renew my books; where are the classrooms?",["/map","/library"]],
  ["Where are the classrooms and can I return the book?",["/map","/library"]],
  ["教室在哪裡以及能不能還書",["/map","/library"]],
  ["教室在哪裡，借書，算了，還書",["/map","/library"]],
  ["Where are the classrooms and borrow a book, never mind, renew my books",["/map","/library"]],
  ["教室在哪裡，我不要借書",["/map"]],
  ["Where are the classrooms, and don't borrow a book",["/map"]],
  ["Where are the classrooms and borrow a book, not really",["/map"]],
  ["教室在哪裡，以及借書，算了",["/map"]],
  ["Where are the classrooms, renew my books, never mind",["/map"]],
  ["Where are the classrooms and don't renew my books",["/map"]],
  ["教室在哪裡以及不要還書",["/map"]],
  ["教室在哪裡，我不用續借",["/map"]],
  ["Where are the classrooms, I don't need to return a book",["/map"]],
  ["Where are the classrooms, do not borrow a book",["/map"]],
  ["Where is the library and return the book counter?",["/map"]],
  ["我要借書以及還書的地方在哪裡",["/map"]],
  ["Where are the classrooms and return the book counter?",["/map"]],
  ["教室在哪裡以及借書櫃台",["/map"]],
  ["Find my classroom and renewal books",["/map"]],
  ["Where are the classrooms and borrow a bookshelf?",["/map"]],
  ["教室在哪裡以及借書證",["/map"]],
  ["教室在哪裡",["/map"]],
  ["Where are the classrooms?",["/map"]],
  ["Where are the classrooms and do not return the book",["/map"]],
  ["教室在哪裡，請不要借書",["/map"]],
  ["Where are the classrooms, never borrow a book",["/map"]],
  ["Where is the library catalog?",["/library"]],
  ["圖書館館藏查詢系統在哪裡",["/library"]],
  ["借書",["/library"]],
  ["借書，算了，還書",["/library"]],
  ["Don't borrow a book, renew my books",["/library"]],
  ["I don't want to borrow a book, show me the library catalog",["/library"]],
  ["我不要借書，請幫我查館藏",["/library"]],
  ["圖書館",["/library"]],
  ["library",["/library"]],
  ["I want to borrow a book",["/library"]],
  ["Borrow a book and renew my books",["/library"]],
  ["I don't want to borrow a book and I want to return a book",["/library"]],
  ["我不要借書但是我想還書",["/library"]],
  ["Don't borrow a book but return my books",["/library"]],
  ["不要借書不過我想還書",["/library"]],
  ["Where is the library catalog and don't borrow a book?",["/library"]],
  ["公車站牌在哪裡",["/bus"]],
  ["公車站牌在哪裡，教室在哪裡",["/map","/bus"]],
  ["business and bookstore",[]],
  ["我不要借書",[]],
  ["我不想續借",[]],
  ["不用還書",[]],
  ["取消借書",[]],
  ["請不要借書",[]],
  ["Don't borrow a book",[]],
  ["Do not renew my books",[]],
  ["I don't want to return a book",[]],
  ["I don't need to borrow a book",[]],
  ["No need to renew my books",[]],
  ["借書，算了",[]],
  ["Renew my books, never mind",[]],
  ["Borrow a book, not really",[]],
  ["我不用再借書",[]],
  ["我不需要幫我借書",[]],
  ["I don’t want to borrow a book",[]],
  ["我不想再去借書",[]],
  ["I won't borrow a book",[]],
  ["Not borrowing a book",[]],
  ["I don't want to borrow a book and return a book",[]],
  ["我不要借書以及還書",[]],
  ["不要借書而且續借",[]],
  ["Don't borrow a book and return my books and renew my books",[]],
  ["我不要借書，我要看課表",["/timetable"]],
  ["Don't renew my books; show my calendar",["/calendar"]],
  ["I need my timetable, borrow a book",["/timetable","/library"]],
  ["我不要借書，我想知道教室在哪裡",["/map"]],
  ["Where are the classrooms and don't borrow a book and renew my books",["/map"]],
  ["教室在哪裡以及不要借書以及還書",["/map"]],
  ["Where are the classrooms, don't borrow a book; show my calendar",["/map","/calendar"]],
  ["Where are the classrooms and don't borrow a book but renew my books",["/map","/library"]],
  ["教室在哪裡以及不要借書但是我要還書",["/map","/library"]],
  ["I need my timetable and my calendar",["/timetable","/calendar"]],
  ["Where are the classrooms, borrow a book and never mind",["/map"]],
  ["教室在哪裡，借書以及算了",["/map"]],
  ["Where are the classrooms, borrow a book and renew my books",["/map","/library"]],
  ["Where are the classrooms, don't borrow a book but renew my books",["/map","/library"]],
  ["Where are the classrooms, don't borrow a book or renew my books",["/map"]],
  ["教室在哪裡，不要借書或還書",["/map"]],
  ["Where are the classrooms, please do not borrow a book",["/map"]],
  ["Where are the classrooms, borrow a book and never mind, show my calendar",["/map","/calendar"]],
  ["教室在哪裡，借書以及算了，課表",["/map","/timetable"]],
  ["Where are the classrooms, borrow a book and never mind, renew my books",["/map","/library"]],
  ["教室在哪裡，借書以及算了，請幫我還書",["/map","/library"]],
  ["Where are the classrooms, borrow a book and never mind; return my books",["/map","/library"]],
  ["Where are the classrooms, borrow a book but never mind",["/map"]],
  ["教室在哪裡，借書但是算了",["/map"]],
  ["我不想要借書",[]],
  ["我不打算借書",[]],
  ["教室在哪裡，我不想要借書",["/map"]],
  ["教室在哪裡，我不打算續借",["/map"]],
  ["I don't have to borrow a book",[]],
  ["Where are the classrooms, I don't have to borrow a book",["/map"]],
  ["I don't plan to renew my books",[]],
  ["Where are the classrooms, I don't plan to renew my books",["/map"]],
  ["我想要借書",["/library"]],
  ["教室在哪裡，我想要借書",["/map","/library"]],
  ["I plan to renew my books",["/library"]],
  ["Where are the classrooms, I plan to renew my books",["/map","/library"]],
  ["我不想要借書，但是我想還書",["/library"]],
  ["I don't plan to renew my books but I want to return a book",["/library"]],
  ["教室在哪裡，我不想借書",["/map"]],
  ["Where are the classrooms, don't borrow a book",["/map"]],
  ["我不打算續借，請顯示課表",["/timetable"]],
  ["I don't plan to return a book; show my calendar",["/calendar"]],
  ["我不想要借書以及還書",[]],
  ["I don't have to borrow a book and renew my books",[]],
  ["我不打算借書，但是我要還書",["/library"]],
  ["I don't plan to renew my books but return a book",["/library"]],
  ["教室在哪裡，我不打算續借，行事曆",["/map","/calendar"]],
  ["Where are the classrooms, I don't plan to renew my books; show my calendar",["/map","/calendar"]],
])('respects library negation, correction and independent service requests: %s', (phrase, expected) => {
  expect(getMobileQuickActions(phrase).map(action => action.destination)).toEqual(expected);
});
