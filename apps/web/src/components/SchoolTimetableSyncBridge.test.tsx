// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SchoolTimetableSyncBridge } from './SchoolTimetableSyncBridge';

const state = vi.hoisted(() => ({
  selected: { loading: false, catalogStatus: 'ready', selectedSchoolId: 'pu' },
  scope: { canPrepareSchoolDraft: true, scope: { owner: 'platform:pa_alice', schoolId: 'pu' } },
  timetable: { ecampus: null as unknown },
  write: vi.fn(),
}));
vi.mock('./SelectedSchoolProvider', () => ({ useOptionalSelectedSchool: () => state.selected }));
vi.mock('@/lib/usePersonalImports', () => ({ usePersonalImportScope: () => state.scope }));
vi.mock('@/lib/useSchoolTimetable', () => ({ useSchoolTimetable: () => state.timetable }));
vi.mock('@/lib/puTimetableAutoWrite', () => ({ writeSchoolTimetableToPersonal: state.write }));

const revision = 'a'.repeat(32);
const records = [{ id: 'auto-pu-ecampus-' + 'a'.repeat(64), kind: 'timetable', academicYear: '115', semester: '1' }];
function snapshot(overrides = {}) {
  return { revision, partial: false, semester: '115-1', records,
    expiresAt: '2026-12-17T06:00:00.000Z', ...overrides };
}
function publish(value: ReturnType<typeof snapshot> | null, visibleRevision: string | undefined = revision) {
  state.timetable.ecampus = { revision: visibleRevision, view: { snapshot: value } };
}

beforeEach(() => {
  vi.setSystemTime(new Date('2026-12-17T00:20:00.000Z'));
  state.selected = { loading: false, catalogStatus: 'ready', selectedSchoolId: 'pu' };
  state.scope = { canPrepareSchoolDraft: true, scope: { owner: 'platform:pa_alice', schoolId: 'pu' } };
  state.write.mockReset().mockResolvedValue({ added: 1, kept: 0 });
  publish(null);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('persists the account-scoped login result from the homepage without mounting the timetable page', async () => {
  const home = () => <><SchoolTimetableSyncBridge /><main>首頁</main></>;
  const view = render(home());
  expect(state.write).not.toHaveBeenCalled();
  publish(snapshot());
  view.rerender(home());
  await waitFor(() => expect(state.write).toHaveBeenCalledWith(
    { owner: 'platform:pa_alice', schoolId: 'pu' },
    records,
    { revision, signal: expect.any(AbortSignal) },
  ));
  await act(async () => {});
  publish(snapshot());
  view.rerender(home());
  expect(state.write).toHaveBeenCalledTimes(1);
});

it.each([
  { partial: true }, { semester: '114-2' }, { semester: null },
  { expiresAt: '2026-12-17T00:19:00.000Z' }, { revision: 'b'.repeat(32) },
])('does not persist a partial, stale or unverified snapshot (%j)', overrides => {
  publish(snapshot(overrides));
  render(<SchoolTimetableSyncBridge />);
  expect(state.write).not.toHaveBeenCalled();
});

it('cancels a pending write when identity becomes unconfirmed', () => {
  state.write.mockReturnValue(new Promise(() => {}));
  publish(snapshot());
  const view = render(<SchoolTimetableSyncBridge />);
  expect(state.write).toHaveBeenCalledTimes(1);
  const signal = state.write.mock.calls[0][2].signal as AbortSignal;
  state.scope = { canPrepareSchoolDraft: false, scope: { owner: 'platform:pa_bob', schoolId: 'pu' } };
  view.rerender(<SchoolTimetableSyncBridge />);
  expect(signal.aborted).toBe(true);
  expect(state.write).toHaveBeenCalledTimes(1);
});
