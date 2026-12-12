const { schoolWeeklyStats } = require('./schoolWeeklyReport');
const start = new Date('2026-12-07T00:00:00+08:00'),
  end = new Date('2026-12-13T22:00:00+08:00');
function environment({ fail = false } = {}) {
  const first = { userId: 'u', submittedAt: new Date('2026-12-08T12:00:00+08:00') };
  const values = {
    'groups/a': { schoolId: 'pu' },
    'groups/b': { schoolId: 'other' },
    'groups/c': {},
    'groups/a/assignments/on': { dueAt: new Date('2026-12-09') },
    'groups/a/assignments/late': {},
    'groups/a/assignments/unknown': {},
    'groups/a/assignments/quiz': { type: 'quiz' },
  };
  const rows = [
    ['groups/a/assignments/on/submissions/u', first],
    ['groups/a/assignments/late/submissions/u', { ...first, uid: 'u', isLate: true }],
    ['groups/a/assignments/unknown/submissions/u', first],
    ['groups/a/assignments/quiz/submissions/u', first],
    ['groups/b/assignments/other/submissions/u', first],
    ['groups/c/assignments/blank/submissions/u', first],
    [
      'groups/a/assignments/legacy/submissions/old',
      { uid: 'u', userId: 'other', submittedAt: start },
    ],
    ['other/x/p/q/submissions/u', first],
  ];
  const calls = [];
  const query = (path, filters = []) => ({
    doc: (id) => query(path + '/' + id),
    collection: (id) => query(path + '/' + id),
    where: (...f) => query(path, [...filters, f]),
    get: async () => {
      calls.push([path, filters]);
      if (fail) throw Error('offline');
      return {
        docs:
          path === 'submissions'
            ? rows
                .filter(([, v]) => v[filters[0][0]] === 'u')
                .map(([path, data]) => ({ ref: { path }, data: () => data }))
            : [{}],
      };
    },
  });
  return {
    calls,
    db: {
      collection: query,
      collectionGroup: query,
      doc: (path) => ({ path }),
      getAll: async (...refs) =>
        refs.map((ref) => ({ ref, exists: !!values[ref.path], data: () => values[ref.path] })),
    },
  };
}
it('counts only matching campus assignments and known timeliness, once across matching owner fields', async () => {
  const { db, calls } = environment();
  await expect(schoolWeeklyStats(db, 'u', 'pu', start, end)).resolves.toEqual({
    totalSubmissions: 3,
    classified: 2,
    onTimeSubmissions: 1,
    onTimeRate: 50,
    newAchievements: 1,
  });
  expect(calls[0][0]).toBe('users/u/schools/pu/achievements');
  expect(calls.slice(1).map((r) => r[1][0][0])).toEqual(['uid', 'userId', 'studentId']);
  for (const [, filters] of calls.slice(1))
    expect(filters.slice(1)).toEqual([
      ['submittedAt', '>=', start],
      ['submittedAt', '<=', end],
    ]);
});
it('keeps the rate unknown when there are no verified records', async () => {
  const { db } = environment();
  await expect(schoolWeeklyStats(db, 'u', 'empty', start, end)).resolves.toMatchObject({
    totalSubmissions: 0,
    classified: 0,
    onTimeRate: null,
  });
});
it('propagates reads that did not finish before the report writer can mark the report verified', async () => {
  const { db } = environment({ fail: true });
  await expect(schoolWeeklyStats(db, 'u', 'pu', start, end)).rejects.toThrow('offline');
});

it('indexes the school-specific achievement query by unlock state and week range', () => {
  const { indexes } = require('../../firestore/firestore.indexes.json');
  expect(indexes).toContainEqual({
    collectionGroup: 'achievements',
    queryScope: 'COLLECTION',
    fields: [
      { fieldPath: 'unlocked', order: 'ASCENDING' },
      { fieldPath: 'updatedAt', order: 'ASCENDING' },
    ],
  });
});

it('declares deployable collection-group indexes for every supported submission owner field and week range', () => {
  const { indexes } = require('../../firestore/firestore.indexes.json');
  for (const field of ['uid', 'userId', 'studentId'])
    expect(indexes).toContainEqual({
      collectionGroup: 'submissions',
      queryScope: 'COLLECTION_GROUP',
      fields: [
        { fieldPath: field, order: 'ASCENDING' },
        { fieldPath: 'submittedAt', order: 'ASCENDING' },
      ],
    });
});
