import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanCourse, cleanMeta } from '@campus/shared';
import { PersonalTimetable } from './PersonalTimetable';

const state = vi.hoisted(() => ({
  school: null as unknown,
  write: vi.fn(),
  load: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: { uid: 'school_alice' }, loading: false }),
  useOptionalAuth: () => null,
}));
vi.mock('@/components/TronClassConnectProvider', () => ({ useTronClassConnectEnabled: () => true }));
vi.mock('@/features/nuni/Session', async original => ({
  ...(await original<typeof import('@/features/nuni/Session')>()),
  useOptionalNuniSession: () => ({
    session: { platformAccountId: 'pa_alice', context: 'a'.repeat(43) },
    loading: false, pendingLogout: false, error: '', refresh: vi.fn(),
  }),
}));
vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({ scope: { owner: 'platform:pa_alice', schoolId: 'pu' },
    scopeKey: 'pa_alice:pu', loading: false, schoolName: '靜宜大學' }),
  usePersonalImports: () => ({ records: [], error: '', loading: false, ready: true }),
}));
vi.mock('@/lib/useAcademicRecords', () => ({ useAcademicRecords: () => ({ state: null }) }));
vi.mock('@/lib/timetable/friends', () => ({ listAcceptedFriends: async () => [] }));
vi.mock('@/lib/timetable/store', () => ({
  loadPersonalTimetable: state.load, savePersonalTimetable: vi.fn(),
  listMyMeetups: async () => [], loadFriendTimetable: vi.fn(), createMeetup: vi.fn(), respondMeetup: vi.fn(), createServerShare: vi.fn(),
  TimetableCloudSaveError: class extends Error {},
  TIMETABLE_DEVICE_ONLY_STORED_COPY: '已儲存', TIMETABLE_DEVICE_ONLY_SUBMIT_COPY: '儲存',
}));
vi.mock('@/lib/useSchoolTimetable', () => ({ useSchoolTimetable: () => state.school }));
vi.mock('@/lib/puTimetableAutoWrite', () => ({ writeSchoolTimetableToPersonal: state.write }));

const A = 'a'.repeat(32), B = 'b'.repeat(32);
const FETCHED = '2026-12-14T00:00:00.000Z';
const ROWS = [{
  id: `auto-pu-ecampus-${'c'.repeat(64)}`, kind: 'timetable', title: '資料庫', schoolId: 'pu',
  academicYear: '115', semester: '1', courseCode: 'DB101', dayOfWeek: 2, startPeriod: 3, endPeriod: 4,
  startTime: '10:10', endTime: '12:00', location: '主顧 301',
  source: { type: 'file', name: 'E 校園', line: 1, rawText: '' }, batchId: 'pu-ecampus', importedAt: FETCHED,
}];

function school(revision: string, summary: Record<string, unknown> | null) {
  return {
    records: [], loading: false, updating: false, error: '', connected: true, emptySchedule: false,
    revision, fetchedAt: FETCHED, phase: 'ready', view: { phase: 'ready' }, source: 'pu-ecampus',
    ecampus: { records: ROWS, revision, fetchedAt: FETCHED },
    loginImport: summary ? { summary, receivedAt: FETCHED } : null,
    reload: vi.fn(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.load.mockReset().mockResolvedValue({
    schoolId: 'pu', courses: [cleanCourse({ id: 'own', name: '自己新增的課', day: 2, start: 1, end: 2 })],
    meta: cleanMeta(), shareWithFriends: false, updatedAt: FETCHED,
  });
  state.write.mockReset().mockResolvedValue(null);
  state.school = school(A, null);
});
afterEach(() => cleanup());

it('says plainly what the login brought in when everything was read', async () => {
  state.school = school(A, { timetable: 'saved', courseCount: 12, creditAudit: 'saved', gradeHistory: 'saved', gradeCount: 40 });
  render(<PersonalTimetable />);
  const line = await screen.findByText('已帶入 12 門課、學分試算和歷年成績');
  expect(line.getAttribute('role')).toBe('status');
  expect(screen.getByRole('button', { name: '重新讀取校方課表' })).toBeTruthy();
});

it('lists what is missing and how to retry without logging in again', async () => {
  state.school = school(A, { timetable: 'saved', courseCount: 12, creditAudit: 'missing', gradeHistory: 'missing', gradeCount: 0 });
  render(<PersonalTimetable />);
  const line = await screen.findByText(
    '已帶入 12 門課。歷年成績這次沒讀到，到成績頁按「更新資料」就能再讀一次，不用重新登入。' +
      '學分試算這次沒讀到，到學分試算頁按更新就能再讀一次，不用重新登入。',
  );
  expect(line.getAttribute('role')).toBe('status');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('points to the school timetable button when only the timetable is missing', async () => {
  state.school = school(A, { timetable: 'missing', courseCount: 0, creditAudit: 'saved', gradeHistory: 'saved', gradeCount: 40 });
  render(<PersonalTimetable />);
  const line = await screen.findByText(
    '已帶入學分試算和歷年成績。課表這次沒讀到，按「重新讀取校方課表」就能再試一次，不用重新登入。',
  );
  expect(line.getAttribute('role')).toBe('status');
  expect(screen.getByRole('button', { name: '重新讀取校方課表' })).toBeTruthy();
});

it('shows no import line when nothing came in', async () => {
  state.school = school(A, { timetable: 'missing', courseCount: 0, creditAudit: 'missing', gradeHistory: 'missing', gradeCount: 0 });
  render(<PersonalTimetable />);
  await screen.findByRole('button', { name: '重新讀取校方課表' });
  expect(screen.queryByText(/已帶入/)).toBeNull();
});

it('writes the school timetable into the personal timetable once per revision', async () => {
  state.write.mockResolvedValue({ added: 2, kept: 0 });
  const rendered = render(<PersonalTimetable />);
  await waitFor(() => expect(state.write).toHaveBeenCalledTimes(1));
  expect(state.write).toHaveBeenCalledWith(
    { owner: 'platform:pa_alice', schoolId: 'pu' }, ROWS,
    { revision: A, signal: expect.any(AbortSignal) },
  );
  expect((await screen.findByText('已把 2 門課加進你的課表，之後可以自己修改。')).getAttribute('role')).toBe('status');

  state.school = school(A, null);
  rendered.rerender(<PersonalTimetable />);
  await screen.findByText('已把 2 門課加進你的課表，之後可以自己修改。');
  expect(state.write).toHaveBeenCalledTimes(1);

  state.write.mockResolvedValue({ added: 0, kept: 2 });
  state.school = school(B, null);
  rendered.rerender(<PersonalTimetable />);
  await waitFor(() => expect(state.write).toHaveBeenCalledTimes(2));
  expect(state.write.mock.calls[1][2]).toMatchObject({ revision: B });
  await waitFor(() => expect(screen.queryByText(/已把 .* 門課加進你的課表/)).toBeNull());
  const signal = state.write.mock.calls[1][2].signal as AbortSignal;
  rendered.unmount();
  expect(signal.aborted).toBe(true);
});
