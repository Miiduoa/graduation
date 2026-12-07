import { clearTCSession, tcFetchActivities, tcFetchCourseActivities, tcFetchModules } from '../../services/tronClassClient';

jest.mock('../../services/cloudFunctions', () => ({
  getCloudFunctionUrl: jest.fn(), getFirebaseAuthHeaders: jest.fn(async () => ({})),
}));
jest.mock('../../services/secureStorage', () => ({
  secureGetItem: async () => null, secureSetItem: async () => undefined, secureDeleteItem: async () => undefined,
}));
jest.mock('../../services/tronClassDataEnabled', () => ({
  ...jest.requireActual('../../services/tronClassDataEnabled'),
  isTronClassDataFetchEnabled: () => true,
}));

const originalFetch = globalThis.fetch;
const network = jest.fn();
beforeEach(async () => {
  await clearTCSession();
  network.mockReset();
  globalThis.fetch = network;
});
afterEach(() => { globalThis.fetch = originalFetch; });

function respond(types: string[]) {
  network.mockImplementation(async (url: string) => ({
    status: 200, url,
    text: async () => JSON.stringify({ activities: types.map((type, index) => ({
      id: index + 1, title: `來源 ${index + 1}`, type, uploads: [{ id: 100 + index,
        name: '來源附件.pdf', allow_download: false }],
    })) }),
  }));
}

it('keeps verified other activities out of the real legacy material reader while retaining material and unknown source types', async () => {
  respond(['forum', ' FoRuM ', 'discussion', ' DISCUSSION ', 'attendance', 'survey', 'classroom', 'live',
    'homework', 'exam', 'video', 'material', 'web_link', 'new_activity_type']);
  const materials = await tcFetchCourseActivities(10);
  expect(materials.map(row => row.type)).toEqual(['video', 'material', 'web_link', 'new_activity_type']);
  expect(materials.every(row => row.uploads.every(file => file.allow_download === false))).toBe(true);
  expect(network).toHaveBeenCalledTimes(3);
  expect(network.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
});

it('does not relabel a discussion-only legacy response as course material', async () => {
  respond(['forum', 'discussion', ' FORUM ', ' Discussion ']);
  await expect(tcFetchCourseActivities(10)).resolves.toEqual([]);
  expect(network).toHaveBeenCalledTimes(3);
});

it('preserves a source time string and leaves missing or structured optional times unknown', async () => {
  const start = '2026-12-06T01:00:00.000Z';
  network.mockImplementation(async (url: string) => ({ status: 200, url,
    text: async () => JSON.stringify({ activities: [
      { id: 1, title: '影片', type: 'video', start_time: start, end_time: { hidden: true } },
      { id: 2, title: '講義', type: 'material', start_time: null, end_time: null },
      { id: 3, title: '補充文字', type: 'page', start_time: '', end_time: '  ' },
    ] }),
  }));
  await expect(tcFetchCourseActivities(10)).resolves.toMatchObject([
    { id: 1, start_time: start, end_time: null },
    { id: 2, start_time: null, end_time: null },
    { id: 3, start_time: '', end_time: '  ' },
  ]);
});

describe('legacy aggregate readers', () => {
  const reply = (url: string, value: unknown) => ({ status: 200, url, text: async () => JSON.stringify(value) });

  it.each([undefined, null, {}])('reports a malformed module collection as unavailable: %j', modules => {
    network.mockImplementation(async (url: string) => reply(url, { modules }));
    return expect(tcFetchModules(10)).rejects.toThrow('課程章節資料不完整');
  });

  it.each([
    { modules: [], expected: [] },
    { modules: [{ id: 7, name: '第一章', sort: 2, is_hidden: 0, syllabuses: [{ id: 8, name: '第一節' }] }],
      expected: [{ id: 7, course_id: 10, name: '第一章', sort: 2, is_hidden: false, syllabuses: [{ id: 8, name: '第一節' }] }] },
  ])('preserves a genuine empty or populated module collection: %j', async ({ modules, expected }) => {
    network.mockImplementation(async (url: string) => reply(url, { modules }));
    await expect(tcFetchModules(10)).resolves.toEqual(expected);
  });

  it('merges the already-read activity and homework collections without inventing an exam request', async () => {
    network.mockImplementation(async (url: string) => reply(url, url.includes('homework-activities')
      ? { homework_activities: [{ id: 1, title: '重複作業' },
        { id: 2, title: '程式作業', description: '校方作業說明', begin_date: '2026-12-06T01:00:00.000Z' }], pages: 1 }
      : { activities: [{ id: 1, title: '課程影片', type: 'video', description: '校方教材說明' }] }));
    const activities = await tcFetchActivities(10);
    expect(activities.map(row => ({ id: row.id, type: row.type, title: row.title }))).toEqual([
      { id: 1, type: 'video', title: '課程影片' }, { id: 2, type: 'homework', title: '程式作業' },
    ]);
    expect(activities[1]).toMatchObject({ course_id: 10, description: '校方作業說明', start_time: '2026-12-06T01:00:00.000Z',
      score: null, total_score: null });
    expect(network).toHaveBeenCalledTimes(2);
    expect(network.mock.calls.every(([url, options]) => !String(url).includes('/exams') && options.method === 'GET')).toBe(true);
  });

  it('uses confirmed homework membership only when a general activity omits its type', async () => {
    network.mockImplementation(async (url: string) => reply(url, url.includes('homework-activities')
      ? { homework_activities: [{ id: 1, title: '閱讀作業' }, { id: 3, title: '來源未知活動' }], pages: 1 }
      : { activities: [{ id: 1, title: '閱讀作業' }, { id: 2, title: '未分類內容' },
        { id: 3, title: '來源未知活動', type: 'new_activity_type' }] }));
    const activities = await tcFetchActivities(10);
    expect(activities.map(row => ({ id: row.id, type: row.type, title: row.title }))).toEqual([
      { id: 1, type: 'homework', title: '閱讀作業' },
      { id: 2, type: 'material', title: '未分類內容' },
      { id: 3, type: 'new_activity_type', title: '來源未知活動' },
    ]);
    expect(network).toHaveBeenCalledTimes(2);
    expect(network.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
  });

  it('does not interpret missing activity data as an empty source', async () => {
    network.mockImplementation(async (url: string) => reply(url, {}));
    await expect(tcFetchActivities(10)).rejects.toThrow('課程活動資料不完整');
    expect(network).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: 'modules', read: tcFetchModules, payload: { modules: [{ id: 7, name: '上一個帳號章節' }] } },
    { name: 'activities', read: tcFetchActivities, payload: { activities: [{ id: 1, title: '上一個帳號活動', type: 'video' }] } },
    { name: 'materials', read: tcFetchCourseActivities, payload: { activities: [{ id: 1, title: '上一個帳號教材', type: 'video' }] } },
  ])('does not return late $name or start another stage after the existing session generation changes', async ({ read, payload }) => {
    let started!: () => void;
    const dispatched = new Promise<void>(resolve => { started = resolve; });
    let finish!: (value: unknown) => void;
    let dispatchedCount = 0;
    network.mockImplementation((url: string) => {
      if (dispatchedCount++ > 0) return Promise.resolve(reply(url, { activities: [], homework_activities: [], pages: 1 }));
      started();
      return new Promise(resolve => { finish = value => resolve(reply(url, value)); });
    });
    const result = read(10);
    const assertion = expect(result).rejects.toThrow('課程連線已變更');
    await dispatched;
    await clearTCSession();
    finish(payload);
    await assertion;
    expect(network).toHaveBeenCalledTimes(1);
  });

  it('stops homework pagination before the next page after an account change', async () => {
    let started!: () => void;
    const dispatched = new Promise<void>(resolve => { started = resolve; });
    let finish!: () => void;
    let homeworkPages = 0;
    network.mockImplementation((url: string) => {
      if (!url.includes('homework-activities')) return Promise.resolve(reply(url, { activities: [] }));
      if (homeworkPages++ > 0) return Promise.resolve(reply(url, { homework_activities: [], pages: 2 }));
      started();
      return new Promise(resolve => { finish = () => resolve(reply(url, {
        homework_activities: [{ id: 2, title: '上一個帳號作業' }], pages: 2,
      })); });
    });
    const result = tcFetchActivities(10);
    const assertion = expect(result).rejects.toThrow('課程連線已變更');
    await dispatched;
    await clearTCSession();
    finish();
    await assertion;
    expect(network).toHaveBeenCalledTimes(2);
  });
});
