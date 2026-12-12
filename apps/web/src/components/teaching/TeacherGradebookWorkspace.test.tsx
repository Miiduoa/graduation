import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TeacherGradebook } from '@/lib/teacherCourse';
import { TeacherGradebookWorkspace } from './TeacherGradebookWorkspace';

const course = { id: 'course-a', name: '資料庫', description: '', role: 'instructor' };
const rows: TeacherGradebook['rows'] = [
  {
    id: 'a',
    uid: 'student-a',
    name: '林同學',
    finalScore: 0,
    result: 'failed',
    published: false,
    publishedAt: null,
  },
  {
    id: 'b',
    uid: '=SECRET()',
    name: '=SUM(1,2)',
    finalScore: null,
    result: null,
    published: null,
    publishedAt: null,
  },
  {
    id: 'c',
    uid: 'student-c',
    name: '陳同學',
    finalScore: 90,
    result: 'passed',
    published: true,
    publishedAt: '2026-12-10T08:00:00Z',
  },
];
let blobs: Blob[];
const createObjectURL = vi.fn();
const refresh = vi.fn();
beforeEach(() => {
  blobs = [];
  createObjectURL.mockReset().mockImplementation((blob: Blob) => {
    blobs.push(blob);
    return 'blob:gradebook';
  });
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = vi.fn();
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  refresh.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
/** 匯出 CSV opens the confirm step (R021D); the file is built only after 下載 CSV. */
const exportButton = () => screen.getByRole('button', { name: '匯出 CSV' });
function download() {
  fireEvent.click(exportButton());
  fireEvent.click(screen.getByRole('checkbox', { name: '已核對課程與學期' }));
  fireEvent.click(screen.getByRole('button', { name: '下載 CSV' }));
}
function text(blob: Blob) {
  return new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob);
  });
}

it('filters actual rows and exports exactly the visible data with formula protection', async () => {
  render(<TeacherGradebookWorkspace gradebook={{ course, rows }} onRefresh={refresh} />);
  expect(screen.getByText('45.0')).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox', { name: '分數狀態' }), {
    target: { value: 'missing' },
  });
  expect(screen.queryByRole('rowheader', { name: '林同學' })).toBeNull();
  expect(screen.getByRole('rowheader', { name: '=SUM(1,2)' })).toBeTruthy();
  download();
  const csv = await text(blobs[0]);
  expect(csv).toContain('"\'=SUM(1,2)"');
  expect(csv).toContain('"\'=SECRET()"');
  expect(csv).toContain('"未登錄","未提供","未提供","—"');
  expect(csv).not.toContain('student-a');
  expect(csv).not.toContain('student-c');
  expect(document.querySelector('a[download]')).toBeNull();
});

it('keeps unknown publication separate, restores filters and updates through the supplied reader', () => {
  render(<TeacherGradebookWorkspace gradebook={{ course, rows }} onRefresh={refresh} />);
  fireEvent.change(screen.getByRole('combobox', { name: '發布狀態' }), {
    target: { value: 'unpublished' },
  });
  expect(within(screen.getByRole('table')).getAllByRole('rowheader')).toHaveLength(1);
  expect(screen.getByRole('rowheader', { name: '林同學' })).toBeTruthy();
  expect(screen.getByRole('cell', { name: '0' })).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: '搜尋學生' }), { target: { value: '陳' } });
  expect(screen.getByText('沒有符合篩選的成績紀錄。')).toBeTruthy();
  expect((exportButton() as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '清除篩選' }));
  expect(within(screen.getByRole('table')).getAllByRole('rowheader')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: '更新資料' }));
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('exports only the current page and moves back to the first page after changing filters', async () => {
  const many = Array.from({ length: 52 }, (_, index) => ({
    ...rows[0],
    id: `row-${index}`,
    uid: `uid-${index}`,
    name: `學生${index + 1}`,
  }));
  render(<TeacherGradebookWorkspace gradebook={{ course, rows: many }} onRefresh={refresh} />);
  expect(within(screen.getByRole('table')).getAllByRole('rowheader')).toHaveLength(50);
  fireEvent.click(screen.getByRole('button', { name: '下一頁' }));
  expect(screen.getByText('第 2／2 頁')).toBeTruthy();
  download();
  const csv = await text(blobs[0]);
  expect(csv).toContain('"學生51"');
  expect(csv).toContain('"學生52"');
  expect(csv).not.toContain('"學生50"');
  fireEvent.change(screen.getByRole('textbox', { name: '搜尋學生' }), {
    target: { value: '學生2' },
  });
  expect(screen.getByRole('rowheader', { name: '學生2' })).toBeTruthy();
  expect(screen.queryByText('第 2／2 頁')).toBeNull();
});

it('reports a failed download and permits a retry without claiming completion', () => {
  createObjectURL.mockImplementationOnce(() => {
    throw new Error('unavailable');
  });
  render(<TeacherGradebookWorkspace gradebook={{ course, rows }} onRefresh={refresh} />);
  download();
  expect(screen.getByRole('alert').textContent).toBe('無法產生檔案，成績資料未變更。');
  expect(screen.queryByText('成績 CSV 已準備完成')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '下載 CSV' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('成績 CSV 已準備完成')).toBeTruthy();
  expect(blobs).toHaveLength(1);
});
