import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import TeacherGradebookPage from '@/app/teacher/course/[courseId]/gradebook/page';
import { useTeacherCourse } from './useTeacherCourse';

const context = vi.hoisted(() => ({ ready: true, schoolId: 'synthetic-school', schoolSearch: '' }));
vi.mock('./useTeacherCourse', () => ({ useTeacherCourse: vi.fn() }));
vi.mock('./useBrowsingSchoolPageContext', () => ({ useBrowsingSchoolPageContext: () => context }));
vi.mock('@/components/SiteShell', () => ({ SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock('@/components/SchoolScopePlaceholder', () => ({ SchoolScopePlaceholder: () => <p>等待學校</p> }));
vi.mock('@/components/SchoolAccountRequired', () => ({ SchoolAccountRequired: () => <p>請登入</p> }));

function ready(courseId = 'synthetic-a'): ReturnType<typeof useTeacherCourse> {
  return {
    authLoading: false, signedIn: true, refresh: vi.fn(),
    state: { scope: courseId, status: 'ready', data: {
      course: { id: courseId, name: '合成課程', description: '', role: 'instructor' },
      rows: [{ id: 'row', uid: `${courseId}-student`, name: null, finalScore: null,
        result: null, published: null, publishedAt: null }],
    } },
  };
}
const button = () => screen.queryByRole('button', { name: '匯出 CSV' });
function confirmDownload() {
  fireEvent.click(button()!);
  fireEvent.click(screen.getByRole('checkbox', { name: '已核對課程與資料列' }));
  fireEvent.click(screen.getByRole('button', { name: '下載 CSV' }));
  expect(screen.getByRole('heading', { name: '成績 CSV 已準備完成' })).toBeTruthy();
}
beforeEach(() => { vi.clearAllMocks(); context.ready = true; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each(['scope', 'auth', 'signed-out', 'loading', 'error', 'wrong-course'])
  ('prevents export when access is unavailable: %s', async (mode) => {
    const value = ready();
    if (mode === 'scope') context.ready = false;
    if (mode === 'auth') value.authLoading = true;
    if (mode === 'signed-out') value.signedIn = false;
    if (mode === 'loading') value.state = { scope: 'a', status: 'loading' };
    if (mode === 'error') value.state = { scope: 'a', status: 'error', error: '合成錯誤' };
    vi.mocked(useTeacherCourse).mockReturnValue(value);
    await act(async () => {
      render(<TeacherGradebookPage params={Promise.resolve({ courseId: mode === 'wrong-course' ? 'synthetic-b' : 'synthetic-a' })} />);
    });
    expect(button()).toBeNull();
  });

it('downloads only on click and follows the current course through a loading transition', async () => {
  const blobs: Blob[] = [];
  const createObjectURL = vi.fn((blob: Blob) => { blobs.push(blob); return 'blob:synthetic'; });
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = createObjectURL;
    static revokeObjectURL = revokeObjectURL;
  });
  const downloads: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
  vi.mocked(useTeacherCourse).mockReturnValue(ready());
  const a = Promise.resolve({ courseId: 'synthetic-a' });
  const b = Promise.resolve({ courseId: 'synthetic-b' });
  let view!: ReturnType<typeof render>;
  await act(async () => { view = render(<TeacherGradebookPage params={a} />); });
  expect(createObjectURL).not.toHaveBeenCalled();
  expect(screen.queryByText(/CSV 匯出：/)).toBeNull();
  expect(screen.queryByText(/共 1 筆紀錄/)).toBeNull();
  expect(screen.queryByText(/使用者編號/)).toBeNull();
  fireEvent.click(button()!);
  expect(screen.getByText('5 個')).toBeTruthy();
  expect(screen.getByRole('button', { name: '下載 CSV' })).toHaveProperty('disabled', true);
  expect(createObjectURL).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  confirmDownload();
  expect(downloads).toEqual(['gradebook-synthetic-a.csv']);
  await act(async () => { view.rerender(<TeacherGradebookPage params={b} />); });
  expect(button()).toBeNull();
  vi.mocked(useTeacherCourse).mockReturnValue({ ...ready('synthetic-b'), state: null });
  await act(async () => { view.rerender(<TeacherGradebookPage params={b} />); });
  expect(button()).toBeNull();
  vi.mocked(useTeacherCourse).mockReturnValue(ready('synthetic-b'));
  await act(async () => { view.rerender(<TeacherGradebookPage params={b} />); });
  confirmDownload();
  expect(downloads).toEqual(['gradebook-synthetic-a.csv', 'gradebook-synthetic-b.csv']);
  expect(blobs).toHaveLength(2);
  // FileReader works in jsdom even when Blob.text is unavailable.
  const text = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blobs[1]);
  });
  expect(text).toContain('synthetic-b-student');
  expect(text).not.toContain('synthetic-a');
  expect(document.querySelector('a[download]')).toBeNull();
});

it('shows a distinct failed state when the file cannot be produced', async () => {
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => { throw new Error('blocked'); };
    static revokeObjectURL = vi.fn();
  });
  vi.mocked(useTeacherCourse).mockReturnValue(ready());
  await act(async () => {
    render(<TeacherGradebookPage params={Promise.resolve({ courseId: 'synthetic-a' })} />);
  });
  fireEvent.click(button()!);
  fireEvent.click(screen.getByRole('checkbox', { name: '已核對課程與資料列' }));
  fireEvent.click(screen.getByRole('button', { name: '下載 CSV' }));
  expect(screen.getByRole('heading', { name: '匯出學期成績未完成' })).toBeTruthy();
  expect(screen.getByText('無法產生檔案，成績資料未變更。')).toBeTruthy();
  expect(screen.queryByText('成績 CSV 已準備完成')).toBeNull();
});
