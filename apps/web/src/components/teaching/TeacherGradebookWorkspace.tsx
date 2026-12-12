'use client';

import { useMemo, useState } from 'react';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import type { TeacherGradebook } from '@/lib/teacherCourse';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { GradebookExport } from './GradebookExport';
import {
  GRADEBOOK_PAGE_SIZE,
  gradebookAverage,
  gradebookPublication,
  gradebookResult,
  initialGradebookFilters,
  selectGradebookRows,
  type GradebookFilters,
} from './teacherGradebookView';
import styles from './TeacherGradebookWorkspace.module.css';

export function TeacherGradebookWorkspace({
  gradebook,
  onRefresh,
}: {
  gradebook: TeacherGradebook;
  onRefresh: () => void;
}) {
  const [filters, setFilters] = useState(initialGradebookFilters);
  const [page, setPage] = useState(0);
  const rows = useMemo(() => selectGradebookRows(gradebook.rows, filters), [gradebook, filters]);
  const pages = Math.max(1, Math.ceil(rows.length / GRADEBOOK_PAGE_SIZE));
  const currentPage = Math.min(page, pages - 1);
  const visible = rows.slice(
    currentPage * GRADEBOOK_PAGE_SIZE,
    (currentPage + 1) * GRADEBOOK_PAGE_SIZE,
  );
  const average = gradebookAverage(rows);
  const filtering =
    !!filters.query.trim() || filters.score !== 'all' || filters.publication !== 'all';
  function change<K extends keyof GradebookFilters>(key: K, value: GradebookFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(0);
  }
  function clear() {
    setFilters(initialGradebookFilters);
    setPage(0);
  }
  return (
    <section className={styles.workspace} aria-labelledby="teacher-gradebook-title">
      <header className={styles.header}>
        <h2 id="teacher-gradebook-title">成績紀錄</h2>
        <div className={styles.actions}>
          <Button variant="outline" onClick={onRefresh}>
            更新資料
          </Button>
          <GradebookExport gradebook={{ ...gradebook, rows: visible }} />
        </div>
      </header>
      <div className={styles.filters}>
        <Input
          label="搜尋學生"
          placeholder="姓名或使用者編號"
          value={filters.query}
          maxLength={120}
          onChange={(event) => change('query', event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') change('query', '');
          }}
        />
        <div className={styles.selects}>
          <Select
            label="分數狀態"
            value={filters.score}
            onChange={(event) => change('score', event.target.value as GradebookFilters['score'])}
            options={[
              { value: 'all', label: '全部分數狀態' },
              { value: 'recorded', label: '已登錄' },
              { value: 'missing', label: '未登錄' },
            ]}
          />
          <Select
            label="發布狀態"
            value={filters.publication}
            onChange={(event) =>
              change('publication', event.target.value as GradebookFilters['publication'])
            }
            options={[
              { value: 'all', label: '全部發布狀態' },
              { value: 'published', label: '已發布' },
              { value: 'unpublished', label: '未發布' },
              { value: 'unknown', label: '未提供發布狀態' },
            ]}
          />
          <Select
            label="排序"
            value={filters.sort}
            onChange={(event) => change('sort', event.target.value as GradebookFilters['sort'])}
            options={[
              { value: 'name', label: '姓名' },
              { value: 'score-desc', label: '總分由高到低' },
              { value: 'score-asc', label: '總分由低到高' },
              { value: 'published', label: '最近發布' },
            ]}
          />
        </div>
        {filtering && (
          <Button variant="ghost" onClick={clear}>
            清除篩選
          </Button>
        )}
      </div>
      <div className={styles.summary}>
        <p aria-label={`${filtering ? '篩選結果' : '全部紀錄'}的已登錄平均；未登錄分數不列入平均`}>
          {filtering ? '篩選後平均' : '已登錄平均'} <strong>{average ?? '—'}</strong>
          {average !== null ? ' 分' : ''}
        </p>
        {filters.query.trim() && <p role="status">{rows.length} 筆符合搜尋</p>}
      </div>
      {visible.length ? (
        <table className={styles.table} role="table" aria-label="課程成績紀錄">
          <thead>
            <tr role="row">
              <th scope="col">學生</th>
              <th scope="col">使用者編號</th>
              <th scope="col">總分</th>
              <th scope="col">結果</th>
              <th scope="col">發布狀態</th>
              <th scope="col">發布時間</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.id} role="row">
                <th scope="row" role="rowheader">
                  {row.name || '未提供姓名'}
                </th>
                <td data-label="使用者編號" role="cell">
                  {row.uid}
                </td>
                <td data-label="總分" role="cell" className={styles.score}>
                  {row.finalScore ?? '未登錄'}
                </td>
                <td data-label="結果" role="cell">
                  {gradebookResult(row)}
                </td>
                <td data-label="發布狀態" role="cell">
                  <span className={row.published === true ? styles.published : styles.pending}>
                    {gradebookPublication(row)}
                  </span>
                </td>
                <td data-label="發布時間" role="cell">
                  {row.publishedAt ? (
                    <time dateTime={row.publishedAt}>
                      {formatTaipeiDateTime(row.publishedAt, { seconds: false })}
                    </time>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className={styles.empty} role="status">
          {gradebook.rows.length ? '沒有符合篩選的成績紀錄。' : '目前沒有成績紀錄。'}
        </p>
      )}
      {pages > 1 && (
        <nav className={styles.pagination} aria-label="成績紀錄分頁">
          <Button
            variant="outline"
            disabled={currentPage === 0}
            onClick={() => setPage(currentPage - 1)}
          >
            上一頁
          </Button>
          <span role="status">
            第 {currentPage + 1}／{pages} 頁
          </span>
          <Button
            variant="outline"
            disabled={currentPage >= pages - 1}
            onClick={() => setPage(currentPage + 1)}
          >
            下一頁
          </Button>
        </nav>
      )}
    </section>
  );
}
