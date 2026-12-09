// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const nthuResponse = () => Response.json([{
  科號: '11510CS  772000', 課程中文名稱: '資料庫系統', 課程英文名稱: 'Database Systems',
  學分數: '3', 授課教師: '教師甲', 教室與上課時間: '教室甲\tW3W4', 停開註記: '',
}]);
const ncnuResponse = () => new Response([
  '學期,課號,班別,中文課名,開課系所,開課教師,地點,時間,學分數',
  '1151,001,0,普通心理學,心理系,教師乙,教室乙,3bcd,3',
].join('\n'), { headers: { 'Content-Type': 'text/csv' } });

async function providers() {
  const [{ searchNthuCourseCatalog }, { searchNcnuCourseCatalog }] = await Promise.all([
    import('./nthuCourseCatalog'), import('./ncnuCourseCatalog'),
  ]);
  return { nthu: searchNthuCourseCatalog, ncnu: searchNcnuCourseCatalog };
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('coalesces each school independently and keeps a failed source from affecting the other cache', async () => {
  const pendingNthu = Promise.withResolvers<Response>();
  const pendingNcnu = Promise.withResolvers<Response>();
  const fetchSource = vi.fn((url: string) => url.endsWith('.json') ? pendingNthu.promise : pendingNcnu.promise);
  vi.stubGlobal('fetch', fetchSource);
  const search = await providers();
  const nthu = Promise.allSettled([search.nthu('database'), search.nthu('11510CS772000')]);
  const ncnu = Promise.all([search.ncnu('心理'), search.ncnu('教師乙')]);
  expect(fetchSource).toHaveBeenCalledTimes(2);

  pendingNthu.reject(new Error('nthu offline'));
  pendingNcnu.resolve(ncnuResponse());
  expect(await nthu).toEqual([
    { status: 'rejected', reason: new Error('nthu offline') },
    { status: 'rejected', reason: new Error('nthu offline') },
  ]);
  for (const result of await ncnu) expect(result).toMatchObject({
    schoolId: 'ncnu', courses: [{ code: '001', title: '普通心理學' }], fetchedAt: '1970-01-01T00:00:00.000Z',
  });

  vi.setSystemTime(14_999);
  await expect(search.nthu('')).rejects.toThrow('nthu offline');
  await expect(search.ncnu('')).resolves.toMatchObject({ schoolId: 'ncnu', courses: [{ code: '001' }] });
  expect(fetchSource).toHaveBeenCalledTimes(2);

  fetchSource.mockImplementation(async () => nthuResponse());
  vi.setSystemTime(15_000);
  await expect(search.nthu('database')).resolves.toMatchObject({ schoolId: 'nthu', courses: [{ code: '11510CS  772000' }] });
  await expect(search.ncnu('')).resolves.toMatchObject({ schoolId: 'ncnu', courses: [{ code: '001' }] });
  expect(fetchSource).toHaveBeenCalledTimes(3);
});

it.each(['nthu', 'ncnu'] as const)('does not shorten the newer %s snapshot when an older refresh fails late', async schoolId => {
  const stale = Promise.withResolvers<Response>();
  const response = schoolId === 'nthu' ? nthuResponse : ncnuResponse;
  const fetchSource = vi.fn().mockReturnValueOnce(stale.promise).mockImplementation(async () => response());
  vi.stubGlobal('fetch', fetchSource);
  const search = (await providers())[schoolId];
  const first = expect(search('')).rejects.toThrow('old refresh failed');

  // Expiry starts with the read, even while that read is still pending.
  vi.setSystemTime(15 * 60_000);
  await expect(search('')).resolves.toMatchObject({ schoolId });
  expect(fetchSource).toHaveBeenCalledTimes(2);
  stale.reject(new Error('old refresh failed'));
  await first;

  vi.setSystemTime(15 * 60_000 + 16_000);
  await expect(search('')).resolves.toMatchObject({ schoolId, fetchedAt: '1970-01-01T00:15:00.000Z' });
  expect(fetchSource).toHaveBeenCalledTimes(2);
});
