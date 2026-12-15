import { expect, it } from 'vitest';
import { ACADEMIC_LMS_SECTIONS, ACADEMIC_SECTIONS } from './academicSections';
import { ONLINE_ORDERING_OFF_TEXT } from './onlineOrdering';
import {
  CAMPUS_SERVICES,
  directoryCampusServices,
  directoryServiceStatus,
  serviceAccessConditions,
  flattenCampusServices,
  presentCampusService,
  readCampusServiceFilters,
  searchCampusServices,
  secondaryCampusServices,
  serviceAccessLabel,
  visibleCampusServices,
  writeCampusServiceFilters,
} from './campusServices';

it.each([
  ['作業', '/classroom?workspace=tasks&task=all'],
  ['課表', '/timetable'],
  ['請假', '/leave'],
  ['設定', '/settings'],
  ['圖書館', '/library'],
  ['  ＴｒｏｎＣｌａｓｓ 點名  ', '/tronclass?tab=attendance'],
])('puts the named destination first for %s', (query, href) => {
  expect(searchCampusServices(query, 'all', false, true)[0]?.href).toBe(href);
});

it('keeps keyword matches available after the exact assignment result', () => {
  const matches = searchCampusServices('作業');
  expect(matches[0]?.href).toBe('/classroom?workspace=tasks&task=all');
  expect(matches.some((service) => service.href === '/classroom')).toBe(true);
  expect(matches.some((service) => service.href === '/grades?tab=feedback')).toBe(true);
  expect(searchCampusServices('作業', 'campus')).toEqual([]);
});

it('keeps announcements and bus, and shows ordering-off copy for /food as a note', () => {
  const services = searchCampusServices('');
  expect(services.some((service) => service.href === '/bus' && service.name === '公車')).toBe(true);
  expect(services.some((service) => service.href === '/announcements' && service.name === '公告')).toBe(true);
  expect(
    services.some((service) => service.href === '/school-info' && service.name === '學校資訊'),
  ).toBe(true);
  const food = services.find((service) => service.href === '/food');
  expect(food?.name).toBe('點餐與取餐');
  expect(food?.text).toBe(ONLINE_ORDERING_OFF_TEXT);
  expect(food?.note).toBe(ONLINE_ORDERING_OFF_TEXT);
  expect(food?.text).not.toContain('選餐點');
});

it('lists lost-found as public: the school notice needs no sign-in, posting does', () => {
  const lostFound = CAMPUS_SERVICES.find((service) => service.href === '/lost-found');
  expect(lostFound?.access).toBe('public');
  // 搜尋仍可用「Google」找到這個服務。
  expect(lostFound?.keywords).toContain('Google');
  expect(directoryServiceStatus(lostFound!)).toEqual({
    access: '可直接瀏覽',
    notes: ['查看學校失物招領，登入後刊登與管理'],
  });
  expect(serviceAccessConditions(lostFound!)).toEqual([]);
});

it('keeps public career browsable and food ordering-off plus nuni account together', () => {
  const career = CAMPUS_SERVICES.find((service) => service.href === '/career');
  expect(directoryServiceStatus(career!)).toEqual({ access: '可直接瀏覽', notes: [] });
  expect(serviceAccessConditions(career!)).toEqual([]);
  const food = presentCampusService(CAMPUS_SERVICES.find((service) => service.href === '/food')!);
  expect(directoryServiceStatus(food)).toEqual({
    access: 'nuni 帳號',
    notes: [ONLINE_ORDERING_OFF_TEXT],
  });
  expect(serviceAccessConditions(food)).toEqual([ONLINE_ORDERING_OFF_TEXT, 'nuni 帳號']);
});

it('opens the coursework overview publicly while keeping personal nuni services account-bound', () => {
  const coursework = CAMPUS_SERVICES.find((service) => service.href === '/classroom');
  expect(coursework).toMatchObject({ access: 'public', name: '課程與作業' });
  expect(serviceAccessConditions(coursework!)).toEqual([]);
  const feedback = CAMPUS_SERVICES.find((service) => service.href === '/grades?tab=feedback');
  expect(feedback?.access).toBe('platform');
  expect(serviceAccessConditions(feedback!)).toEqual(['nuni 帳號']);
});

it('keeps student identity and the shared school/Google assistant under the account section', () => {
  const card = CAMPUS_SERVICES.find((service) => service.href === '/student-card');
  const assistant = CAMPUS_SERVICES.find((service) => service.href === '/ai-assistant');
  expect(card?.category).toBe('account');
  expect(card?.access).toBe('account');
  expect(assistant?.category).toBe('account');
  expect(assistant?.access).toBe('account');
  expect(serviceAccessLabel(assistant!.access, { loading: false, studentId: false })).toBe('依帳號查看');
});

it.each(['Google', '公開 貼文', '跨校'])(
  'finds public exchange through %s without requiring school sign-in availability',
  (query) => {
    const service = searchCampusServices(query, 'connect').find((entry) => entry.href === '/social');
    expect(service?.access).toBe('platform');
    expect(serviceAccessLabel(service!.access, { loading: false, studentId: false })).toBe('nuni 帳號');
    expect(directoryCampusServices().some((entry) => entry.href === '/social')).toBe(true);
    expect(CAMPUS_SERVICES.find((entry) => entry.href === '/community')?.access).toBe('school');
  },
);

it.each([
  ['午餐訂餐', '/food'],
  ['訂餐', '/food'],
  ['吃飯', '/cafeteria'],
  ['用餐', '/food'],
  ['借書', '/library'],
  ['點名', '/tronclass?tab=attendance'],
])('finds %s through everyday synonyms', (query, href) => {
  expect(searchCampusServices(query, 'all', false, true).some((entry) => entry.href === href)).toBe(true);
});

it.each(['constructor', '__proto__', 'ＣＯＮＳＴＲＵＣＴＯＲ', 'toString'])(
  'searches %s as plain text instead of reading the object prototype',
  (query) => {
    expect(() => searchCampusServices(query, 'all', false, true)).not.toThrow();
    expect(Array.isArray(searchCampusServices(query, 'all', false, true))).toBe(true);
  },
);

it.each(['WOW Class', 'TronClass', 'LMS', '玩課雲'])(
  'finds the school course secondary through %s under 課程與作業',
  (query) => {
    const courseService = searchCampusServices(query).find((service) => service.href === '/school-courses');
    expect(courseService?.name).toBe(ACADEMIC_LMS_SECTIONS[0].label);
    expect(courseService?.access).toBe('public');
    expect(courseService?.category).toBe('study');
  },
);

it('finds the public course entry for 玩課雲課程 only when the workspace is unavailable', () => {
  for (const mode of [false, true, 'tronclass'] as const) {
    for (const connect of [false, true]) {
      const routes = searchCampusServices('玩課雲課程', 'all', mode, connect)
        .map((service) => service.href)
        .filter((href) => href === '/school-courses' || href === '/tronclass');
      expect(routes).toEqual([connect || mode === 'tronclass' ? '/tronclass' : '/school-courses']);
    }
  }
});

it('hides the nuni TronClass workspace from guests and lists it when the connect entry is enabled', () => {
  expect(searchCampusServices('連接 TronClass').some((item) => item.href === '/tronclass')).toBe(
    false,
  );
  expect(flattenCampusServices().some((item) => item.href === '/tronclass')).toBe(false);
  const service = searchCampusServices('連接 TronClass', 'all', false, true).find(
    (item) => item.href === '/tronclass',
  );
  expect(service?.name).toBe('玩課雲課程');
  expect(service?.access).toBe('platform');
  expect(service?.category).toBe('study');
  expect(service?.parentHref).toBe('/classroom');
  const named = searchCampusServices('玩課雲課程', 'all', false, true);
  expect(named.find((item) => item.href === '/tronclass')?.name).toBe('玩課雲課程');
  expect(named.some((item) => item.href === '/school-courses')).toBe(false);
});

it.each(['TronClass 點名', '玩課雲 簽到', '數字點名', '自主簽到'])(
  'finds the direct school attendance entry through %s only when TronClass is enabled',
  (query) => {
    const href = '/tronclass?tab=attendance';
    expect(flattenCampusServices().some((entry) => entry.href === href)).toBe(false);
    expect(searchCampusServices(query, 'all', true, false).some((entry) => entry.href === href)).toBe(false);
    const matches = searchCampusServices(query, 'all', false, true).filter((entry) => entry.href === href);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      name: 'TronClass 點名', access: 'platform', category: 'study', parentHref: '/classroom',
    });
    expect(flattenCampusServices(false, true).some((entry) => entry.href === '/classroom')).toBe(true);
    expect(flattenCampusServices(false, true).some((entry) => entry.href === '/tronclass')).toBe(true);
  },
);
it('replaces the read-only homework surface with the bound workspace in tronclass mode', () => {
  const service = searchCampusServices('玩課雲課程', 'all', 'tronclass').find(
    (item) => item.href === '/tronclass',
  );
  expect(service?.name).toBe('玩課雲課程');
  expect(flattenCampusServices('tronclass').some((item) => item.href === '/school-lms')).toBe(false);
  expect(flattenCampusServices('tronclass', true).filter((item) => item.href === '/tronclass')).toHaveLength(1);
});

it('lists the read-only homework surface as a searchable secondary', () => {
  const service = searchCampusServices('玩課雲作業', 'all', true).find((item) => item.href === '/school-lms');
  expect(service?.name).toBe(ACADEMIC_LMS_SECTIONS[1].label);
  expect(service?.access).toBe('public');
});

it.each(['總機', '地址', '聯絡'])('finds school contact information through %s', (query) => {
  const services = searchCampusServices(query);
  expect(services.some((service) => service.href === '/school-info')).toBe(true);
});

it.each(['職涯', '實習', '校內工讀', '徵才', 'career'])(
  'finds the public career workspace through %s instead of a school-info detour',
  (query) => {
    const services = searchCampusServices(query, 'campus');
    expect(services.find((service) => service.href === '/career')).toMatchObject({
      name: '職涯',
      access: 'public',
      category: 'campus',
    });
    expect(services.filter((service) => service.href === '/career')).toHaveLength(1);
    expect(services.some((service) => service.href === '/school-info')).toBe(false);
  },
);

it('exposes a separate public campus-events entry beside clubs', () => {
  const events = searchCampusServices('講座').find((service) => service.href === '/events');
  expect(events?.name).toBe('校園活動');
  expect(events?.access).toBe('public');
  expect(searchCampusServices('社團').some((service) => service.href === '/clubs')).toBe(true);
  expect(searchCampusServices('社團').some((service) => service.href === '/events')).toBe(false);
});

it('does not rewrite non-food services when ordering is off', () => {
  expect(presentCampusService({ href: '/bus', text: '查詢路線與站牌' }).text).toBe('查詢路線與站牌');
  expect(presentCampusService({ href: '/food', text: '選餐點、查訂單、出示取餐憑證' })).toEqual({
    href: '/food',
    text: ONLINE_ORDERING_OFF_TEXT,
    note: ONLINE_ORDERING_OFF_TEXT,
  });
});

it('lists the local dormitory workspace without implying an official application', () => {
  const dorm = CAMPUS_SERVICES.find((service) => service.href === '/dormitory');
  expect(dorm?.access).toBe('device');
  expect(dorm?.text).toContain('宿舍備忘');
  expect(dorm?.text).not.toMatch(/單號|已送出給學校|查詢進度/);
  expect(searchCampusServices('報修').some((service) => service.href === '/dormitory')).toBe(true);
});

it('offers school-account leave workflows without presenting them as official leave submission', () => {
  const student = CAMPUS_SERVICES.find((service) => service.href === '/leave');
  const teacher = CAMPUS_SERVICES.find((service) => service.href === '/leave/review');
  expect(student?.access).toBe('school');
  expect(teacher?.access).toBe('school');
  expect(student?.text).toContain('站內核閱');
  expect(searchCampusServices('請假').map((service) => service.href)).toContain('/leave');
  expect(searchCampusServices('核閱').map((service) => service.href)).toContain('/leave/review');
  expect(student?.text).not.toContain('正式');
});

it('routes semester-grade search to school records and feedback to the secondary grade entry', () => {
  expect(searchCampusServices('學期成績').some((service) => service.href === '/grades?tab=semester')).toBe(true);
  expect(
    searchCampusServices('成績回饋').some((service) => service.href === '/grades?tab=feedback'),
  ).toBe(true);
  expect(CAMPUS_SERVICES.some((service) => service.href === '/grades?tab=feedback')).toBe(true);
});

it('hides readonly homework from service searches by default', () => {
  expect(flattenCampusServices().some((item) => item.href === '/school-lms')).toBe(false);
  expect(searchCampusServices('玩課雲作業')).toEqual([]);
  expect(searchCampusServices('玩課雲作業', 'all', true).some((item) => item.href === '/school-lms')).toBe(
    true,
  );
});

it('merges course-work aliases under one directory primary with shared academic labels', () => {
  const directory = directoryCampusServices();
  const courseWork = directory.find((service) => service.href === '/classroom');
  expect(courseWork?.name).toBe(ACADEMIC_SECTIONS[1].label);
  expect(directory.some((service) => service.href === '/school-courses')).toBe(false);
  expect(directory.some((service) => service.href === '/groups')).toBe(false);
  expect(searchCampusServices('').some((service) => service.href === '/classroom')).toBe(true);
  expect(searchCampusServices('').some((service) => service.href === '/groups')).toBe(false);
  expect(searchCampusServices('課程與群組').some((service) => service.href === '/groups')).toBe(true);
  expect(
    CAMPUS_SERVICES.filter((service) => 'parentHref' in service && service.parentHref === '/classroom').map(
      (service) => service.href,
    ),
  ).toEqual(['/classroom?workspace=tasks&task=all', '/tronclass', '/tronclass?tab=attendance', '/classroom/material-bookmarks', '/school-courses', '/school-lms', '/groups']);
});

it('merges cafeteria under the food primary while keeping both reachable', () => {
  expect(searchCampusServices('').some((service) => service.href === '/cafeteria')).toBe(false);
  expect(searchCampusServices('餐廳').some((service) => service.href === '/cafeteria')).toBe(true);
  expect(visibleCampusServices().some((service) => service.href === '/cafeteria')).toBe(true);
  expect(visibleCampusServices().some((service) => service.href === '/food')).toBe(true);
});

it('keeps academic vocabulary aligned across directory primaries', () => {
  const byHref = new Map(flattenCampusServices(true).map((service) => [service.href, service.name]));
  expect(byHref.get('/timetable')).toBe(ACADEMIC_SECTIONS[0].label);
  expect(byHref.get('/classroom')).toBe(ACADEMIC_SECTIONS[1].label);
  expect(byHref.get('/grades?tab=semester')).toBe(ACADEMIC_SECTIONS[2].label);
  expect(byHref.get('/credit-planner')).toBe(ACADEMIC_SECTIONS[3].label);
  expect(byHref.get('/calendar')).toBe(ACADEMIC_SECTIONS[4].label);
  expect(byHref.get('/school-courses')).toBe('校方課程');
  expect(byHref.get('/school-lms')).toBe('校方作業與教材');
  expect(byHref.get('/grades?tab=feedback')).toBe('成績回饋');
});

it('reads and writes directory query filters without keeping an unknown category', () => {
  const params = new URLSearchParams('q=借書&category=missing&session=old');
  expect(readCampusServiceFilters(params)).toEqual({ query: '借書', category: 'all' });
  writeCampusServiceFilters(params, '借書', 'campus');
  expect(params.get('q')).toBe('借書');
  expect(params.get('category')).toBe('campus');
  expect(params.get('session')).toBe('old');
});

it('exposes merchant and leave entries in the flattened catalog for intent lookup', () => {
  const hrefs = visibleCampusServices().map((service) => service.href);
  expect(hrefs).toContain('/merchant/start');
  expect(hrefs).toContain('/leave');
  expect(hrefs).toContain('/classroom');
  expect(CAMPUS_SERVICES.some((service) => service.href === '/classroom')).toBe(true);
});

it('keeps merchant application and real location links under the public opening guide', () => {
  const parent = directoryCampusServices().find((service) => service.href === '/merchant/start');
  expect(parent).toMatchObject({ name: '在 nuni 開店', access: 'public' });
  expect(
    secondaryCampusServices('/merchant/start').map(({ name, href, parentHref }) => ({
      name,
      href,
      parentHref,
    })),
  ).toEqual([
    { name: '店家申請', href: '/merchant/apply', parentHref: '/merchant/start' },
    {
      name: '門市工作區',
      href: '/merchant/workspace?view=locations',
      parentHref: '/merchant/start',
    },
  ]);
});

it('finds the student card by its everyday names', () => {
  for (const term of ['學生證', '數位證件', 'student id']) {
    expect(searchCampusServices(term).some((service) => service.href === '/student-card')).toBe(true);
  }
  expect(directoryCampusServices().some((service) => service.href === '/student-card')).toBe(true);
});

it.each(['職涯', '實習', '工讀'])('finds the existing career workspace through %s', (query) => {
  expect(searchCampusServices(query).some((service) => service.href === '/career')).toBe(true);
});

it('finds the ordering entry by lunch synonyms', () => {
  for (const query of ['午餐', '訂餐', '學餐', '吃飯']) {
    const hrefs = searchCampusServices(query).map((service) => service.href);
    expect(hrefs, query).toContain('/food');
  }
});

it('keeps role-only work out of the default directory but findable by search', () => {
  const directory = directoryCampusServices().map((service) => service.href);
  for (const href of ['/leave/review', '/teacher', '/teacher/appeals', '/admin', '/school/admin']) {
    expect(directory).not.toContain(href);
  }
  expect(searchCampusServices('核閱').map((service) => service.href)).toContain('/leave/review');
  expect(searchCampusServices('管理員').map((service) => service.href)).toContain('/admin');
  // Student-facing counterparts stay in the directory.
  expect(directory).toContain('/leave');
  expect(directory).toContain('/appeals');
});

it('ranks the appeals desk ahead of the general teaching workspace', () => {
  expect(searchCampusServices('課務申訴審核')[0]).toMatchObject({
    name: '課務申訴審核',
    href: '/teacher/appeals',
    audience: 'teacher',
  });
  expect(searchCampusServices('老師工作台')[0]).toMatchObject({
    name: '授課工作台',
    href: '/teacher',
    audience: 'teacher',
  });
});
