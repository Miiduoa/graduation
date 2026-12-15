import { describe, expect, it } from 'vitest';
import { getQuickCampusActions, resolveCampusActions } from './quickCampusActions';
import { CAMPUS_SERVICES } from './campusServices';
import { CAMPUS_QUICK_DESTINATIONS } from '@campus/shared/src/campusIntent';
import { primaryNavigationSection } from './primaryNavigation';

describe('natural-language campus shortcuts', () => {
  it.each([
    ['今天要上什麼課？', '/timetable'],
    ['幫我交作業', '/classroom'],
    ['我要借書', '/library'],
    ['圖書館怎麼走', '/map'],
    ['我想查公車的到站時間', '/bus'],
    ['宿舍洗衣機報修', '/dormitory'],
    ['要看學期成績', '/grades?tab=semester'],
    ['開啟成績單', '/grades?tab=semester'],
    ['開啟我的成績', '/grades?tab=semester'],
    ['開啟成績回饋', '/grades?tab=feedback'],
    ['找附近的餐廳菜單', '/cafeteria'],
  ])('matches a spoken goal without inventing a service: %s', (utterance, href) => {
    expect(getQuickCampusActions(utterance)[0]?.href).toBe(href);
  });

  it('uses the Google account condition when opening orders in the platform food workspace', () => {
    expect(getQuickCampusActions('開啟我的訂單', false, 'platform')[0]).toMatchObject({
      href: '/food', access: 'platform', serviceId: 'orders',
    });
  });

  it('only returns existing service destinations and never a write operation', () => {
    const results = getQuickCampusActions('想先看課表再交作業');
    expect(results.map((result) => result.href)).toEqual(['/classroom', '/timetable']);
    expect(results.every((result) => result.href.startsWith('/'))).toBe(true);
  });

  it('does not guess for open-ended questions or empty speech', () => {
    expect(getQuickCampusActions('我最近好煩')).toEqual([]);
    expect(getQuickCampusActions('   ')).toEqual([]);
  });
});

it('keeps 34 navigable voice shortcuts inside the expanded service catalog', () => {
  const serviceRoutes = CAMPUS_SERVICES.map(row => row.href);
  const serviceSet = new Set(serviceRoutes);
  const shortcutSet = new Set<string>(
    CAMPUS_QUICK_DESTINATIONS.map((href) =>
      href === '/grades'
        ? '/grades?tab=semester'
        : href === '/merchant'
          ? '/merchant/start'
          : href === '/dms' || href === '/messages'
            ? `${href}?inbox=school`
            : href,
    ),
  );

  expect(serviceRoutes.length).toBe(serviceSet.size);
  expect(shortcutSet.size).toBe(CAMPUS_QUICK_DESTINATIONS.length);
  expect(CAMPUS_QUICK_DESTINATIONS).toHaveLength(34);
  expect([...shortcutSet].every(href => serviceSet.has(href))).toBe(true);

  // These entries are outside the legacy destination suggestion list of 34.
  // Explicit service-open requests are covered separately by assistantServices;
  // publishing a directory entry does not authorize a mutation through speech.
  // 作業 in the catalog is the classroom task workspace; saved /assignments URLs stay live.
  expect(serviceRoutes.filter(href => !shortcutSet.has(href)).sort()).toEqual([
    '/account-deletion/status',
    '/career',
    '/classroom/material-bookmarks',
    '/classroom?workspace=tasks&task=all',
    '/cookies',
    '/dms?inbox=platform',
    '/leave',
    '/leave/review',
    '/merchant/apply',
    '/merchant/workspace?view=locations',
    '/messages?inbox=platform',
    '/orders',
    '/privacy/manage',
    '/privacy/requests',
    '/requests',
    '/school-lms',
    '/school/admin',
    '/social',
    '/staff/dorm',
    '/student-card',
    '/teacher/appeals',
    '/tronclass',
    '/tronclass?tab=attendance',
    '/unsubscribe',
  ]);
  expect(serviceSet.has('/classroom?workspace=tasks&task=all')).toBe(true);
  expect(serviceSet.has('/assignments')).toBe(false);
  expect(primaryNavigationSection('/assignments')).toBe('study');
  expect(getQuickCampusActions('開啟作業')[0]).toMatchObject({
    href: '/classroom?workspace=tasks&task=all',
    serviceId: 'assignments',
    name: '作業',
  });
});

it.each(['school', 'platform'] as const)(
  'keeps merchant discovery and explicit operating-workspace requests available for a %s account',
  (audience) => {
    expect(resolveCampusActions(['/merchant'], false, false, audience)).toEqual([
      expect.objectContaining({ href: '/merchant/start', destination: '/merchant', access: 'public' }),
    ]);
    expect(getQuickCampusActions('我想了解商家進駐', false, audience)).toEqual([
      expect.objectContaining({ href: '/merchant/start', destination: '/merchant', access: 'public' }),
    ]);
    expect(getQuickCampusActions('打開在 nuni 開店', false, audience)).toEqual([
      expect.objectContaining({ href: '/merchant/start', serviceId: 'merchant-start', access: 'public' }),
    ]);
    expect(getQuickCampusActions('打開店家合作', false, audience)).toEqual([
      expect.objectContaining({ href: '/merchant/start', serviceId: 'merchant-start', access: 'public' }),
    ]);
    expect(getQuickCampusActions('打開店家工作區', false, audience)).toEqual([
      expect.objectContaining({ href: '/merchant/workspace?view=locations', serviceId: 'merchant', access: 'platform' }),
    ]);
    expect(getQuickCampusActions('打開門市工作區', false, audience)).toEqual([
      expect.objectContaining({ href: '/merchant/workspace?view=locations', serviceId: 'merchant-workspace', access: 'platform' }),
    ]);
  },
);

it.each(['school', 'platform'] as const)(
  'keeps legacy merchant discovery public and deduplicated for the %s audience',
  (audience) => {
    expect(resolveCampusActions(['/merchant', '/merchant'], false, false, audience)).toEqual([
      expect.objectContaining({
        href: '/merchant/start',
        destination: '/merchant',
        name: '在 nuni 開店',
        access: 'public',
      }),
    ]);
  },
);

it.each(['門市管理', '門市管理？', '商家後台', '店家後台'])(
  'keeps a legacy spoken merchant operations request out of the opening guide: %s',
  (utterance) => {
    expect(getQuickCampusActions(utterance, false, 'platform')).toEqual([
      expect.objectContaining({
        href: '/merchant/workspace?view=locations',
        destination: '/merchant/workspace?view=locations',
        serviceId: 'merchant',
        access: 'platform',
      }),
    ]);
  },
);

it.each([
  ['打開店家後台', 'merchant', '/merchant/workspace?view=locations', 'platform'],
  ['打開商家後台', 'merchant', '/merchant/workspace?view=locations', 'platform'],
  ['開啟門市管理', 'merchant', '/merchant/workspace?view=locations', 'platform'],
  ['開啟門市工作區', 'merchant-workspace', '/merchant/workspace?view=locations', 'platform'],
])('opens merchant operations for the explicit request %s', (utterance, serviceId, href, access) => {
  expect(getQuickCampusActions(utterance, false, 'platform')).toEqual([
    expect.objectContaining({ href, serviceId, access }),
  ]);
});

it.each(['打開開店頁', '開啟開店流程'])(
  'opens the public onboarding guide separately from merchant operations: %s',
  (utterance) => {
    expect(getQuickCampusActions(utterance, false, 'platform')).toEqual([
      expect.objectContaining({ href: '/merchant/start', serviceId: 'merchant-start', access: 'public' }),
    ]);
  },
);

it.each([
  ['打開授課工作台', 'teacher-workspace', '/teacher'],
  ['打開課務申訴審核', 'teacher', '/teacher/appeals'],
])('opens the exact school workspace for %s', (utterance, serviceId, href) => {
  expect(getQuickCampusActions(utterance)).toEqual([
    expect.objectContaining({ href, serviceId, access: 'school' }),
  ]);
});

it.each(['school', 'platform'] as const)(
  'opens the career service from an explicit request for a %s account',
  (audience) => {
    expect(getQuickCampusActions('開啟職涯', false, audience)).toEqual([
      expect.objectContaining({ href: '/career', destination: '/career', serviceId: 'career', access: 'public' }),
    ]);
  },
);

it.each([
  '打開 WOW Class',
  '查看 TronClass',
  '我要看玩課雲',
  'ＷＯＷ Ｃｌａｓｓ 的課程',
  'open wowclass',
  '進入 Tron Class',
])('opens the school course service for an explicit platform name: %s', (utterance) => {
  expect(getQuickCampusActions(utterance)).toEqual([
    expect.objectContaining({ href: '/school-courses', name: '校方課程', access: 'public' }),
  ]);
});

it('opens the nuni workspace when the catalog name 玩課雲課程 is requested', () => {
  expect(getQuickCampusActions('打開玩課雲課程', false, 'school', true)).toEqual([
    expect.objectContaining({ href: '/tronclass', name: '玩課雲課程', serviceId: 'tronclass' }),
  ]);
  expect(getQuickCampusActions('打開玩課雲課程')).toEqual([]);
});

it.each([
  '打開 WOW Class',
  '查看 TronClass',
  '我要看玩課雲',
])('opens the bound workspace for an explicit platform name in tronclass mode: %s', (utterance) => {
  expect(getQuickCampusActions(utterance, 'tronclass')[0]).toMatchObject({
    href: '/tronclass',
    name: '玩課雲課程',
  });
});

it('prioritizes a named school platform while preserving generic course suggestions', () => {
  expect(getQuickCampusActions('TronClass 上的作業').map((action) => action.href)).toEqual([
    '/school-courses', '/classroom',
  ]);
  expect(getQuickCampusActions('今天要上什麼課？').map((action) => action.href)).toEqual(['/timetable']);
  expect(getQuickCampusActions('我要看課堂教材').map((action) => action.href)).toEqual(['/classroom']);
});

it.each(['我的課堂', '課程', 'classroom', 'wow classical music', 'tronclassroom'])('does not infer WOW Class from a generic or partial name: %s', (utterance) => {
  expect(getQuickCampusActions(utterance).map((action) => action.href)).not.toContain('/school-courses');
});

it.each([
  ['匯入課表', '/import'],
  ['課程申訴單', '/appeals'],
  ['老師工作台', '/teacher'],
  ['我的課程群組', '/groups'],
  ['我的取餐訂單', '/food'],
  ['校園社群', '/community'],
  ['查看私訊', '/dms?inbox=school'],
  ['學校資格驗證', '/classroom/account'],
  ['刪除帳號', '/account-deletion'],
])('matches the existing service directory for %s', (utterance, expected) => {
  expect(getQuickCampusActions(utterance).map(row => row.href)).toContain(expected);
});

// Match the same public and study journeys as the native app.
it.each([
  [
    "Where is the library?",
    "/map"
  ],
  [
    "Where is the bus stop?",
    "/bus"
  ],
  [
    "library catalog",
    "/library"
  ],
  [
    "class schedule",
    "/timetable"
  ],
  [
    "homework deadline",
    "/classroom"
  ],
  [
    "cafeteria menu",
    "/cafeteria"
  ],
  [
    "campus events",
    "/events"
  ],
  [
    "lost and found",
    "/lost-found"
  ],
  [
    "ＢＵＳ arrival",
    "/bus"
  ]
])('finds the same bilingual service for %s', (phrase, href) => {
  expect(getQuickCampusActions(phrase)[0]?.href).toBe(href);
});

it.each(['business plan', 'busyness', 'libraryish', 'where is my wallet'])('does not guess from a partial word or ungrounded location (%s)', phrase => {
  expect(getQuickCampusActions(phrase)).toEqual([]);
});

it.each([
  [
    "class   schedule",
    "/timetable"
  ],
  [
    "Where’s the library?",
    "/map"
  ],
  [
    "campus\t events",
    "/events"
  ],
  [
    "quiz",
    "/classroom"
  ],
  [
    "quizzes",
    "/classroom"
  ]
])('normalizes spoken and pasted search text %s', (phrase, href) => {
  expect(getQuickCampusActions(phrase)[0]?.href).toBe(href);
});

it.each([
  ['Where can I find the library?', '/map'],
  ['Where are the classrooms?', '/map'],
  ['Where can I find the campus buildings?', '/map'],
  ['Where are the libraries?', '/map'],
  ['lost-and-found', '/lost-found'],
  ['lost&found', '/lost-found'],
  ['Where can I find a bus stop?', '/bus'],
])('resolves natural location and directory wording: %s', (phrase, href) => {
  expect(getQuickCampusActions(phrase)[0]?.href).toBe(href);
});

it.each(['where are my keys', 'where can i find my wallet', 'lostandfoundry'])(
  'does not invent a service for an unrelated request: %s',
  phrase => {
    expect(getQuickCampusActions(phrase)).toEqual([]);
  },
);

it.each([
  ['Where can I find the library catalog?', '/library'],
  ['Where is the library catalogue?', '/library'],
  ['Where’s the library catalog?', '/library'],
  ['Where can I find the library   catalog?', '/library'],
  ['Where can I find the library?', '/map'],
  ['Where can I find the library cataloging department?', '/map'],
])('distinguishes online library resources from physical navigation: %s', (phrase, href) => {
  expect(getQuickCampusActions(phrase).map(action => action.href)).toEqual([href]);
});

it.each([
  ['Directions to the library to use the library catalog', '/map'],
  ['Where can I find the library catalog and classrooms?', '/map'],
  ['Where can I find the library catalogue and bus stop?', '/bus'],
])('keeps both the physical route and catalog for an explicit mixed request: %s', (phrase, first) => {
  expect(getQuickCampusActions(phrase).map(action => action.href)).toEqual([first, '/library']);
});

it.each([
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
  expect(getQuickCampusActions(phrase).map(action => action.href)).toEqual(expected);
});

it.each([
  ["作業在哪裡交？",["/classroom"]],
  ["作業在哪裡可以上傳？",["/classroom"]],
  ["教材在哪裡下載？",["/classroom"]],
  ["課表在哪裡看？",["/timetable"]],
  ["成績在哪裡查詢？",["/grades?tab=semester"]],
  ["行事曆在哪裡查看？",["/calendar"]],
  ["公告在哪裡看？",["/announcements"]],
  ["通知在哪裡看？",["/messages?inbox=school"]],
  ["課表在哪裡看？教室怎麼走？",["/map","/timetable"]],
  ["作業在哪裡交？圖書館在哪裡？",["/map","/classroom"]],
  ["作業在哪一間教室交？",["/map","/classroom"]],
  ["課表在哪裡看？館藏查詢在哪裡？",["/timetable","/library"]],
  ["課表在哪裡看？公車站在哪裡？",["/bus","/timetable"]],
  ["課表在哪裡看？作業在哪裡交？成績在哪裡查？",["/classroom","/timetable","/grades?tab=semester"]],
  ["作業在哪裡交給老師？",["/map","/classroom"]],
  ["教材在哪一層領取？",["/map","/classroom"]],
])('routes digital coursework and service access without losing physical destinations: %s', (phrase, expected) => {
  expect(getQuickCampusActions(phrase).map(action => action.href)).toEqual(expected);
});


it.each([
  ["圖書館怎麼走？公車何時到？", ["/map","/bus"]],
  ["公車何時到？教室在哪裡？", ["/map","/bus"]],
  ["Where is the library? Bus arrival", ["/map","/bus"]],
  ["Bus arrival; where are the classrooms?", ["/map","/bus"]],
  ["課表在哪裡看？教室怎麼走？公車何時到？", ["/map","/bus","/timetable"]],
  ["Where is my wallet? Bus arrival", ["/bus"]],
  ["錢包在哪裡？公車何時到？", ["/bus"]],
  ["公車站在哪裡？", ["/bus"]],
])('preserves independent campus wayfinding and transit requests: %s', (phrase, expected) => {
  expect(getQuickCampusActions(phrase).map(action => action.href)).toEqual(expected);
});


it.each([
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
  expect(getQuickCampusActions(phrase).map(action => action.href)).toEqual(expected);
});

it.each([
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
  expect(getQuickCampusActions(phrase).map(action => action.href)).toEqual(expected);
});

it.each(['school', 'platform'] as const)('resolves legacy inbox destinations to the %s account without dropping the shortcut', (audience) => {
  for (const [phrase, route] of [['查看私訊', '/dms'], ['通知在哪裡看？', '/messages']]) {
    const actions = getQuickCampusActions(phrase, false, audience);
    expect(actions.map((action) => action.href)).toContain(`${route}?inbox=${audience}`);
    expect(actions.find((action) => action.href === `${route}?inbox=${audience}`)?.access).toBe(audience);
  }
});
