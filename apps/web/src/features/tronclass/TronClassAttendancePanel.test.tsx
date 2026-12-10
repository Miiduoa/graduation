import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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
