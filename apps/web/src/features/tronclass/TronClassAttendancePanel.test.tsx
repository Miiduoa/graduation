import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TronClassAttendanceSnapshot } from '@campus/shared/src/tronClassAttendance';
import { TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import { TronClassAttendancePanel } from './TronClassAttendancePanel';

const revision = 'a'.repeat(32);
function snapshot(overrides: Partial<TronClassAttendanceSnapshot['sessions'][number]> = {}): TronClassAttendanceSnapshot {
  return { source: 'tronclass', schoolId: 'pu', courseId: 12, revision,
    fetchedAt: '2026-12-11T01:00:00.000Z', sessions: [{
      id: 51, courseId: 12, title: '課堂點名', method: 'number', status: 'pending',
      isOpen: true, startedAt: '2026-12-11T00:50:00.000Z', endsAt: '2026-12-11T01:10:00.000Z',
      canCheckIn: true, blockedReason: null, ...overrides,
    }] };
}
function client() {
  return { attendance: vi.fn().mockResolvedValue(snapshot()), checkInAttendance: vi.fn().mockResolvedValue({
    source: 'tronclass', schoolId: 'pu', courseId: 12, revision, rollcallId: 51,
    outcome: 'confirmed', snapshot: snapshot({ status: 'present', canCheckIn: false }),
  }) };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('TronClass attendance in the course workspace', () => {
  it('requires four digits, preserves leading zeros and shows success only after school confirmation', async () => {
    const api = client();
    const sending = deferred<unknown>();
    api.checkInAttendance.mockReturnValueOnce(sending.promise);
    render(<TronClassAttendancePanel client={api} revision={revision} courseId={12} onConnectionChanged={vi.fn()} />);
    const input = await screen.findByLabelText('課堂點名的點名碼');
    const button = screen.getByRole('button', { name: '簽到：課堂點名' });
    fireEvent.change(input, { target: { value: '012' } });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: '0123' } });
    fireEvent.click(button);
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
    expect(api.checkInAttendance).toHaveBeenCalledWith({ courseId: 12, revision, rollcallId: 51,
      method: 'number', numberCode: '0123', confirmed: true }, expect.any(AbortSignal));
    expect(screen.queryByText('簽到完成。')).toBeNull();
    expect(screen.queryByLabelText('課堂點名的點名碼')).toBeNull();
    await act(async () => sending.resolve({ source: 'tronclass', schoolId: 'pu', courseId: 12, revision,
      rollcallId: 51, outcome: 'confirmed', snapshot: snapshot({ status: 'present', canCheckIn: false }) }));
    expect(await screen.findByText('簽到完成。')).toBeTruthy();
    expect(screen.getByText('已出席')).toBeTruthy();
  });

  it('submits an explicitly requested self-registration without a number code', async () => {
    const api = client();
    api.attendance.mockResolvedValue(snapshot({ method: 'self_registration' }));
    render(<TronClassAttendancePanel client={api} revision={revision} courseId={12} onConnectionChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '簽到：課堂點名' }));
    await screen.findByText('簽到完成。');
    expect(api.checkInAttendance).toHaveBeenCalledWith({ courseId: 12, revision, rollcallId: 51,
      method: 'self_registration', confirmed: true }, expect.any(AbortSignal));
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('reads again after an unknown result without resending the check-in', async () => {
    const api = client();
    api.attendance.mockResolvedValue(snapshot({ method: 'self_registration' }));
    api.checkInAttendance.mockResolvedValue({ source: 'tronclass', schoolId: 'pu', courseId: 12, revision,
      rollcallId: 51, outcome: 'unknown', snapshot: snapshot({ method: 'self_registration' }) });
    render(<TronClassAttendancePanel client={api} revision={revision} courseId={12} onConnectionChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '簽到：課堂點名' }));
    expect(await screen.findByText('校方結果尚未確認，請重新查詢。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
    expect(screen.queryByText('簽到完成。')).toBeNull();
    api.attendance.mockResolvedValue(snapshot({ status: 'present', canCheckIn: false }));
    fireEvent.click(screen.getByRole('button', { name: '重新確認點名結果' }));
    expect(await screen.findByText('已出席')).toBeTruthy();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
    expect(api.attendance).toHaveBeenCalledTimes(2);
  });

  it('clears the old course immediately and ignores its delayed response', async () => {
    const api = client();
    const old = deferred<TronClassAttendanceSnapshot>();
    api.attendance.mockReturnValueOnce(old.promise);
    const props = { client: api, revision, courseId: 12, onConnectionChanged: vi.fn() };
    const page = render(<TronClassAttendancePanel {...props} />);
    const oldSignal = api.attendance.mock.calls[0][1] as AbortSignal;
    api.attendance.mockResolvedValue({ ...snapshot(), courseId: 13, sessions: [] });
    page.rerender(<TronClassAttendancePanel {...props} courseId={13} />);
    expect(oldSignal.aborted).toBe(true);
    await screen.findByText('今天沒有點名紀錄。');
    await act(async () => old.resolve(snapshot()));
    expect(screen.queryByText('課堂點名')).toBeNull();
    expect(api.checkInAttendance).not.toHaveBeenCalled();
  });

  it('keeps a failed source read distinct from an empty attendance list', async () => {
    const api = client();
    api.attendance.mockRejectedValue(new TronClassRequestError('TRONCLASS_READ_TIMEOUT', '校方回應逾時。', 504));
    render(<TronClassAttendancePanel client={api} revision={revision} courseId={12} onConnectionChanged={vi.fn()} />);
    expect((await screen.findByRole('alert')).textContent).toContain('校方回應逾時。');
    expect(screen.queryByText('今天沒有點名紀錄。')).toBeNull();
    expect(api.checkInAttendance).not.toHaveBeenCalled();
  });

  it('clears private state and asks the workspace to recover a replaced school binding', async () => {
    const api = client();
    const changed = vi.fn();
    const reason = new TronClassRequestError('TRONCLASS_BINDING_CHANGED', '連線已變更。', 409);
    render(<TronClassAttendancePanel client={api} revision={revision} courseId={12} onConnectionChanged={changed} />);
    await screen.findByText('課堂點名');
    api.attendance.mockRejectedValue(reason);
    fireEvent.click(screen.getByRole('button', { name: '重新整理點名' }));
    await waitFor(() => expect(changed).toHaveBeenCalledWith(reason));
    expect(screen.queryByText('課堂點名')).toBeNull();
  });

  it('shows a school restriction without presenting a misleading check-in or external link', async () => {
    const api = client();
    api.attendance.mockResolvedValue(snapshot({ method: 'radar', canCheckIn: false,
      blockedReason: '這次點名需要老師指定的近距離驗證。' }));
    render(<TronClassAttendancePanel client={api} revision={revision} courseId={12} onConnectionChanged={vi.fn()} />);
    expect(await screen.findByText('這次點名需要老師指定的近距離驗證。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('foreground attendance reconciliation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  async function show(api: ReturnType<typeof client>, changed = vi.fn()) {
    let page!: ReturnType<typeof render>;
    await act(async () => {
      page = render(<TronClassAttendancePanel client={api} revision={revision} courseId={12} onConnectionChanged={changed} />);
    });
    return page;
  }
  async function advance(ms: number) {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  }

  it('discovers a new teacher rollcall, preserves typed code, and never overlaps reads with a write', async () => {
    const api = client();
    api.attendance.mockResolvedValueOnce({ ...snapshot(), sessions: [] });
    const page = await show(api);
    expect(screen.getByText('今天沒有點名紀錄。')).toBeTruthy();
    await advance(30_000);
    fireEvent.change(screen.getByLabelText('課堂點名的點名碼'), { target: { value: '0123' } });
    const reading = deferred<TronClassAttendanceSnapshot>();
    api.attendance.mockReturnValueOnce(reading.promise);
    await advance(30_000);
    expect((screen.getByLabelText('課堂點名的點名碼') as HTMLInputElement).value).toBe('0123');
    expect((screen.getByRole('button', { name: '簽到：課堂點名' }) as HTMLButtonElement).disabled).toBe(true);
    await advance(60_000);
    expect(api.attendance).toHaveBeenCalledTimes(3);
    await act(async () => reading.resolve(snapshot()));
    expect((screen.getByLabelText('課堂點名的點名碼') as HTMLInputElement).value).toBe('0123');
    const sending = deferred<unknown>();
    api.checkInAttendance.mockReturnValueOnce(sending.promise);
    fireEvent.click(screen.getByRole('button', { name: '簽到：課堂點名' }));
    await advance(60_000);
    expect(api.attendance).toHaveBeenCalledTimes(3);
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
    page.unmount();
    expect((api.checkInAttendance.mock.calls[0][1] as AbortSignal).aborted).toBe(true);
    await advance(60_000);
    expect(api.attendance).toHaveBeenCalledTimes(3);
  });

  it('cancels hidden reads, clears the code, and ignores an obsolete reply after returning', async () => {
    const api = client();
    const page = await show(api);
    fireEvent.change(screen.getByLabelText('課堂點名的點名碼'), { target: { value: '0123' } });
    const old = deferred<TronClassAttendanceSnapshot>();
    api.attendance.mockReturnValueOnce(old.promise);
    await advance(30_000);
    const signal = api.attendance.mock.calls[1][1] as AbortSignal;
    vi.mocked(Object.getOwnPropertyDescriptor(document, 'visibilityState')!.get!).mockReturnValue('hidden');
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(signal.aborted).toBe(true);
    expect((screen.getByLabelText('課堂點名的點名碼') as HTMLInputElement).value).toBe('');
    await advance(90_000);
    expect(api.attendance).toHaveBeenCalledTimes(2);
    api.attendance.mockResolvedValue(snapshot({ title: '目前點名' }));
    vi.mocked(Object.getOwnPropertyDescriptor(document, 'visibilityState')!.get!).mockReturnValue('visible');
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(api.attendance).toHaveBeenCalledTimes(3);
    await act(async () => old.resolve(snapshot({ title: '過期回覆' })));
    expect(screen.getByText('目前點名')).toBeTruthy();
    expect(screen.queryByText('過期回覆')).toBeNull();
    page.unmount();
    act(() => window.dispatchEvent(new Event('focus')));
    await advance(30_000);
    expect(api.attendance).toHaveBeenCalledTimes(3);
  });

  it.each(['number', 'self_registration'] as const)('allows %s retry only after a manual read and another explicit submission', async (method) => {
    const api = client();
    api.attendance.mockResolvedValue(snapshot({ method }));
    api.checkInAttendance.mockResolvedValue({ source: 'tronclass', schoolId: 'pu', courseId: 12, revision,
      rollcallId: 51, outcome: 'unknown', snapshot: snapshot({ method }) });
    await show(api);
    if (method === 'number') fireEvent.change(screen.getByLabelText('課堂點名的點名碼'), { target: { value: '0123' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '簽到：課堂點名' })));
    await advance(30_000);
    expect(screen.queryByRole('button', { name: /再次送出簽到/ })).toBeNull();
    expect(screen.queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '重新確認點名結果' })));
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
    const retry = screen.getByRole('button', { name: '再次送出簽到：課堂點名' });
    if (method === 'number') {
      expect((screen.getByLabelText('課堂點名的點名碼') as HTMLInputElement).value).toBe('');
      expect((retry as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(screen.getByLabelText('課堂點名的點名碼'), { target: { value: '0007' } });
    }
    api.checkInAttendance.mockResolvedValueOnce({ source: 'tronclass', schoolId: 'pu', courseId: 12, revision,
      rollcallId: 51, outcome: 'confirmed', snapshot: snapshot({ status: 'present', canCheckIn: false }) });
    await act(async () => fireEvent.click(retry));
    expect(api.checkInAttendance).toHaveBeenCalledTimes(2);
    expect(api.checkInAttendance).toHaveBeenLastCalledWith({ courseId: 12, revision, rollcallId: 51, method,
      ...(method === 'number' ? { numberCode: '0007' } : {}), confirmed: true }, expect.any(AbortSignal));
    expect(screen.getByText('簽到完成。')).toBeTruthy();
  });

  it('expires an explicit retry using school time even when the device clock is years ahead', async () => {
    vi.setSystemTime(new Date('2040-01-01T00:00:00Z'));
    const api = client();
    const closing = snapshot({ endsAt: '2026-12-11T01:00:01.000Z' });
    api.attendance.mockResolvedValue(closing);
    api.checkInAttendance.mockResolvedValue({ source: 'tronclass', schoolId: 'pu', courseId: 12, revision,
      rollcallId: 51, outcome: 'unknown', snapshot: closing });
    await show(api);
    fireEvent.change(screen.getByLabelText('課堂點名的點名碼'), { target: { value: '0123' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '簽到：課堂點名' })));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '重新確認點名結果' })));
    fireEvent.change(screen.getByLabelText('課堂點名的點名碼'), { target: { value: '0007' } });
    expect((screen.getByRole('button', { name: '再次送出簽到：課堂點名' }) as HTMLButtonElement).disabled).toBe(false);
    const readback = deferred<TronClassAttendanceSnapshot>();
    api.attendance.mockReturnValueOnce(readback.promise);
    await advance(1_001);
    expect(screen.queryByRole('button', { name: /再次送出簽到/ })).toBeNull();
    expect(screen.getByText('簽到期限已到')).toBeTruthy();
    await act(async () => readback.resolve(closing));
    expect(screen.queryByLabelText('課堂點名的點名碼')).toBeNull();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
  });

  it.each(['TRONCLASS_ATTENDANCE_REJECTED', 'TRONCLASS_ATTENDANCE_BLOCKED'])('keeps a known %s failure distinct from an unknown write', async (code) => {
    const api = client();
    api.attendance.mockResolvedValue(snapshot({ method: 'self_registration' }));
    api.checkInAttendance.mockRejectedValue(new TronClassRequestError(code, '校方未接受這次簽到。', 409));
    await show(api);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '簽到：課堂點名' })));
    expect(screen.getByRole('alert').textContent).toBe('校方未接受這次簽到。');
    expect(screen.queryByText('校方結果尚未確認，請重新查詢。')).toBeNull();
    await advance(30_000);
    expect(screen.queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '重新整理點名' })));
    expect(screen.getByRole('button', { name: '簽到：課堂點名' })).toBeTruthy();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
  });

  it.each(['TRONCLASS_ATTENDANCE_IN_PROGRESS', 'TRONCLASS_READ_TIMEOUT'])('does not infer retry safety from %s or a background pending read', async (code) => {
    const api = client();
    api.attendance.mockResolvedValue(snapshot({ method: 'self_registration' }));
    api.checkInAttendance.mockRejectedValue(new TronClassRequestError(code, '尚未確認本次操作。', 409));
    await show(api);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '簽到：課堂點名' })));
    await advance(30_000);
    expect(screen.getByText('校方結果尚未確認，請重新查詢。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /再次送出簽到/ })).toBeNull();
    expect(screen.queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
  });

  it('clears private attendance and retires reads when course access is revoked during a write', async () => {
    const api = client();
    const changed = vi.fn();
    const reason = new TronClassRequestError('TRONCLASS_COURSE_ACCESS_DENIED', '課程權限已變更。', 403);
    api.attendance.mockResolvedValue(snapshot({ method: 'self_registration' }));
    api.checkInAttendance.mockRejectedValue(reason);
    await show(api, changed);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '簽到：課堂點名' })));
    expect(changed).toHaveBeenCalledWith(reason);
    expect(screen.queryByText('課堂點名')).toBeNull();
    await advance(120_000);
    expect(api.attendance).toHaveBeenCalledTimes(1);
  });
});
