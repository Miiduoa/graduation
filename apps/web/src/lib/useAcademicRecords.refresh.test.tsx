import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AcademicConnectionError } from './academicClient';
import type { AcademicRefreshEnvironment } from './academicRefreshController';
import { useAcademicRecords } from './useAcademicRecords';

const state = vi.hoisted(() => ({
  load: vi.fn(),
  timers: new Map<number, () => void>(),
  nextTimer: 0,
}));

vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: { uid: 'student-a' }, loading: false }),
}));
vi.mock('./academicClient', () => ({
  AcademicConnectionError: class extends Error {
    constructor(public readonly reason: string) { super(reason); }
  },
  loadAcademicRecords: state.load,
}));
vi.mock('./academicRefreshController', async original => ({
  ...(await original<typeof import('./academicRefreshController')>()),
  browserAcademicRefreshEnvironment: (): AcademicRefreshEnvironment => ({
    now: () => Date.now(),
    visible: () => true,
    online: () => true,
    schedule(callback) {
      state.nextTimer += 1;
      state.timers.set(state.nextTimer, callback);
      return state.nextTimer;
    },
    cancel(timer) { state.timers.delete(timer); },
    subscribe: () => () => {},
  }),
}));

const snapshot = {
  ownerUid: 'student-a', schoolId: 'pu', fetchedAt: '2026-12-14T00:00:00.000Z',
  records: { grades: [] },
};

function fireTimers() {
  for (const [id, callback] of [...state.timers]) {
    state.timers.delete(id);
    callback();
  }
}

beforeEach(() => {
  state.timers.clear();
  state.load.mockReset().mockResolvedValue(snapshot);
});

it('asks the school only for a user refresh, never for the initial or automatic reads', async () => {
  const { result } = renderHook(() => useAcademicRecords('grades', true, 'pu', true));
  await waitFor(() => expect(result.current.state?.status).toBe('ready'));
  expect(state.load).toHaveBeenCalledTimes(1);
  expect(state.load.mock.calls[0]).toEqual(['grades', 'student-a', 'pu']);

  await act(async () => { await result.current.refresh(); });
  expect(state.load).toHaveBeenCalledTimes(2);
  expect(state.load.mock.calls[1]).toEqual(['grades', 'student-a', 'pu', { refresh: true }]);

  await act(async () => { fireTimers(); });
  await waitFor(() => expect(state.load).toHaveBeenCalledTimes(3));
  expect(state.load.mock.calls[2]).toEqual(['grades', 'student-a', 'pu']);
  expect(state.load.mock.calls.filter(call => call.length > 3)).toHaveLength(1);
});

it.each(['unsaved', 'disabled'] as const)(
  'stops automatic reads after %s until the user refreshes',
  async (reason) => {
    state.load.mockRejectedValueOnce(new AcademicConnectionError(reason));
    const { result } = renderHook(() => useAcademicRecords('grades', true, 'pu', true));
    await waitFor(() => expect(result.current.state?.reason).toBe(reason));
    await waitFor(() => expect(result.current.automaticStatus).toBe('blocked'));
    expect(state.timers.size).toBe(0);
    await act(async () => { fireTimers(); });
    expect(state.load).toHaveBeenCalledTimes(1);

    await act(async () => { await result.current.refresh(); });
    expect(state.load).toHaveBeenCalledTimes(2);
    expect(state.load.mock.calls[1]).toEqual(['grades', 'student-a', 'pu', { refresh: true }]);
    expect(result.current.state?.status).toBe('ready');
  },
);

it('does not carry a refresh that joined an in-flight read into the next automatic read', async () => {
  let release!: (value: typeof snapshot) => void;
  state.load.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const { result } = renderHook(() => useAcademicRecords('grades', true, 'pu', true));
  await waitFor(() => expect(state.load).toHaveBeenCalledTimes(1));

  let joined!: Promise<void>;
  act(() => { joined = result.current.refresh(); });
  await act(async () => {
    release(snapshot);
    await joined;
  });
  expect(state.load).toHaveBeenCalledTimes(1);

  await act(async () => { fireTimers(); });
  await waitFor(() => expect(state.load).toHaveBeenCalledTimes(2));
  expect(state.load.mock.calls[1]).toEqual(['grades', 'student-a', 'pu']);
});
