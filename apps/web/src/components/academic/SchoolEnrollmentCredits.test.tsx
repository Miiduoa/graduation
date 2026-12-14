import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SchoolEnrollmentCredits } from './SchoolEnrollmentCredits';
import type { PuTimetableSnapshot } from '@/lib/puTimetable';
import { puTimetableToRecords } from '@/lib/puTimetable';
import type { SavedTronClassTimetable } from '@/lib/tronClassTimetableSnapshot';

const state = vi.hoisted(() => ({
  schoolId: 'pu', user: { uid: 'alice', isAnonymous: false } as { uid: string; isAnonymous: boolean } | null,
  loading: false, error: '', updating: false, connected: true, revision: 'a'.repeat(32),
  semester: '1151' as string | null, partial: false,
  records: [] as ReturnType<typeof puTimetableToRecords>,
  tronclass: null as SavedTronClassTimetable | null,
  reload: vi.fn(async () => {}),
}));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => ({ user: state.user, loading: false, error: null }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('schoolId=' + state.schoolId) }));
vi.mock('@/lib/useCampusBrowseContext', () => ({ useCampusBrowseContext: () => ({ status: 'ready', schoolId: state.schoolId }) }));
vi.mock('@/lib/useMaterialClientState', () => ({ useClientNow: () => Date.parse('2026-12-14T00:00:00Z') }));
vi.mock('@/lib/useSchoolTimetable', () => ({ useSchoolTimetable: () => ({
  connected: state.connected, loading: state.loading, updating: state.updating, error: state.error,
  revision: state.connected ? state.revision : undefined, reload: state.reload,
  ecampus: { connected: state.connected, revision: state.connected ? state.revision : undefined,
    view: { snapshot: { revision: state.revision, records: state.records, semester: state.semester, partial: state.partial } } },
  view: { phase: state.connected ? 'ready' : 'disconnected', message: '',
    connection: { connected: state.connected, schoolId: 'pu', revision: state.revision, expiresAt: '2027-01-01T00:00:00Z' },
    snapshot: state.tronclass },
}) }));

const snapshot = (courses: PuTimetableSnapshot['courses']): PuTimetableSnapshot => ({
  kind: 'pu-timetable', ownerUid: 'alice', schoolId: 'pu', revision: state.revision,
  fetchedAt: '2026-12-14T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z', semester: '1151', partial: false, courses,
});
beforeEach(() => {
  state.schoolId = 'pu'; state.user = { uid: 'alice', isAnonymous: false };
  state.connected = true; state.loading = false; state.updating = false; state.error = '';
  state.semester = '1151'; state.partial = false; state.tronclass = null; state.reload.mockClear();
  state.records = puTimetableToRecords(snapshot([
    { code: 'DB101', name: '資料庫', credit: 3, meetings: [
      { dayOfWeek: 2, startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00', location: 'A' },
      { dayOfWeek: 4, startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00', location: 'B' },
    ] }, { code: 'SL101', name: '服務學習', credit: 0, meetings: [] },
  ]));
});
it('shows school credits once per course and updates only when the user asks', () => {
  const view = render(<SchoolEnrollmentCredits />);
  const region = screen.getByRole('region', { name: '本學期選課學分' });
  expect(within(region).getByText('3 學分')).toBeTruthy();
  expect(within(region).getAllByRole('row')).toHaveLength(3);
  expect(within(region).getByRole('row', { name: '服務學習 0' })).toBeTruthy();
  expect(within(region).queryByText(/已取得學分/)).toBeNull();
  view.rerender(<SchoolEnrollmentCredits />);
  expect(state.reload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '更新課表與學分' }));
  expect(state.reload).toHaveBeenCalledTimes(1);
  expect(state.reload).toHaveBeenCalledWith({ includeTronClass: true });
});
it('keeps missing credit explicit and does not show a complete semester total', () => {
  state.records.push(...puTimetableToRecords(snapshot([{ code: 'MISSING', name: '專題', meetings: [] }])));
  render(<SchoolEnrollmentCredits />);
  expect(screen.getByRole('row', { name: '專題 未提供' })).toBeTruthy();
  expect(screen.getByText('已讀取學分')).toBeTruthy();
  expect(screen.queryByText('本學期總學分')).toBeNull();
  expect(screen.getByText('本學期學分尚未完整讀取，請更新課表。')).toBeTruthy();
});
it('hides stored school credit data immediately on logout and campus changes', () => {
  const view = render(<SchoolEnrollmentCredits />);
  state.user = null; view.rerender(<SchoolEnrollmentCredits />);
  expect(screen.queryByText('資料庫')).toBeNull();
  state.user = { uid: 'alice', isAnonymous: false }; state.schoolId = 'other'; view.rerender(<SchoolEnrollmentCredits />);
  expect(screen.queryByRole('region', { name: '本學期選課學分' })).toBeNull();
});
it('hides a disconnected snapshot and offers the existing timetable connection route', () => {
  state.connected = false;
  render(<SchoolEnrollmentCredits />);
  expect(screen.queryByText('資料庫')).toBeNull();
  expect(screen.getByText('尚未取得')).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看課表連線' }).getAttribute('href')).toBe('/timetable?schoolId=pu&campus=pu');
});
it('shows loading and refresh failures without creating earned credit data', () => {
  state.loading = true;
  const view = render(<SchoolEnrollmentCredits />);
  expect(screen.getByText('正在讀取選課學分…')).toBeTruthy();
  state.loading = false; state.error = '課表更新逾時'; view.rerender(<SchoolEnrollmentCredits />);
  expect(screen.getByText('課表更新逾時')).toBeTruthy();
  expect(screen.getByText('3 學分')).toBeTruthy();
});
