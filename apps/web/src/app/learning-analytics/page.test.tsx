import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import Page from './page';
import { loadAnalytics, saveGrade, verifyGrade, type Analytics } from './data';
const m = vi.hoisted(() => ({
  uid: 'alice' as string | null,
  school: 'pu',
  view: '',
  platform: '',
  pending: false,
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams({ view: m.view }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, title }: { children: ReactNode; title: string }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: m.uid ? { uid: m.uid } : null, loading: false }),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useSelectedSchool: () => ({
    selectedSchoolId: m.school,
    selectedSchool: { id: m.school },
    catalogStatus: 'ready',
  }),
}));
vi.mock('@/features/nuni/Session', () => ({
  useOptionalNuniSession: () => ({
    session: m.platform ? { platformAccountId: m.platform } : null,
    pendingLogout: m.pending,
  }),
}));
vi.mock('@/lib/campusNavigation', async () => ({
  ...(await vi.importActual('@/lib/campusNavigationLinks')),
  useCampusNavigationSearch: () => '?campus=' + m.school,
}));
vi.mock('./data', async () => ({
  ...(await vi.importActual('./data')),
  loadAnalytics: vi.fn(),
  saveGrade: vi.fn(),
  verifyGrade: vi.fn(),
}));
const empty: Analytics = { courses: [], grades: [], submissions: [], weekly: false };
const course = { id: 'db', name: '資料庫', credits: 3 };
const grade = { ...course, grade: 88, semester: '114-2' };
beforeEach(() => {
  m.uid = 'alice';
  m.school = 'pu';
  m.view = '';
  m.platform = '';
  m.pending = false;
  vi.mocked(loadAnalytics).mockReset().mockResolvedValue(empty);
  vi.mocked(saveGrade).mockReset();
  vi.mocked(verifyGrade).mockReset();
});
it('offers an ordinary classroom return and login without reading private data as a guest', () => {
  m.uid = null;
  render(<Page />);
  expect(screen.getByRole('link', { name: '登入 nuni' }).getAttribute('href')).toContain('/login?');
  expect(screen.getByRole('link', { name: '返回學習' }).getAttribute('href')).toContain(
    '/classroom',
  );
  expect(loadAnalytics).not.toHaveBeenCalled();
});
it('links to all six dashboard views and the editor under the selected campus', async () => {
  render(<Page />);
  await screen.findByText('還沒有個人學習紀錄');
  for (const [label, view] of [
    ['本週學習報告', 'weekly'],
    ['作業繳交狀況', 'submissions'],
    ['GPA 軌跡', 'gpa'],
    ['科目強弱', 'subjects'],
    ['學習活動時段', 'activity'],
    ['課程負載', 'load'],
    ['輸入個人成績', 'edit'],
  ]) {
    const path = screen.getByRole('link', { name: new RegExp(label) }).getAttribute('href')!;
    expect(path).toContain('view=' + view);
    expect(path).toContain('campus=pu');
  }
});
it('drops stale data on account and campus changes, including an out-of-order response', async () => {
  m.view = 'gpa';
  let settle!: (data: Analytics) => void;
  vi.mocked(loadAnalytics).mockImplementationOnce(
    () =>
      new Promise((r) => {
        settle = r;
      }),
  );
  const ui = render(<Page />);
  expect(screen.getByText('正在讀取學習資料')).toBeTruthy();
  m.school = 'ncu';
  m.uid = 'bob';
  ui.rerender(<Page />);
  await screen.findByText('GPA 趨勢尚未形成');
  await act(async () =>
    settle({ ...empty, grades: [grade, { ...grade, id: 'old', semester: '113-2' }] }),
  );
  expect(screen.queryByText('個人成績 GPA 軌跡')).toBeNull();
  expect(loadAnalytics).toHaveBeenLastCalledWith(
    { uid: 'bob', schoolId: 'ncu', owner: 'school:bob' },
    expect.any(Function),
  );
});
it('permits retry for a failed source without displaying a spurious zero or 100 percent', async () => {
  m.view = 'submissions';
  vi.mocked(loadAnalytics).mockResolvedValueOnce({ ...empty, submissions: null });
  render(<Page />);
  await screen.findByText('學習資料尚未完整讀取');
  expect(screen.queryByText('100%')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  await screen.findByText('沒有可計算的繳交紀錄');
});
it('only displays numbers from verified reports; empty and legacy reports have separate states', async () => {
  m.view = 'weekly';
  vi.mocked(loadAnalytics)
    .mockResolvedValueOnce({ ...empty, weekly: { week: '2026-W50', unverified: true } })
    .mockResolvedValueOnce({
      ...empty,
      weekly: {
        week: '2026-W50',
        summary: '本週摘要',
        submissions: 0,
        achievements: 0,
        rate: null,
      },
    });
  render(<Page />);
  await screen.findByText('這份既有週報的統計範圍尚未核對。');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  await screen.findByText('本週摘要');
  expect(screen.getByText('尚無資料')).toBeTruthy();
  expect(screen.queryByText('100%')).toBeNull();
});
it('separates GPA, subject thresholds, heatmap and timetable from estimated values', async () => {
  vi.mocked(loadAnalytics).mockResolvedValue({
    ...empty,
    grades: [grade, { ...grade, id: 'b', grade: 60, semester: '115-1' }],
    submissions: [
      {
        id: 's',
        at: Date.parse('2026-12-12T10:00:00+08:00'),
        title: '作業',
        score: null,
        late: null,
      },
    ],
    courses: [{ ...course, credits: null }],
  });
  m.view = 'gpa';
  const ui = render(<Page />);
  await screen.findByText('個人成績 GPA 軌跡');
  expect(screen.getByText('2.85')).toBeTruthy();
  m.view = 'subjects';
  ui.rerender(<Page />);
  expect(screen.getByText(/至少需要 3 門/)).toBeTruthy();
  m.view = 'activity';
  ui.rerender(<Page />);
  const table = screen.getByRole('table');
  expect(table.querySelectorAll('tbody tr')).toHaveLength(10);
  expect(table.querySelectorAll('td[data-level="3"]')).toHaveLength(1);
  m.view = 'load';
  ui.rerender(<Page />);
  expect(screen.getByText(/總學分待確認/)).toBeTruthy();
});
it('protects another semester, preserves drafts and checks uncertain writes without resubmitting', async () => {
  m.view = 'edit';
  vi.mocked(loadAnalytics).mockResolvedValue({ ...empty, grades: [grade], courses: [course] });
  vi.mocked(saveGrade).mockResolvedValue({ kind: 'unconfirmed' });
  vi.mocked(verifyGrade).mockResolvedValue({ kind: 'confirmed' });
  render(<Page />);
  const box = await screen.findByRole('textbox');
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '114-2' } });
  expect((box as HTMLInputElement).value).toBe('88');
  const choices = Array.from((screen.getByRole('combobox') as HTMLSelectElement).options).map(
    (o) => o.value,
  );
  fireEvent.change(screen.getByRole('combobox'), {
    target: { value: choices.find((v) => v !== '114-2') },
  });
  fireEvent.change(box, { target: { value: '105' } });
  fireEvent.click(screen.getByRole('button', { name: '保存資料庫成績' }));
  expect(screen.getByRole('alert').textContent).toContain('0–100');
  fireEvent.change(box, { target: { value: '85' } });
  fireEvent.click(screen.getByRole('button', { name: '保存資料庫成績' }));
  expect(screen.getByText('這門課已有另一學期紀錄')).toBeTruthy();
  expect(saveGrade).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '保留原紀錄' }));
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('85');
  fireEvent.click(screen.getByRole('button', { name: '保存資料庫成績' }));
  fireEvent.click(screen.getByRole('button', { name: '確認更新這筆' }));
  await screen.findByText('保存結果尚未確認');
  fireEvent.click(screen.getByRole('button', { name: '先讀取現有紀錄' }));
  await screen.findByText('個人成績已核對');
  expect(saveGrade).toHaveBeenCalledTimes(1);
  expect(verifyGrade).toHaveBeenCalledTimes(1);
});
it('requires a linked school identity to edit cloud grades while retaining signed-in timetable access', async () => {
  m.uid = null;
  m.platform = 'p';
  m.view = 'edit';
  render(<Page />);
  await screen.findByText('連接 TronClass 後輸入個人成績');
  expect(saveGrade).not.toHaveBeenCalled();
});

it('places every hour exactly once across the Taipei day including midnight and the last minute of each band', async () => {
  m.view = 'activity';
  const daily = Array.from({ length: 24 }, (_, h) => ({
    id: String(h),
    title: '作業',
    score: null,
    late: null,
    at: Date.parse('2026-12-13T' + String(h).padStart(2, '0') + ':59:00+08:00'),
  }));
  vi.mocked(loadAnalytics).mockResolvedValue({
    ...empty,
    submissions: [...daily, { ...daily[0], at: Date.parse('2026-12-14T00:00:00+08:00') }],
  });
  render(<Page />);
  const table = await screen.findByRole('table');
  const rows = [...table.querySelectorAll('tbody tr')];
  expect(rows[0].querySelector('th')?.textContent).toBe('00:00–03:59');
  expect(rows.at(-1)?.querySelector('th')?.textContent).toBe('22:00–23:59');
  expect(rows.map((row) => Number(row.querySelectorAll('td')[0].textContent))).toEqual([
    4, 4, 2, 2, 2, 2, 2, 2, 2, 2,
  ]);
  expect(rows[0].querySelectorAll('td')[1].textContent).toBe('1');
  expect(
    [...table.querySelectorAll('td')].reduce((n, cell) => n + Number(cell.textContent), 0),
  ).toBe(25);
});

it('keeps an inaccessible timetable distinct from an empty timetable in the grade editor', async () => {
  m.view = 'edit';
  vi.mocked(loadAnalytics).mockResolvedValue({ ...empty, courseSourcesIncomplete: true });
  render(<Page />);
  await screen.findByText('學習資料尚未完整讀取');
  expect(screen.queryByText('目前課表尚無課程')).toBeNull();
  expect(screen.getByRole('button', { name: '重新讀取' })).toBeTruthy();
});
