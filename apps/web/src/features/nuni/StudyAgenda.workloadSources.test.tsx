import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { StudyAgenda } from './StudyAgenda';

const state = vi.hoisted(() => ({ load: vi.fn(), planner: vi.fn() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({ scope: { owner: 'platform:student', schoolId: 'pu' }, loading: false }),
  usePersonalImports: () => ({ ready: true, records: [] }),
}));
vi.mock('./CourseUI', () => ({ useClasses: () => ({}) }));
vi.mock('./Session', () => ({ useNuniSession: () => ({ refresh: () => {} }) }));
vi.mock('@/lib/useMaterialClientState', () => ({ useClientNow: () => Date.parse('2026-12-11T09:00:00+08:00') }));
vi.mock('@campus/shared/src/nuniStudyAgenda', async () => ({
  ...(await vi.importActual<typeof import('@campus/shared/src/nuniStudyAgenda')>('@campus/shared/src/nuniStudyAgenda')),
  loadNuniStudyAgenda: state.load,
}));
vi.mock('./StudyWorkloadPlanner', () => ({ StudyWorkloadPlanner: (props: unknown) => {
  state.planner(props);
  return <section aria-label="課業時間安排"><button>安排讀書時間</button></section>;
} }));

beforeEach(() => {
  state.planner.mockClear();
  state.load.mockReset().mockResolvedValue({ tasks: [], workspaces: [], studiedCourseCount: 0,
    failedCourseIds: [], limitedCourseIds: [] });
});

it('opens the workload entry for a school-only student with no nuni memberships', async () => {
  render(<StudyAgenda workspaces={[]} filter="pending" onFilter={() => {}} context="" />);
  expect(screen.getByRole('button', { name: '安排讀書時間' })).toBeTruthy();
  await waitFor(() => expect(state.planner.mock.calls.at(-1)?.[0]).toMatchObject({ tasks: [], loading: false }));
});

it('retains incomplete platform coverage while keeping the school entry mounted', async () => {
  render(<StudyAgenda workspaces={[]} filter="pending" onFilter={() => {}} context="" platformIncomplete />);
  await waitFor(() => expect(state.planner.mock.calls.at(-1)?.[0])
    .toMatchObject({ tasks: [], platformIncomplete: true, partial: true, loading: false }));
  expect(screen.getByRole('region', { name: '課業時間安排' })).toBeTruthy();
});
