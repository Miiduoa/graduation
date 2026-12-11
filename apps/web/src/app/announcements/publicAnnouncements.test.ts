import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDocsFromServer } from 'firebase/firestore';
import { isFirebaseConfigured } from '@/lib/firebase';
import { ANNOUNCEMENT_RECENT_LIMIT } from '@campus/shared/src/campusAnnouncements';
import { loadAnnouncementFeed, loadRecentAnnouncements } from './publicAnnouncements';

vi.mock('@/lib/firebase', () => ({ getDb: () => ({}), isFirebaseConfigured: vi.fn(() => true) }));
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
  orderBy: (field: string, direction: string) => ({ orderBy: field, direction }),
  limit: (count: number) => ({ limit: count }),
  where: (field: string, operator: string, value: string) => ({ where: field, operator, value }),
  query: (collection: object, ...constraints: object[]) => ({ ...collection, constraints }),
  getDocsFromServer: vi.fn(),
  getDocFromServer: vi.fn(),
  doc: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
}));

function snapshot(...docs: Array<{ id: string; data: () => Record<string, unknown> }>) {
  return { empty: docs.length === 0, docs };
}
function missingIndexError() {
  return Object.assign(new Error('The query requires an index.'), { code: 'failed-precondition' });
}
function productionEmptySchoolRead(schoolId: string) {
  return async (input: {
    path?: string;
    constraints?: Array<{ where?: string; value?: string; orderBy?: string }>;
  }) => {
    const path = String(input?.path || '');
    if (path.includes('announcement-sources')) return snapshot();
    if (path === `schools/${schoolId}/announcements`) return snapshot();
    if (path === 'announcements') throw missingIndexError();
    return snapshot();
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(isFirebaseConfigured).mockReturnValue(true);
});

it.each(['ncku', 'ntpu', 'feu', 'mmc'] as const)(
  'keeps a successfully empty %s feed without querying the root announcements collection',
  async (schoolId) => {
    vi.mocked(getDocsFromServer).mockImplementation(productionEmptySchoolRead(schoolId) as never);
    await expect(loadAnnouncementFeed(schoolId)).resolves.toEqual({
      announcements: [],
      officialAnnouncements: [],
      sources: [],
      allUnavailable: false,
    });
    expect(getDocsFromServer).toHaveBeenCalledWith(
      expect.objectContaining({
        path: `schools/${schoolId}/announcements`,
        constraints: expect.arrayContaining([
          expect.objectContaining({ orderBy: 'publishedAt', direction: 'desc' }),
        ]),
      }),
    );
    expect(getDocsFromServer).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: 'announcements' }),
    );
  },
);

it('does not mix leftover root-collection rows from another school into an empty feed', async () => {
  vi.mocked(getDocsFromServer).mockImplementation((async (input: { path?: string }) => {
    const path = String(input?.path || '');
    if (path.includes('announcement-sources')) return snapshot();
    if (path === 'schools/ncku/announcements') return snapshot();
    return snapshot({
      id: 'ntu-1',
      data: () => ({ title: '臺大稿', schoolId: 'ntu', publishedAt: '2026-10-08T00:00:00.000Z' }),
    });
  }) as never);
  await expect(loadAnnouncementFeed('ncku')).resolves.toEqual({
    announcements: [],
    officialAnnouncements: [],
    sources: [],
    allUnavailable: false,
  });
  expect(getDocsFromServer).not.toHaveBeenCalledWith(
    expect.objectContaining({ path: 'announcements' }),
  );
});

it.each(['ncku', 'ntpu'] as const)(
  'still rejects %s when the canonical dated query actually fails',
  async (schoolId) => {
    vi.mocked(getDocsFromServer).mockRejectedValueOnce(missingIndexError());
    await expect(loadAnnouncementFeed(schoolId)).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(getDocsFromServer).toHaveBeenCalledTimes(1);
  },
);

describe('loadRecentAnnouncements (background read for the assistant)', () => {
  // Monday morning in Taipei; the student wall filters by "now".
  const NOW = new Date('2026-12-07T09:55:00+08:00');
  type Query = {
    path?: string;
    constraints?: Array<{ where?: string; orderBy?: string; direction?: string; limit?: number }>;
  };
  const row = (id: string, data: Record<string, unknown>) => ({
    id,
    data: () => ({ title: `公告 ${id}`, publishedAt: '2026-12-01T02:00:00.000Z', ...data }),
  });

  /** Serves the school's announcements and its source list; per-office queries get nothing. */
  type Doc = { id: string; data: () => Record<string, unknown> };
  function serve(rows: Doc[], sources: Doc[] = []) {
    vi.mocked(getDocsFromServer).mockImplementation((async (input: Query) => {
      if (String(input.path).endsWith('announcement-sources')) return snapshot(...sources);
      if (input.constraints?.some((item) => item.where)) return snapshot();
      return snapshot(...rows);
    }) as never);
  }
  const calls = () => vi.mocked(getDocsFromServer).mock.calls.map(([input]) => input as unknown as Query);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it.each(['', 'production'])('returns nothing for a hidden placeholder school without reading (env %j)', async (env) => {
    vi.stubEnv('NEXT_PUBLIC_APP_ENV', env);
    await expect(loadRecentAnnouncements('tw-demo-uni')).resolves.toEqual([]);
    expect(getDocsFromServer).not.toHaveBeenCalled();
  });

  it('throws when Firebase is not configured, so the caller can tell failure from an empty feed', async () => {
    vi.mocked(isFirebaseConfigured).mockReturnValue(false);
    await expect(loadRecentAnnouncements('pu')).rejects.toThrow('Announcement source unavailable');
    expect(getDocsFromServer).not.toHaveBeenCalled();
  });

  it('makes exactly one ordered, limited announcements query and one source read, with no per-office follow-ups', async () => {
    // Offices listed in the source health but absent from the rows would make the page query each one.
    serve(
      [row('a-1', { sourceId: 'office-a', origin: 'public_scrape' })],
      [
        { id: 'office-a', data: () => ({ status: 'healthy' }) },
        { id: 'office-b', data: () => ({ status: 'healthy' }) },
        { id: 'office-c', data: () => ({ status: 'healthy' }) },
      ],
    );
    const result = await loadRecentAnnouncements('pu', 30);
    expect(result.map((item) => item.id)).toEqual(['a-1']);
    expect(calls()).toEqual([
      {
        path: 'schools/pu/announcements',
        constraints: [{ orderBy: 'publishedAt', direction: 'desc' }, { limit: 30 }],
      },
      { path: 'schools/pu/announcement-sources' },
    ]);
  });

  it.each([
    [500, ANNOUNCEMENT_RECENT_LIMIT],
    [Number.POSITIVE_INFINITY, ANNOUNCEMENT_RECENT_LIMIT],
    [120, 120],
    [7.9, 7],
    [-5, 1],
    [Number.NaN, 30],
    ['abc', 30],
    [undefined, 30],
  ])('asks for a clamped number of rows: %s -> %s', async (maxItems, expected) => {
    serve([]);
    await loadRecentAnnouncements('pu', maxItems as number);
    expect(calls()[0].constraints).toContainEqual({ limit: expected });
  });

  it('filters announcements of an unavailable source exactly like the announcements page', async () => {
    const rows = [
      row('down-scraped', { sourceId: 'office-a', origin: 'public_scrape', publishedAt: '2026-12-05T02:00:00.000Z' }),
      row('down-manual', { sourceId: 'office-a', origin: 'manual', publishedAt: '2026-12-04T02:00:00.000Z' }),
      row('up-scraped', { sourceId: 'office-b', origin: 'public_scrape', publishedAt: '2026-12-03T02:00:00.000Z' }),
      row('hidden', { sourceId: 'office-b', visible: false }),
      row('not-student', { sourceId: 'office-b', studentFeed: false }),
    ];
    const sources = [
      { id: 'office-a', data: () => ({ sourceId: 'office-a', status: 'unavailable' }) },
      { id: 'office-b', data: () => ({ sourceId: 'office-b', status: 'healthy' }) },
    ];
    serve(rows, sources);
    const recent = await loadRecentAnnouncements('pu');
    const page = await loadAnnouncementFeed('pu');
    expect(recent.map((item) => item.id)).toEqual(['down-manual', 'up-scraped']);
    expect(recent).toEqual(page.announcements);
  });

  it('treats a source with an unknown status as healthy, like the page', async () => {
    serve(
      [row('a-1', { sourceId: 'office-a', origin: 'public_scrape' })],
      [{ id: 'office-a', data: () => ({ status: 'weird' }) }],
    );
    await expect(loadRecentAnnouncements('pu')).resolves.toEqual([expect.objectContaining({ id: 'a-1' })]);
  });

  it('skips malformed announcement documents instead of throwing', async () => {
    serve([
      row('good', {}),
      { id: 'no-title', data: () => ({ publishedAt: '2026-12-01T02:00:00.000Z' }) },
      { id: 'blank-title', data: () => ({ title: '   ', publishedAt: '2026-12-01T02:00:00.000Z' }) },
      row('other-school', { schoolId: 'ncku' }),
      row('bad-date', { publishedAt: 'not a date' }),
      {
        id: 'throws',
        data: () => {
          throw new Error('decode');
        },
      },
    ]);
    const result = await loadRecentAnnouncements('pu');
    expect(result.map((item) => item.id)).toEqual(['good']);
    expect(result[0]).toMatchObject({ schoolId: 'pu', title: '公告 good' });
  });

  it('lets a failed announcements query reject without reading the source list', async () => {
    vi.mocked(getDocsFromServer).mockRejectedValueOnce(missingIndexError());
    await expect(loadRecentAnnouncements('pu')).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(getDocsFromServer).toHaveBeenCalledTimes(1);
  });

  it('lets a failed source-list read reject rather than return unfiltered rows', async () => {
    vi.mocked(getDocsFromServer)
      .mockResolvedValueOnce(snapshot(row('a-1', {})) as never)
      .mockRejectedValueOnce(new Error('unavailable'));
    await expect(loadRecentAnnouncements('pu')).rejects.toThrow('unavailable');
  });
});
