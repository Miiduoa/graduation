import { addDoc, getDocs, getDocsFromServer, runTransaction } from 'firebase/firestore';
import {
  aggregateReviews,
  listCourseReviews,
  submitCourseReview,
  toggleReviewHelpful,
  type CourseReviewDoc,
} from '../../services/campusCourseReviews';

jest.mock('../../firebase', () => ({ getDb: () => ({ name: 'db' }) }));
jest.mock('firebase/firestore', () => ({
  addDoc: jest.fn(async () => ({ id: 'r9' })),
  arrayRemove: jest.fn((value: string) => `remove ${value}`),
  arrayUnion: jest.fn((value: string) => `add ${value}`),
  collection: jest.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
  doc: jest.fn((_db: unknown, ...path: string[]) => ({ path: path.join('/') })),
  increment: jest.fn((amount: number) => `increment ${amount}`),
  runTransaction: jest.fn(),
  serverTimestamp: jest.fn(() => 'server-time'),
  getDocs: jest.fn(),
  getDocsFromServer: jest.fn(),
  query: jest.fn((ref: { path: string }, ...constraints: string[]) => ({
    path: ref.path,
    constraints,
  })),
  where: jest.fn((field: string, _op: string, value: string) => `where ${field} == ${value}`),
  orderBy: jest.fn((field: string, direction: string) => `orderBy ${field} ${direction}`),
  limit: jest.fn((count: number) => `limit ${count}`),
}));

const readServer = jest.mocked(getDocsFromServer);

function snapshot(rows: Partial<CourseReviewDoc>[]) {
  return {
    docs: rows.map(({ id, ...data }) => ({ id, data: () => data })),
  } as never;
}

function firestoreError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

function review(change: Partial<CourseReviewDoc> = {}): CourseReviewDoc {
  return {
    id: 'r1',
    courseCode: 'CSIE2001',
    courseName: '演算法',
    rating: 4,
    difficulty: 3,
    workload: 2,
    usefulness: 5,
    comment: '',
    sentiment: 'neutral',
    sentimentScore: 0,
    tags: [],
    anonymous: true,
    ...change,
  };
}

const input = {
  schoolId: 'pu',
  courseCode: 'CSIE2001',
  courseName: '演算法',
  rating: 4,
  difficulty: 0,
  workload: 0,
  usefulness: 0,
  comment: ' 作業多 ',
};

/** 送出後寫進 Firestore 的那一筆。 */
async function written(extra: Record<string, unknown>) {
  await submitCourseReview({ ...input, ...extra });
  return jest.mocked(addDoc).mock.calls.at(-1)![1] as Record<string, unknown>;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('aggregateReviews：平均只算有評分的評價', () => {
  test('沒有評價時各項都是 0', () => {
    expect(aggregateReviews([])).toEqual({
      totalCount: 0,
      avgRating: 0,
      avgDifficulty: 0,
      avgWorkload: 0,
      avgUsefulness: 0,
      sentiment: { positive: 0, neutral: 0, negative: 0 },
      topTags: [],
    });
  });

  test('沒填（0）的項目不當成 0 分拉低平均', () => {
    const agg = aggregateReviews([
      review({ rating: 5, difficulty: 4, workload: 0, usefulness: 0 }),
      review({ rating: 4, difficulty: 0, workload: 0, usefulness: 3 }),
      review({ rating: 3, difficulty: 1, workload: 0, usefulness: 4 }),
    ]);
    expect(agg.totalCount).toBe(3);
    expect(agg.avgRating).toBe(4);
    // 難度只有兩則評了：(4 + 1) / 2，不是 5 / 3。
    expect(agg.avgDifficulty).toBe(2.5);
    // 工作量沒有人評：0 代表沒有評分，畫面上顯示「未評」。
    expect(agg.avgWorkload).toBe(0);
    expect(agg.avgUsefulness).toBe(3.5);
  });

  test('平均四捨五入到小數一位；情緒與標籤照原樣統計', () => {
    const agg = aggregateReviews([
      review({ rating: 5, sentiment: 'positive', tags: ['必修', '作業多'] }),
      review({ rating: 4, sentiment: 'positive', tags: ['必修'] }),
      review({ rating: 4, sentiment: 'negative', tags: [] }),
    ]);
    expect(agg.avgRating).toBe(4.3);
    expect(agg.sentiment).toEqual({ positive: 2, neutral: 0, negative: 1 });
    expect(agg.topTags).toEqual([
      { tag: '必修', count: 2 },
      { tag: '作業多', count: 1 },
    ]);
  });
});

describe('submitCourseReview：作者欄位跟著是否匿名', () => {
  test('寫到這所學校的課程評價', async () => {
    await expect(submitCourseReview({ ...input, anonymous: true })).resolves.toBe('r9');
    expect(jest.mocked(addDoc).mock.calls[0][0]).toEqual({ path: 'schools/pu/courseReviews' });
  });

  test('匿名時不留帳號與名稱，只留稱呼', async () => {
    const doc = await written({
      anonymous: true,
      authorUid: 'pu-alice',
      authorName: '小艾',
      aliasSnapshot: '匿名同學',
    });
    expect(doc).toMatchObject({
      anonymous: true,
      authorUid: null,
      authorName: null,
      aliasSnapshot: '匿名同學',
      comment: '作業多',
      helpful: 0,
      helpfulBy: [],
    });
  });

  test('具名時留下帳號與送出當下的名稱，沒有匿名稱呼', async () => {
    const doc = await written({ anonymous: false, authorUid: 'pu-alice', authorName: ' 小艾 ' });
    expect(doc).toMatchObject({
      anonymous: false,
      authorUid: 'pu-alice',
      authorName: '小艾',
      aliasSnapshot: null,
    });
  });

  test('具名但沒有名稱時名稱留空，畫面不會拿帳號代替', async () => {
    const doc = await written({ anonymous: false, authorUid: 'pu-alice', authorName: '  ' });
    expect(doc).toMatchObject({ anonymous: false, authorUid: 'pu-alice', authorName: null });
  });

  test('沒有指定是否匿名時視為匿名，不會標示匿名卻留下帳號', async () => {
    const doc = await written({ authorUid: 'pu-alice', authorName: '小艾' });
    expect(doc).toMatchObject({
      anonymous: true,
      authorUid: null,
      authorName: null,
      aliasSnapshot: '匿名同學',
    });
  });
});

describe('listCourseReviews：讀不到不當成沒有評價', () => {
  test('向伺服器讀取最新的評價，不讀本機快取', async () => {
    readServer.mockResolvedValue(snapshot([{ id: 'r1', courseName: '演算法' }]));
    await expect(listCourseReviews('pu', { lim: 60 })).resolves.toEqual([
      { id: 'r1', courseName: '演算法' },
    ]);
    expect(readServer).toHaveBeenCalledTimes(1);
    expect(readServer).toHaveBeenCalledWith({
      path: 'schools/pu/courseReviews',
      constraints: ['orderBy createdAt desc', 'limit 60'],
    });
    expect(getDocs).not.toHaveBeenCalled();
  });

  test('指定課程代碼時只讀那一門課', async () => {
    readServer.mockResolvedValue(snapshot([]));
    await listCourseReviews('pu', { courseCode: 'CSIE2001', courseName: '演算法' });
    expect(readServer).toHaveBeenCalledWith({
      path: 'schools/pu/courseReviews',
      constraints: ['where courseCode == CSIE2001', 'orderBy createdAt desc', 'limit 80'],
    });
  });

  test.each([
    ['沒有權限', firestoreError('permission-denied', 'Missing or insufficient permissions.')],
    ['連不上伺服器', firestoreError('unavailable', 'Failed to get documents from server.')],
    ['其他前置條件錯誤', firestoreError('failed-precondition', 'The client is offline.')],
  ])('%s時把錯誤往外拋，不改用其他讀法，也不回傳空清單', async (_label, failure) => {
    readServer.mockRejectedValue(failure);
    await expect(listCourseReviews('pu', { lim: 60 })).rejects.toBe(failure);
    expect(readServer).toHaveBeenCalledTimes(1);
  });

  test('只有缺索引時改成不排序的讀取：課程條件仍交給伺服器，拿回來再依時間排，新的在前', async () => {
    readServer
      .mockRejectedValueOnce(
        firestoreError('failed-precondition', 'The query requires an index. You can create it here: …'),
      )
      .mockResolvedValueOnce(
        snapshot([
          { id: 'older', courseCode: 'CSIE2001', createdAt: new Date('2026-01-05T00:00:00Z') },
          { id: 'undated', courseCode: 'CSIE2001' },
          {
            id: 'newer',
            courseCode: 'CSIE2001',
            createdAt: { toMillis: () => Date.parse('2026-03-01T00:00:00Z') },
          },
        ]),
      );
    const rows = await listCourseReviews('pu', { courseCode: 'CSIE2001', lim: 60 });
    expect(rows.map((row) => row.id)).toEqual(['newer', 'older', 'undated']);
    // 不是整所學校隨便讀幾則再自己篩：那樣有評價的課會被說成沒有評價。
    expect(readServer).toHaveBeenLastCalledWith({
      path: 'schools/pu/courseReviews',
      constraints: ['where courseCode == CSIE2001', 'limit 60'],
    });
  });

  test('缺索引、又沒有指定課程時，不排序地讀同樣的則數', async () => {
    readServer
      .mockRejectedValueOnce(firestoreError('failed-precondition', 'The query requires an index.'))
      .mockResolvedValueOnce(snapshot([{ id: 'r1' }]));
    await expect(listCourseReviews('pu', { lim: 60 })).resolves.toEqual([{ id: 'r1' }]);
    expect(readServer).toHaveBeenLastCalledWith({
      path: 'schools/pu/courseReviews',
      constraints: ['limit 60'],
    });
  });

  test('缺索引後的讀取也失敗時把錯誤往外拋', async () => {
    const failure = firestoreError('unavailable', 'Failed to get documents from server.');
    readServer
      .mockRejectedValueOnce(firestoreError('failed-precondition', 'The query requires an index.'))
      .mockRejectedValueOnce(failure);
    await expect(listCourseReviews('pu')).rejects.toBe(failure);
  });
});

describe('toggleReviewHelpful：回傳做完之後有沒有標記', () => {
  /** 讓交易讀到指定的評價，並記下交易裡寫了什麼。 */
  function transactionReading(data: Record<string, unknown> | null) {
    const update = jest.fn();
    jest.mocked(runTransaction).mockImplementation((async (
      _db: unknown,
      run: (tx: unknown) => Promise<unknown>,
    ) =>
      run({
        get: async () => ({ exists: () => data !== null, data: () => data }),
        update,
      })) as never);
    return update;
  }

  test('還沒標記時加上標記，回傳 true', async () => {
    const update = transactionReading({ helpfulBy: ['pu-bob'], helpful: 1 });
    await expect(toggleReviewHelpful('pu', 'r1', 'pu-alice')).resolves.toBe(true);
    expect(update).toHaveBeenCalledWith(
      { path: 'schools/pu/courseReviews/r1' },
      { helpfulBy: 'add pu-alice', helpful: 'increment 1' },
    );
  });

  test('已經標記時取消標記，回傳 false', async () => {
    const update = transactionReading({ helpfulBy: ['pu-alice'], helpful: 1 });
    await expect(toggleReviewHelpful('pu', 'r1', 'pu-alice')).resolves.toBe(false);
    expect(update).toHaveBeenCalledWith(
      { path: 'schools/pu/courseReviews/r1' },
      { helpfulBy: 'remove pu-alice', helpful: 'increment -1' },
    );
  });

  test('評價不存在時往外拋，不回報成已標記', async () => {
    const update = transactionReading(null);
    await expect(toggleReviewHelpful('pu', 'gone', 'pu-alice')).rejects.toThrow('評價不存在');
    expect(update).not.toHaveBeenCalled();
  });
});
