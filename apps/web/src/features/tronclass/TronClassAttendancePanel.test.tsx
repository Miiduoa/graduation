import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

// Synthetic, source-derived rows exercise UI isolation; no school writes are made.
type Session = TronClassAttendanceSnapshot['sessions'][number];
function multipleSnapshot(sessions: Session[]): TronClassAttendanceSnapshot {
  return { ...snapshot(), sessions };
}
function checkInResult(rollcallId: number, outcome: 'confirmed' | 'unknown', value: TronClassAttendanceSnapshot | null) {
  return { source: 'tronclass', schoolId: 'pu', courseId: 12, revision, rollcallId, outcome, snapshot: value };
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

describe('per-rollcall attempt isolation', () => {
  const first = snapshot({ id: 51, title: '第一場點名', method: 'self_registration' }).sessions[0];
  const second = snapshot({ id: 52, title: '第二場點名', method: 'self_registration',
    startedAt: '2026-12-11T00:55:00.000Z' }).sessions[0];
  const both = multipleSnapshot([first, second]);
  const unknownNotice = '校方結果尚未確認，請重新查詢。';

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  async function show(api: ReturnType<typeof client>) {
    let page!: ReturnType<typeof render>;
    await act(async () => {
      page = render(<TronClassAttendancePanel client={api} revision={revision} courseId={12} onConnectionChanged={vi.fn()} />);
    });
    return page;
  }
  function row(title: string, index = 0) {
    return within(screen.getAllByRole('heading', { level: 4, name: title })[index].closest('li')!);
  }
  async function press(name: string) {
    await act(async () => fireEvent.click(screen.getByRole('button', { name })));
  }
  async function advance(ms = 30_000) {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  }

  it('keeps an absent A result attached to A while B remains usable and later confirms', async () => {
    const a = { ...first, method: 'number' as const };
    const b = { ...second, method: 'number' as const };
    const values = multipleSnapshot([a, b]);
    const api = client();
    api.attendance.mockResolvedValue(values);
    api.checkInAttendance.mockResolvedValueOnce(checkInResult(a.id, 'unknown', values));
    await show(api);
    fireEvent.change(row(a.title).getByRole('textbox'), { target: { value: '0123' } });
    fireEvent.change(row(b.title).getByRole('textbox'), { target: { value: '0007' } });
    await press(`簽到：${a.title}`);
    expect(row(a.title).getByText(unknownNotice)).toBeTruthy();
    expect(row(a.title).queryByRole('button')).toBeNull();
    expect((row(b.title).getByRole('textbox') as HTMLInputElement).value).toBe('0007');
    expect(api.attendance).toHaveBeenCalledTimes(1);

    api.attendance.mockResolvedValue(multipleSnapshot([b]));
    await advance();
    expect(row(a.title).getByText(unknownNotice)).toBeTruthy();
    expect(within(screen.getByRole('list', { name: '本次簽到結果' })).getByText(a.title)).toBeTruthy();
    expect(row(a.title).queryByRole('button')).toBeNull();
    api.checkInAttendance.mockResolvedValueOnce(checkInResult(b.id, 'confirmed', multipleSnapshot([
      { ...b, status: 'present', canCheckIn: false },
    ])));
    await press(`簽到：${b.title}`);
    expect(api.checkInAttendance.mock.calls.map(([input]) => [input.rollcallId, input.numberCode]))
      .toEqual([[51, '0123'], [52, '0007']]);
    expect(row(b.title).getByText('簽到完成。')).toBeTruthy();
    expect(row(a.title).getByText(unknownNotice)).toBeTruthy();
    expect(row(a.title).queryByText('簽到完成。')).toBeNull();
    expect(api.attendance).toHaveBeenCalledTimes(2);
    api.attendance.mockResolvedValue(multipleSnapshot([]));
    await advance();
    expect(screen.queryByText(b.title)).toBeNull();
    expect(row(a.title).getByText(unknownNotice)).toBeTruthy();
    expect(screen.queryByText('今天沒有點名紀錄。')).toBeNull();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(2);
  });

  it('tracks two unknown results and consumes only the explicitly retried session eligibility', async () => {
    const api = client();
    api.attendance.mockResolvedValue(both);
    api.checkInAttendance.mockImplementation(async input => checkInResult(input.rollcallId, 'unknown', both));
    await show(api);
    await press(`簽到：${first.title}`);
    await press(`簽到：${second.title}`);
    expect(screen.getAllByText(unknownNotice)).toHaveLength(2);
    await advance();
    expect(screen.queryByRole('button', { name: /再次送出簽到/ })).toBeNull();
    await press('重新確認點名結果');
    expect(screen.getAllByRole('button', { name: /再次送出簽到/ })).toHaveLength(2);
    await press(`再次送出簽到：${second.title}`);
    expect(row(first.title).getByRole('button', { name: `再次送出簽到：${first.title}` })).toBeTruthy();
    expect(row(second.title).queryByRole('button')).toBeNull();
    expect(screen.getAllByText(unknownNotice)).toHaveLength(2);
    expect(api.checkInAttendance.mock.calls.map(([input]) => input.rollcallId)).toEqual([51, 52, 52]);
    expect(api.attendance).toHaveBeenCalledTimes(3);

    api.attendance.mockResolvedValue(multipleSnapshot([second]));
    await advance();
    expect(row(first.title).getByText(unknownNotice)).toBeTruthy();
    expect(row(first.title).queryByRole('button')).toBeNull();
    expect(row(second.title).queryByRole('button')).toBeNull();
    api.attendance.mockResolvedValue(both);
    await advance();
    expect(screen.queryByRole('button', { name: /再次送出簽到/ })).toBeNull();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(3);
  });

  it('does not describe an empty source page as no attendance while A still has an unresolved result', async () => {
    const api = client();
    api.attendance.mockResolvedValue(multipleSnapshot([first]));
    api.checkInAttendance.mockResolvedValue(checkInResult(first.id, 'unknown', multipleSnapshot([])));
    await show(api);
    await press(`簽到：${first.title}`);
    expect(row(first.title).getByText(unknownNotice)).toBeTruthy();
    expect(screen.queryByText('今天沒有點名紀錄。')).toBeNull();
    api.attendance.mockResolvedValue(multipleSnapshot([]));
    await press('重新確認點名結果');
    expect(row(first.title).getByText(unknownNotice)).toBeTruthy();
    expect(screen.queryByText('今天沒有點名紀錄。')).toBeNull();
    expect(screen.queryByRole('button', { name: /再次送出簽到/ })).toBeNull();
  });

  it('isolates codes, rejection errors and confirmed receipts for two identically named sessions', async () => {
    const a = { ...first, title: '課堂點名', method: 'number' as const };
    const b = { ...second, title: '課堂點名', method: 'number' as const };
    const values = multipleSnapshot([a, b]);
    const api = client();
    api.attendance.mockResolvedValue(values);
    api.checkInAttendance.mockRejectedValueOnce(new TronClassRequestError(
      'TRONCLASS_ATTENDANCE_REJECTED', '第一場點名碼錯誤。', 409));
    await show(api);
    fireEvent.change(row(a.title, 0).getByRole('textbox'), { target: { value: '0123' } });
    fireEvent.change(row(b.title, 1).getByRole('textbox'), { target: { value: '0007' } });
    await act(async () => fireEvent.click(row(a.title, 0).getByRole('button')));
    expect(row(a.title, 0).getByRole('alert').textContent).toBe('第一場點名碼錯誤。');
    expect(row(a.title, 0).queryByRole('button')).toBeNull();
    expect(row(b.title, 1).queryByRole('alert')).toBeNull();
    expect((row(b.title, 1).getByRole('textbox') as HTMLInputElement).value).toBe('0007');
    const confirmed = multipleSnapshot([a, { ...b, status: 'present', canCheckIn: false }]);
    api.checkInAttendance.mockResolvedValueOnce(checkInResult(b.id, 'confirmed', confirmed));
    await act(async () => fireEvent.click(row(b.title, 1).getByRole('button')));
    expect(api.checkInAttendance.mock.calls.map(([input]) => [input.rollcallId, input.numberCode]))
      .toEqual([[51, '0123'], [52, '0007']]);
    expect(row(a.title, 0).getByRole('alert').textContent).toBe('第一場點名碼錯誤。');
    expect(row(a.title, 0).queryByText('簽到完成。')).toBeNull();
    expect(row(b.title, 1).getByText('簽到完成。')).toBeTruthy();
    expect(row(b.title, 1).queryByRole('alert')).toBeNull();
    api.attendance.mockResolvedValue(confirmed);
    await advance();
    expect(row(a.title, 0).queryByRole('button')).toBeNull();
    await press('重新整理點名');
    expect(row(a.title, 0).getByRole('button', { name: '簽到：課堂點名' })).toBeTruthy();
    expect((row(a.title, 0).getByRole('textbox') as HTMLInputElement).value).toBe('');
    expect(api.checkInAttendance).toHaveBeenCalledTimes(2);
  });

  it('serializes reads and writes across different sessions and never polls during a write', async () => {
    const api = client();
    api.attendance.mockResolvedValue(both);
    await show(api);
    const reading = deferred<TronClassAttendanceSnapshot>();
    api.attendance.mockReturnValueOnce(reading.promise);
    await advance();
    expect((row(first.title).getByRole('button') as HTMLButtonElement).disabled).toBe(true);
    expect((row(second.title).getByRole('button') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(row(first.title).getByRole('button').closest('form')!);
    fireEvent.submit(row(second.title).getByRole('button').closest('form')!);
    await advance(60_000);
    expect(api.checkInAttendance).not.toHaveBeenCalled();
    expect(api.attendance).toHaveBeenCalledTimes(2);
    await act(async () => reading.resolve(both));
    const writing = deferred<ReturnType<typeof checkInResult>>();
    api.checkInAttendance.mockReturnValueOnce(writing.promise);
    await press(`簽到：${first.title}`);
    expect(row(second.title).queryByRole('button')).toBeNull();
    expect((screen.getByRole('button', { name: '重新整理點名' }) as HTMLButtonElement).disabled).toBe(true);
    await advance(60_000);
    expect(api.attendance).toHaveBeenCalledTimes(2);
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
    await act(async () => writing.resolve(checkInResult(first.id, 'unknown', both)));
    expect(row(second.title).getByRole('button', { name: `簽到：${second.title}` })).toBeTruthy();
  });

  it('keeps a rejected A locked when manual reads only return B', async () => {
    const api = client();
    api.attendance.mockResolvedValue(both);
    api.checkInAttendance.mockRejectedValueOnce(new TronClassRequestError(
      'TRONCLASS_ATTENDANCE_REJECTED', '第一場未接受簽到。', 409));
    await show(api);
    await press(`簽到：${first.title}`);
    api.attendance.mockResolvedValue(multipleSnapshot([second]));
    await press('重新整理點名');
    expect(row(first.title).getByRole('alert').textContent).toBe('第一場未接受簽到。');
    expect(row(first.title).queryByRole('button')).toBeNull();
    expect(row(second.title).getByRole('button')).toBeTruthy();
    api.attendance.mockResolvedValue(both);
    await advance();
    expect(row(first.title).queryByRole('button')).toBeNull();
    api.attendance.mockResolvedValue(multipleSnapshot([
      { ...first, status: 'absent', isOpen: false, canCheckIn: false }, second,
    ]));
    await advance();
    expect(row(first.title).getByRole('alert').textContent).toBe('第一場未接受簽到。');
    api.attendance.mockResolvedValue(both);
    await advance();
    expect(row(first.title).queryByRole('button')).toBeNull();
    await press('重新整理點名');
    expect(row(first.title).getByRole('button', { name: `簽到：${first.title}` })).toBeTruthy();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
  });

  it.each(['missing readback', 'transport error'])('recovers B after a fresh GET following A %s without losing A', async failure => {
    const api = client();
    api.attendance.mockResolvedValue(both);
    if (failure === 'missing readback') api.checkInAttendance.mockResolvedValueOnce(checkInResult(first.id, 'unknown', null));
    else api.checkInAttendance.mockRejectedValueOnce(new TronClassRequestError('TRONCLASS_READ_TIMEOUT', '結果尚未確認。', 504));
    await show(api);
    await press(`簽到：${first.title}`);
    expect(row(first.title).getByText(unknownNotice)).toBeTruthy();
    expect(screen.queryByRole('button', { name: `簽到：${second.title}` })).toBeNull();
    api.attendance.mockResolvedValue(multipleSnapshot([second]));
    await press('重新確認點名結果');
    expect(row(first.title).getByText(unknownNotice)).toBeTruthy();
    expect(row(first.title).queryByRole('button')).toBeNull();
    expect(row(second.title).getByRole('button', { name: `簽到：${second.title}` })).toBeTruthy();
    api.checkInAttendance.mockResolvedValueOnce(checkInResult(second.id, 'confirmed', multipleSnapshot([
      { ...second, status: 'present', canCheckIn: false },
    ])));
    await press(`簽到：${second.title}`);
    expect(row(first.title).getByText(unknownNotice)).toBeTruthy();
    expect(row(second.title).getByText('簽到完成。')).toBeTruthy();
    expect(api.checkInAttendance.mock.calls.map(([input]) => input.rollcallId)).toEqual([51, 52]);
    expect(api.attendance).toHaveBeenCalledTimes(2);
  });

  it.each(['method', 'endsAt'] as const)('requires a fresh manual read and explicit submission after A %s changes, preserving B input', async field => {
    const a = { ...first, method: 'number' as const };
    const b = { ...second, method: 'number' as const };
    const values = multipleSnapshot([a, b]);
    const api = client();
    api.attendance.mockResolvedValue(values);
    api.checkInAttendance.mockResolvedValueOnce(checkInResult(a.id, 'unknown', values));
    await show(api);
    fireEvent.change(row(a.title).getByRole('textbox'), { target: { value: '0123' } });
    await press(`簽到：${a.title}`);
    await press('重新確認點名結果');
    fireEvent.change(row(a.title).getByRole('textbox'), { target: { value: '0007' } });
    fireEvent.change(row(b.title).getByRole('textbox'), { target: { value: '6789' } });
    const updated: Session = field === 'method' ? { ...a, method: 'self_registration' }
      : { ...a, endsAt: '2026-12-11T01:20:00.000Z' };
    const updatedValues = multipleSnapshot([updated, b]);
    api.attendance.mockResolvedValue(updatedValues);
    await advance();
    expect(row(a.title).queryByRole('button')).toBeNull();
    expect((row(b.title).getByRole('textbox') as HTMLInputElement).value).toBe('6789');
    await press('重新確認點名結果');
    expect(row(a.title).getByRole('button', { name: `再次送出簽到：${a.title}` })).toBeTruthy();
    api.attendance.mockResolvedValue(values);
    await advance();
    expect(row(a.title).queryByRole('button')).toBeNull();
    api.attendance.mockResolvedValue(updatedValues);
    await advance();
    expect(row(a.title).queryByRole('button')).toBeNull();
    await press('重新確認點名結果');
    if (updated.method === 'number') {
      expect((row(a.title).getByRole('textbox') as HTMLInputElement).value).toBe('');
      expect((row(a.title).getByRole('button') as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(row(a.title).getByRole('textbox'), { target: { value: '0099' } });
    } else expect(row(a.title).queryByRole('textbox')).toBeNull();
    expect((row(b.title).getByRole('textbox') as HTMLInputElement).value).toBe('6789');
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
    api.checkInAttendance.mockResolvedValueOnce(checkInResult(a.id, 'unknown', updatedValues));
    await press(`再次送出簽到：${a.title}`);
    expect(api.checkInAttendance).toHaveBeenLastCalledWith({ courseId: 12, revision, rollcallId: a.id,
      method: updated.method, ...(updated.method === 'number' ? { numberCode: '0099' } : {}), confirmed: true }, expect.any(AbortSignal));
    expect((row(b.title).getByRole('textbox') as HTMLInputElement).value).toBe('6789');
    expect(row(a.title).queryByRole('button')).toBeNull();
  });

  it.each(['method', 'endsAt'] as const)('clears only B input on a source %s change without any check-in attempt', async field => {
    const a = { ...first, method: 'number' as const };
    const b = { ...second, method: 'number' as const };
    const values = multipleSnapshot([a, b]);
    const api = client();
    api.attendance.mockResolvedValue(values);
    await show(api);
    fireEvent.change(row(a.title).getByRole('textbox'), { target: { value: '0123' } });
    fireEvent.change(row(b.title).getByRole('textbox'), { target: { value: '0007' } });
    api.attendance.mockResolvedValue(multipleSnapshot([a,
      field === 'method' ? { ...b, method: 'self_registration' } : { ...b, endsAt: '2026-12-11T01:20:00.000Z' },
    ]));
    await advance();
    expect((row(a.title).getByRole('textbox') as HTMLInputElement).value).toBe('0123');
    if (field === 'method') expect(row(b.title).queryByRole('textbox')).toBeNull();
    else expect((row(b.title).getByRole('textbox') as HTMLInputElement).value).toBe('');
    api.attendance.mockResolvedValue(values);
    await advance();
    expect((row(b.title).getByRole('textbox') as HTMLInputElement).value).toBe('');
    expect((row(a.title).getByRole('textbox') as HTMLInputElement).value).toBe('0123');
    expect(api.checkInAttendance).not.toHaveBeenCalled();
  });

  it('does not give a newly returned ID an older same-name session retry or code', async () => {
    const a = { ...first, method: 'number' as const };
    const api = client();
    api.attendance.mockResolvedValue(multipleSnapshot([a]));
    api.checkInAttendance.mockResolvedValueOnce(checkInResult(a.id, 'unknown', multipleSnapshot([a])));
    await show(api);
    fireEvent.change(row(a.title).getByRole('textbox'), { target: { value: '0123' } });
    await press(`簽到：${a.title}`);
    await press('重新確認點名結果');
    fireEvent.change(row(a.title).getByRole('textbox'), { target: { value: '0007' } });
    api.attendance.mockResolvedValue(multipleSnapshot([{ ...a, id: 61 }]));
    await advance();
    expect(row(a.title, 0).getByRole('button', { name: `簽到：${a.title}` })).toBeTruthy();
    expect((row(a.title, 0).getByRole('textbox') as HTMLInputElement).value).toBe('');
    expect(row(a.title, 1).getByText(unknownNotice)).toBeTruthy();
    expect(row(a.title, 1).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('button', { name: /再次送出簽到/ })).toBeNull();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
  });

  it('expires only A retry and code while B keeps its own verified retry and code', async () => {
    const a = { ...first, method: 'number' as const, endsAt: '2026-12-11T01:00:01.000Z' };
    const b = { ...second, method: 'number' as const };
    const values = multipleSnapshot([a, b]);
    const api = client();
    api.attendance.mockResolvedValue(values);
    api.checkInAttendance.mockImplementation(async input => checkInResult(input.rollcallId, 'unknown', values));
    await show(api);
    fireEvent.change(row(a.title).getByRole('textbox'), { target: { value: '0123' } });
    await press(`簽到：${a.title}`);
    fireEvent.change(row(b.title).getByRole('textbox'), { target: { value: '4567' } });
    await press(`簽到：${b.title}`);
    await press('重新確認點名結果');
    fireEvent.change(row(a.title).getByRole('textbox'), { target: { value: '0011' } });
    fireEvent.change(row(b.title).getByRole('textbox'), { target: { value: '0022' } });
    await advance(1_001);
    expect(row(a.title).queryByRole('button')).toBeNull();
    expect(row(a.title).getByText('簽到期限已到')).toBeTruthy();
    expect((row(b.title).getByRole('button', { name: `再次送出簽到：${b.title}` }) as HTMLButtonElement).disabled).toBe(false);
    expect((row(b.title).getByRole('textbox') as HTMLInputElement).value).toBe('0022');
    expect(api.checkInAttendance).toHaveBeenCalledTimes(2);
  });

  it('clears both retry qualifications in the background without losing either unknown result', async () => {
    const a = { ...first, method: 'number' as const };
    const b = { ...second, method: 'number' as const };
    const values = multipleSnapshot([a, b]);
    const api = client();
    api.attendance.mockResolvedValue(values);
    api.checkInAttendance.mockImplementation(async input => checkInResult(input.rollcallId, 'unknown', values));
    await show(api);
    fireEvent.change(row(a.title).getByRole('textbox'), { target: { value: '0123' } });
    await press(`簽到：${a.title}`);
    fireEvent.change(row(b.title).getByRole('textbox'), { target: { value: '4567' } });
    await press(`簽到：${b.title}`);
    await press('重新確認點名結果');
    fireEvent.change(row(a.title).getByRole('textbox'), { target: { value: '0011' } });
    fireEvent.change(row(b.title).getByRole('textbox'), { target: { value: '0022' } });
    vi.mocked(Object.getOwnPropertyDescriptor(document, 'visibilityState')!.get!).mockReturnValue('hidden');
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    await advance(90_000);
    expect(api.attendance).toHaveBeenCalledTimes(2);
    expect(screen.getAllByText(unknownNotice)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /再次送出簽到/ })).toBeNull();
    vi.mocked(Object.getOwnPropertyDescriptor(document, 'visibilityState')!.get!).mockReturnValue('visible');
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(screen.queryByRole('button', { name: /再次送出簽到/ })).toBeNull();
    await press('重新確認點名結果');
    expect((row(a.title).getByRole('textbox') as HTMLInputElement).value).toBe('');
    expect((row(b.title).getByRole('textbox') as HTMLInputElement).value).toBe('');
    expect(api.checkInAttendance).toHaveBeenCalledTimes(2);
  });

  it('discards retained A and a late B result after changing course and revision', async () => {
    const api = client();
    api.attendance.mockResolvedValue(both);
    api.checkInAttendance.mockResolvedValueOnce(checkInResult(first.id, 'unknown', multipleSnapshot([second])));
    const page = await show(api);
    await press(`簽到：${first.title}`);
    const writing = deferred<ReturnType<typeof checkInResult>>();
    api.checkInAttendance.mockReturnValueOnce(writing.promise);
    await press(`簽到：${second.title}`);
    const signal = api.checkInAttendance.mock.calls[1][1] as AbortSignal;
    const nextRevision = 'b'.repeat(32);
    api.attendance.mockResolvedValue({ ...snapshot(), courseId: 13, revision: nextRevision, sessions: [] });
    await act(async () => page.rerender(<TronClassAttendancePanel client={api}
      courseId={13} revision={nextRevision} onConnectionChanged={vi.fn()} />));
    expect(signal.aborted).toBe(true);
    expect(screen.queryByText(first.title)).toBeNull();
    await act(async () => writing.resolve(checkInResult(second.id, 'confirmed', multipleSnapshot([
      { ...second, status: 'present', canCheckIn: false },
    ]))));
    expect(screen.queryByText(second.title)).toBeNull();
    expect(screen.queryByText(unknownNotice)).toBeNull();
    expect(screen.queryByText('簽到完成。')).toBeNull();
    expect(screen.getByText('今天沒有點名紀錄。')).toBeTruthy();
  });
});
