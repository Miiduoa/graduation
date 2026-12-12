import { expect, it } from 'vitest';
import {
  gradebookAverage,
  initialGradebookFilters,
  selectGradebookRows,
  type GradebookRow,
} from './teacherGradebookView';
const rows: GradebookRow[] = [
  {
    id: 'missing',
    uid: 'student-1',
    name: 'Alice',
    finalScore: null,
    result: null,
    published: null,
    publishedAt: null,
  },
  {
    id: 'zero',
    uid: 'student-2',
    name: 'Bob',
    finalScore: 0,
    result: 'failed',
    published: false,
    publishedAt: null,
  },
  {
    id: 'graded',
    uid: 'student-3',
    name: 'Carol',
    finalScore: 80,
    result: 'passed',
    published: true,
    publishedAt: '2026-12-10T08:00:00Z',
  },
];

it('keeps zero as a recorded score and distinguishes unpublished from unknown', () => {
  const select = (extra: Partial<typeof initialGradebookFilters>) =>
    selectGradebookRows(rows, { ...initialGradebookFilters, ...extra }).map((row) => row.id);
  expect(select({ score: 'recorded' })).toEqual(['zero', 'graded']);
  expect(select({ score: 'missing' })).toEqual(['missing']);
  expect(select({ publication: 'unpublished' })).toEqual(['zero']);
  expect(select({ publication: 'unknown' })).toEqual(['missing']);
  expect(select({ publication: 'published', score: 'missing' })).toEqual([]);
});

it('normalizes searches and combines them with the selected publication and score scope', () => {
  expect(selectGradebookRows(rows, { ...initialGradebookFilters, query: ' ＡＬＩＣＥ ' })).toEqual([
    rows[0],
  ]);
  expect(
    selectGradebookRows(rows, {
      ...initialGradebookFilters,
      query: 'STUDENT-2',
      publication: 'unpublished',
    }),
  ).toEqual([rows[1]]);
  expect(
    selectGradebookRows(rows, { ...initialGradebookFilters, query: 'student-2', score: 'missing' }),
  ).toEqual([]);
});

it('sorts unknown scores last in either numeric direction without mutating the source', () => {
  expect(
    selectGradebookRows(rows, { ...initialGradebookFilters, sort: 'score-desc' }).map(
      (row) => row.id,
    ),
  ).toEqual(['graded', 'zero', 'missing']);
  expect(
    selectGradebookRows(rows, { ...initialGradebookFilters, sort: 'score-asc' }).map(
      (row) => row.id,
    ),
  ).toEqual(['zero', 'graded', 'missing']);
  expect(
    selectGradebookRows(rows, { ...initialGradebookFilters, sort: 'published' }).map(
      (row) => row.id,
    ),
  ).toEqual(['graded', 'missing', 'zero']);
  expect(rows.map((row) => row.id)).toEqual(['missing', 'zero', 'graded']);
});

it('averages only actual scores and preserves all-missing as unknown', () => {
  expect(gradebookAverage(rows)).toBe('40.0');
  expect(gradebookAverage([rows[1]])).toBe('0.0');
  expect(gradebookAverage([rows[0]])).toBeNull();
  expect(gradebookAverage([])).toBeNull();
});
