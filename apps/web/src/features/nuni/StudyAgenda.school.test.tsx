import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import type { TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { StudyAgenda } from './StudyAgenda';
import type { StudyAgendaFilter } from './studyNavigation';
const state = vi.hoisted(() => ({ load: vi.fn(), refresh: vi.fn() }));
vi.mock('@/lib/usePersonalImports', () => ({ usePersonalImportScope: () => ({ scope: { owner: 'test', schoolId: 'pu' }, loading: false }), usePersonalImports: () => ({ ready: true, records: [] }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));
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
function Harness({ school = snapshot }: { school?: TronClassSnapshot }) {
  const [filter, setFilter] = useState<StudyAgendaFilter>('pending');
  return <StudyAgenda workspaces={[workspace]} schoolSnapshot={school} filter={filter} onFilter={setFilter} context="" />;
}
beforeEach(() => {
  window.history.replaceState({}, '', '/classroom');
  state.load.mockReset().mockResolvedValue({ tasks: [localTask], workspaces: [workspace], studiedCourseCount: 1, failedCourseIds: [], limitedCourseIds: [] });
});

it('shows both sources in one agenda, with school tasks opening their native course destination', async () => {
  render(<Harness />);
  await screen.findByRole('link', { name: /平台待交作業/ });
  expect(screen.getAllByRole('heading', { name: '課業待辦' })).toHaveLength(1);
  const school = screen.getByRole('link', { name: /學校待交作業/ });
  expect(school.getAttribute('href')).toBe('/classroom/school/41?campus=pu&homework=1');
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
  fireEvent.change(screen.getByRole('combobox', { name: '待辦課程' }), { target: { value: 'school:pu:41' } });
  expect(screen.getByRole('link', { name: /學校待交作業/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /平台待交作業/ })).toBeNull();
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
  render(<StudyAgenda workspaces={[]} schoolSnapshot={{ ...snapshot, homework: [snapshot.homework[2]] }}
    platformIncomplete filter="pending" onFilter={vi.fn()} context="" />);
  expect(await screen.findByRole('heading', { name: '已載入的項目中沒有符合的待辦' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '目前沒有待完成的項目' })).toBeNull();
});
