import type { TeacherGradebook } from '@/lib/teacherCourse';

export type GradebookRow = TeacherGradebook['rows'][number];
export type GradebookFilters = {
  query: string;
  score: 'all' | 'recorded' | 'missing';
  publication: 'all' | 'published' | 'unpublished' | 'unknown';
  sort: 'name' | 'score-desc' | 'score-asc' | 'published';
};
export const initialGradebookFilters: GradebookFilters = {
  query: '',
  score: 'all',
  publication: 'all',
  sort: 'name',
};
export const GRADEBOOK_PAGE_SIZE = 50;
const nameOrder = new Intl.Collator('zh-TW', { numeric: true, sensitivity: 'base' });
const searchKey = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase('zh-TW');

export function selectGradebookRows(rows: readonly GradebookRow[], filters: GradebookFilters) {
  const needle = searchKey(filters.query);
  return rows
    .filter((row) => {
      if (needle && !searchKey(`${row.name ?? ''} ${row.uid}`).includes(needle)) return false;
      if (filters.score === 'recorded' && row.finalScore === null) return false;
      if (filters.score === 'missing' && row.finalScore !== null) return false;
      if (filters.publication === 'published' && row.published !== true) return false;
      if (filters.publication === 'unpublished' && row.published !== false) return false;
      if (filters.publication === 'unknown' && row.published !== null) return false;
      return true;
    })
    .sort((left, right) => {
      if (filters.sort === 'score-asc' || filters.sort === 'score-desc') {
        if (left.finalScore === null && right.finalScore !== null) return 1;
        if (right.finalScore === null && left.finalScore !== null) return -1;
        if (left.finalScore !== null && right.finalScore !== null) {
          const delta =
            (left.finalScore - right.finalScore) * (filters.sort === 'score-desc' ? -1 : 1);
          if (delta) return delta;
        }
      }
      if (filters.sort === 'published') {
        const leftTime = left.publishedAt ? Date.parse(left.publishedAt) : Number.NEGATIVE_INFINITY;
        const rightTime = right.publishedAt
          ? Date.parse(right.publishedAt)
          : Number.NEGATIVE_INFINITY;
        if (leftTime !== rightTime) return leftTime > rightTime ? -1 : 1;
      }
      return (
        nameOrder.compare(left.name || left.uid, right.name || right.uid) ||
        nameOrder.compare(left.id, right.id)
      );
    });
}

export function gradebookAverage(rows: readonly GradebookRow[]) {
  const scores = rows.flatMap((row) => (row.finalScore === null ? [] : [row.finalScore]));
  return scores.length
    ? (scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(1)
    : null;
}

export function gradebookResult(row: GradebookRow) {
  return row.result === 'passed'
    ? '通過'
    : row.result === 'failed'
      ? '未通過'
      : row.result === 'incomplete'
        ? '尚未完成'
        : row.result || '未提供';
}

export function gradebookPublication(row: GradebookRow) {
  return row.published === true ? '已發布' : row.published === false ? '未發布' : '未提供';
}
