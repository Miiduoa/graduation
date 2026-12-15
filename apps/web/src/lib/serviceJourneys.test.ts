import { afterEach, expect, it, vi } from 'vitest';
import { directoryCampusServices, presentCampusService } from './campusServices';
import {
  journeyServices,
  readJourneyFilters,
  serviceJourneyGroup,
  writeJourneyFilters,
} from './serviceJourneys';

afterEach(() => vi.unstubAllEnvs());

it('分類目錄涵蓋 catalog 中所有主要生活與交流入口，沒有第二份名稱或存取設定', () => {
  for (const [journey, category] of [
    ['life', 'campus'],
    ['connect', 'connect'],
  ] as const) {
    const expected = directoryCampusServices()
      .filter((service) => service.category === category)
      .map(presentCampusService);
    expect(journeyServices(journey, { query: '', group: 'all' })).toEqual(expected);
  }
});

it('餐廳與 App 訂單共用飲食分類，但未開放的訂單不會被搜尋挖出', () => {
  expect(
    journeyServices('life', { query: '餐廳', group: 'daily' }).some(
      (service) => service.href === '/cafeteria',
    ),
  ).toBe(true);
  expect(journeyServices('life', { query: '訂單紀錄', group: 'all' })).toEqual([]);
  vi.stubEnv('NEXT_PUBLIC_ONLINE_ORDERING', 'true');
  const orders = journeyServices('life', { query: '訂單紀錄', group: 'daily' });
  expect(orders).toHaveLength(1);
  expect(orders[0].href).toBe('/orders');
  expect(serviceJourneyGroup('life', orders[0])).toBe('daily');
});

it('不把資訊需求與私人訊息混成一個入口', () => {
  const people = journeyServices('connect', { query: '', group: 'people' }).map(
    (service) => service.href,
  );
  const updates = journeyServices('connect', { query: '', group: 'updates' }).map(
    (service) => service.href,
  );
  expect(people).toEqual(['/dms?inbox=school', '/friends', '/dms?inbox=platform']);
  expect(updates).toEqual(['/announcements', '/messages?inbox=school']);
});

it('返回參數只接受目前目錄的分類，過長搜尋有上限', () => {
  expect(readJourneyFilters(new URLSearchParams('q=公車&group=travel'), 'life')).toEqual({
    query: '公車',
    group: 'travel',
  });
  expect(readJourneyFilters(new URLSearchParams('q=公車&group=travel'), 'connect')).toEqual({
    query: '公車',
    group: 'all',
  });
  expect(readJourneyFilters(new URLSearchParams('q=hello%00world&group=missing'), 'life')).toEqual({
    query: 'helloworld',
    group: 'all',
  });
  expect(
    readJourneyFilters(new URLSearchParams({ q: 'x'.repeat(200) }), 'life').query,
  ).toHaveLength(80);
});

it('修改或清除篩選時保留校園資訊與其它網址狀態', () => {
  const params = new URLSearchParams('campus=nthu&schoolId=nthu&extra=keep');
  writeJourneyFilters(params, { query: '公車', group: 'travel' });
  expect(params.get('campus')).toBe('nthu');
  expect(params.get('q')).toBe('公車');
  writeJourneyFilters(params, { query: '', group: 'all' });
  expect(params.toString()).toBe('campus=nthu&schoolId=nthu&extra=keep');
});

it('免登入目錄保留公開子服務，不帶出需要帳號的父服務與私人訊息', () => {
  const life = journeyServices('life', { query: '', group: 'all', publicOnly: true });
  expect(life.some((service) => service.href === '/cafeteria')).toBe(true);
  expect(life.some((service) => service.href === '/food')).toBe(false);
  expect(life.some((service) => service.href === '/dormitory')).toBe(true);
  expect(life.some((service) => service.href === '/lost-found')).toBe(true);
  expect(life.every((service) => ['public', 'device'].includes(service.access))).toBe(true);
  const connect = journeyServices('connect', { query: '', group: 'all', publicOnly: true });
  expect(connect.some((service) => ['/dms', '/friends', '/messages'].includes(service.href))).toBe(
    false,
  );
  expect(connect.some((service) => service.href === '/announcements')).toBe(true);
});

it('免登入搜尋仍遵守服務開關及指定分類，並可由網址恢復與清除', () => {
  expect(journeyServices('life', { query: '訂單紀錄', group: 'all', publicOnly: true })).toEqual(
    [],
  );
  expect(journeyServices('life', { query: '餐廳', group: 'travel', publicOnly: true })).toEqual([]);
  const params = new URLSearchParams('campus=pu&group=daily&access=public');
  const filters = readJourneyFilters(params, 'life');
  expect(filters).toEqual({ query: '', group: 'daily', publicOnly: true });
  expect(journeyServices('life', filters).map((service) => service.href)).toEqual([
    '/cafeteria',
    '/dormitory',
  ]);
  writeJourneyFilters(params, { query: '', group: 'all' });
  expect(params.toString()).toBe('campus=pu');
});

it('全部服務保留每個已開通的主要服務，並可搜尋角色與隱私子入口', () => {
  expect(journeyServices('all', { query: '', group: 'all' }, true, true)).toEqual(
    directoryCampusServices(true, true).map(presentCampusService),
  );
  for (const [query, href] of [
    ['門市工作區', '/merchant/workspace?view=locations'], ['宿舍管理', '/staff/dorm'],
    ['個人資料申請', '/privacy/requests'], ['校內私訊', '/dms?inbox=school'],
    ['平台私訊', '/dms?inbox=platform'],
  ]) expect(journeyServices('all', { query, group: 'all' }).some((row) => row.href === href)).toBe(true);
  expect(readJourneyFilters(new URLSearchParams('category=account&campus=pu'), 'all')).toEqual({ query: '', group: 'account' });
  const publicRows = journeyServices('all', { query: '', group: 'account', publicOnly: true });
  expect(publicRows.some((row) => row.href === '/privacy/manage')).toBe(true);
  expect(publicRows.every((row) => row.access === 'public' || row.access === 'device')).toBe(true);
});
