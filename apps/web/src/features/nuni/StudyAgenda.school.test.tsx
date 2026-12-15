import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import type { TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { StudyAgenda } from './StudyAgenda';
import type { StudyAgendaFilter } from './studyNavigation';
const state = vi.hoisted(() => ({
  push: vi.fn(),
  selectedSchool: null as { id: string; code: string } | null,
  load: vi.fn(),
  refresh: vi.fn(),
  planner: vi.fn(),
}));
vi.mock('./StudyWorkloadPlanner', () => ({ StudyWorkloadPlanner: (props: unknown) => { state.planner(props); return <section aria-label="課業時間安排" />; } }));
vi.mock('@/lib/usePersonalImports', () => ({ usePersonalImportScope: () => ({ scope: { owner: 'test', schoolId: 'pu' }, loading: false }), usePersonalImports: () => ({ ready: true, records: [] }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: state.push }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => state.selectedSchool
    ? { selectedSchool: state.selectedSchool, loading: false, catalogStatus: 'ready' }
    : null,
}));
vi.mock('./CourseUI', () => ({ useClasses: () => ({}) }));
vi.mock('./Session', () => ({ useNuniSession: () => ({ refresh: state.refresh }) }));
vi.mock('@/lib/useMaterialClientState', () => ({ useClientNow: () => Date.parse('2026-12-11T08:00:00+08:00') }));
vi.mock('@campus/shared/src/nuniStudyAgenda', async () => ({
  ...(await vi.importActual<typeof import('@campus/shared/src/nuniStudyAgenda')>('@campus/shared/src/nuniStudyAgenda')),
  loadNuniStudyAgenda: state.load,
}));
const workspace = { id: 'cw_1', title: '平台課程', state: 'active' as const, memberRole: 'student' as const };
const localTask: NuniStudyTask = { id: 'a_1', kind: 'assignment', courseId: workspace.id, courseTitle: workspace.title, title: '平台待交作業', dueAt: '2026-12-13T12:00:00+08:00', state: 'open', submittedAt: null, reviewedAt: null, feedback: null };
const snapshot: TronClassSnapshot = {
  revision: 'a'.repeat(32), fetchedAt: '2026-12-11T00:00:00.000Z', partial: false, errors: [], announcements: [], materials: [],
  courses: [{ id: 41, name: '學校資料庫', code: 'DB41', teachers: [], semester: '115-1', status: 'ongoing', href: '', courseRole: 'student' }],
  homework: [
    { id: 1, courseId: 41, courseName: '學校資料庫', title: '學校待交作業', submitted: false, deadline: '2026-12-12T12:00:00+08:00', deadlineLabel: '', description: '', href: '' },
    { id: 2, courseId: 41, courseName: '學校資料庫', title: '學校待確認作業', submitted: null, deadline: '2026-12-10T12:00:00+08:00', deadlineLabel: '', description: '', href: '' },
    { id: 3, courseId: 41, courseName: '學校資料庫', title: '學校已交作業', submitted: true, deadline: '2026-12-09T12:00:00+08:00', deadlineLabel: '', description: '', href: '' },
  ],
};
function coursework(school: TronClassSnapshot | null, phase: 'ready' | 'checking' | 'reading' | 'error' = 'ready') {
  return { view: { phase, snapshot: school, message: '', reconnect: false,
    connection: { schoolId: 'pu' as const, connected: true, revision: school?.revision ?? 'a'.repeat(32),
      account: 'student', userName: 'Student', expiresAt: null } }, load: vi.fn(async () => {}) };
}
function Harness({ school = snapshot }: { school?: TronClassSnapshot }) {
  const [filter, setFilter] = useState<StudyAgendaFilter>('pending');
  return <StudyAgenda workspaces={[workspace]} schoolCoursework={coursework(school)} filter={filter} onFilter={setFilter} context="" />;
}
beforeEach(() => {
  state.push.mockReset();
  state.selectedSchool = null;
  window.history.replaceState({}, '', '/classroom');
  state.load.mockReset().mockResolvedValue({ tasks: [localTask], workspaces: [workspace], studiedCourseCount: 1, failedCourseIds: [], limitedCourseIds: [] });
});

it('shows both sources in one agenda, with each school task as one full-row link to its bound course destination', async () => {
  render(<Harness />);
  await screen.findByRole('link', { name: /平台待交作業/ });
  expect(screen.getAllByRole('heading', { name: '課業待辦' })).toHaveLength(1);
  const school = screen.getByRole('link', { name: /學校待交作業/ });
  const row = school.closest('li')!;
  expect(within(row).getAllByRole('link')).toEqual([school]);
  expect(within(row).getByText('查看作業').closest('a')).toBe(school);
  expect(within(school).getByText('學校資料庫')).toBeTruthy();
  const description = document.getElementById(school.getAttribute('aria-describedby')!);
  expect(description?.textContent).toContain('待繳交');
  school.focus();
  expect(document.activeElement).toBe(school);
  expect(school.getAttribute('href')).toBe('/classroom/school/41?campus=pu&homework=1&revision=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  expect(school.getAttribute('target')).toBeNull();
  expect(screen.queryByRole('link', { name: /學校待確認作業/ })).toBeNull();
  expect(screen.queryByRole('link', { name: /學校已交作業/ })).toBeNull();
  expect(state.load).toHaveBeenCalledWith(expect.anything(), [workspace], expect.anything());
});

it('keeps unknown status distinct and never invents a receipt timestamp for a school submission', async () => {
  render(<Harness />);
  await screen.findByRole('link', { name: /平台待交作業/ });
  fireEvent.click(screen.getByRole('button', { name: '查看待確認作業' }));
  const unknown = screen.getByRole('link', { name: /學校待確認作業/ }).closest('li')!;
  expect(unknown.textContent).toContain('繳交狀態待確認');
  expect(unknown.textContent).not.toContain('已停止收件');
  fireEvent.click(within(screen.getByRole('group', { name: '篩選課業待辦' })).getByRole('button', { name: /已繳交／作答/ }));
  const submitted = screen.getByRole('link', { name: /學校已交作業/ }).closest('li')!;
  expect(submitted.textContent).toContain('已繳交');
  expect(submitted.textContent).not.toContain('繳交紀錄：');
  expect(screen.queryByRole('link', { name: /學校待確認作業/ })).toBeNull();
});

it('filters school tasks by a namespaced course key without sending it to the nuni API', async () => {
  render(<Harness />);
  await screen.findByRole('link', { name: /平台待交作業/ });
  fireEvent.change(screen.getByRole('combobox', { name: '待辦課程' }), { target: { value: 'school:pu:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:41' } });
  expect(screen.getByRole('link', { name: /學校待交作業/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /平台待交作業/ })).toBeNull();
  expect(state.planner.mock.calls.at(-1)?.[0]).toMatchObject({ schoolCourseId: 41, tasks: [] });
  await waitFor(() => expect(state.load).toHaveBeenCalledWith(expect.anything(), [workspace], expect.anything()));
});

it('keeps school tasks visible when the nuni agenda read fails', async () => {
  state.load.mockRejectedValue(new Error('unavailable'));
  render(<Harness />);
  await screen.findByRole('alert');
  expect(screen.getByRole('link', { name: /學校待交作業/ })).toBeTruthy();
});


it('does not claim all work is complete when the nuni agenda failed and school work is submitted', async () => {
  state.load.mockRejectedValue(new Error('unavailable'));
  render(<Harness school={{ ...snapshot, homework: [snapshot.homework[2]] }} />);
  await screen.findByRole('alert');
  expect(screen.queryByRole('heading', { name: '目前沒有待完成的項目' })).toBeNull();
  expect(screen.getByRole('heading', { name: '已載入的項目中沒有符合的待辦' })).toBeTruthy();
});

it('does not claim completion when the independent course directory is incomplete', async () => {
  state.load.mockResolvedValue({ tasks: [], workspaces: [], studiedCourseCount: 0, failedCourseIds: [], limitedCourseIds: [] });
  render(<StudyAgenda workspaces={[]} schoolCoursework={coursework({ ...snapshot, homework: [snapshot.homework[2]] })}
    platformIncomplete filter="pending" onFilter={vi.fn()} context="" />);
  expect(await screen.findByRole('heading', { name: '已載入的項目中沒有符合的待辦' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '目前沒有待完成的項目' })).toBeNull();
});

it('offers one deadline export for both sources and resets selections when changing course scope', async () => {
  render(<Harness />);
  fireEvent.click(await screen.findByRole('button', { name: '匯出未繳期限 ICS' }));
  expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  fireEvent.click(screen.getByRole('checkbox', { name: /靜宜大學 TronClass.*學校待交作業/ }));
  fireEvent.click(screen.getByRole('button', { name: '預覽已選 1 項' }));
  expect(screen.getByLabelText('期限匯出預覽').textContent).toContain('學校待交作業');
  fireEvent.change(screen.getByRole('combobox', { name: '待辦課程' }), { target: { value: 'school:pu:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:41' } });
  expect(screen.queryByRole('button', { name: '下載 ICS' })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: '匯出未繳期限 ICS' }));
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  expect(screen.getByRole('checkbox', { name: /學校待交作業/ })).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: /平台待交作業/ })).toBeNull();
});

it('allows an explicitly partial school export when the independent nuni agenda fails', async () => {
  state.load.mockRejectedValue(new Error('unavailable'));
  render(<Harness />);
  await screen.findByRole('alert');
  fireEvent.click(await screen.findByRole('button', { name: '匯出未繳期限 ICS' }));
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect(screen.getByRole('checkbox', { name: /學校待交作業/ })).toBeTruthy();
  expect(screen.getByText(/部分課程讀取失敗或達到來源上限/)).toBeTruthy();
});

it('clears export choices and preview when the school binding revision changes', async () => {
  const workspaces = [workspace];
  const view = render(<StudyAgenda workspaces={workspaces} schoolCoursework={coursework(snapshot)} filter="pending" onFilter={vi.fn()} context="" />);
  fireEvent.click(await screen.findByRole('button', { name: '匯出未繳期限 ICS' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /學校待交作業/ }));
  fireEvent.click(screen.getByRole('button', { name: '預覽已選 1 項' }));
  view.rerender(<StudyAgenda workspaces={workspaces} schoolCoursework={coursework({ ...snapshot, revision: 'b'.repeat(32) })} filter="pending" onFilter={vi.fn()} context="" />);
  expect(screen.queryByRole('button', { name: '下載 ICS' })).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '匯出未繳期限 ICS' }));
  expect(screen.getByRole('button', { name: '預覽已選 0 項' }).hasAttribute('disabled')).toBe(true);
  expect((screen.getByRole('checkbox', { name: /學校待交作業/ }) as HTMLInputElement).checked).toBe(false);
});

it('retires school rows and export choices while checking, even when a caller retains the previous snapshot', async () => {
  const workspaces = [workspace];
  const ready = coursework(snapshot);
  const view = render(<StudyAgenda workspaces={workspaces} schoolCoursework={ready} filter="pending" onFilter={vi.fn()} context="" />);
  fireEvent.click(await screen.findByRole('button', { name: '匯出未繳期限 ICS' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /學校待交作業/ }));
  fireEvent.click(screen.getByRole('button', { name: '預覽已選 1 項' }));
  expect(state.planner.mock.calls.at(-1)?.[0].school).toBe(ready);
  view.rerender(<StudyAgenda workspaces={workspaces} schoolCoursework={coursework(snapshot, 'checking')} filter="pending" onFilter={vi.fn()} context="" />);
  expect(screen.queryByRole('link', { name: /學校待交作業/ })).toBeNull();
  expect(screen.queryByRole('button', { name: '下載 ICS' })).toBeNull();
  expect(screen.getByRole('link', { name: /平台待交作業/ })).toBeTruthy();
  view.rerender(<StudyAgenda workspaces={workspaces} schoolCoursework={ready} filter="pending" onFilter={vi.fn()} context="" />);
  fireEvent.click(screen.getByRole('button', { name: '匯出未繳期限 ICS' }));
  expect((screen.getByRole('checkbox', { name: /學校待交作業/ }) as HTMLInputElement).checked).toBe(false);
  expect(screen.queryByRole('button', { name: '下載 ICS' })).toBeNull();
});

it('does not treat unknown course roles as an empty confirmed school agenda', async () => {
  const unknown = { ...snapshot, courses: snapshot.courses.map(course => ({ ...course, courseRole: 'unknown' as const })) };
  render(<StudyAgenda workspaces={[]} schoolCoursework={coursework(unknown)} filter="pending" onFilter={vi.fn()} context="" />);
  expect(await screen.findByText(/部分學校課程的修課身分尚未確認/)).toBeTruthy();
  expect(screen.queryByRole('link', { name: /學校待交作業/ })).toBeNull();
  expect(screen.queryByRole('heading', { name: '目前沒有待完成的項目' })).toBeNull();
});

it('opens preparation for school homework without offering it for submitted work', async () => {
  state.selectedSchool = { id: 'pu', code: 'PU' };
  window.history.replaceState({}, '', '/classroom?campus=pu&schoolId=nthu&school=NTHU&task=all&taskProfile=merchant');
  render(<Harness />);
  const prepare = await screen.findByRole('button', { name: '安排準備時間，學校待交作業' });
  expect(state.push).not.toHaveBeenCalled();
  fireEvent.click(prepare);
  expect(state.push).toHaveBeenCalledOnce();
  const destination = new URL(state.push.mock.calls[0][0], window.location.origin);
  expect(destination.pathname).toBe('/ai-assistant');
  expect([...destination.searchParams]).toEqual([
    ['q', '幫我安排時間準備「學校待交作業」'],
    ['schoolId', 'pu'], ['campus', 'pu'], ['school', 'PU'],
  ]);
  expect(destination.hash).toBe('');
  fireEvent.click(within(screen.getByRole('group', { name: '篩選課業待辦' })).getByRole('button', { name: /已繳交／作答/ }));
  expect(screen.getByRole('link', { name: /學校已交作業/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /安排準備時間/ })).toBeNull();
});
