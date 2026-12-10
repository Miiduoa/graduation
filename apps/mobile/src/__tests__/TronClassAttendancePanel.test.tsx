import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { NuniError } from '@campus/shared/src/nuni';
import type { TronClassAttendanceSnapshot } from '@campus/shared/src/tronClassAttendance';
import { TronClassAttendancePanel } from '../screens/tronclass/TronClassAttendancePanel';

jest.mock('../ui/useThemeStyleSheet', () => ({ useThemeVersion: () => 0 }));
jest.mock('../ui/aiFirst', () => {
  const { View, Text, Pressable } = require('react-native');
  return {
    aiTokens: { text: '#111', muted: '#555', border: '#ddd', danger: '#b00' },
    AICard: ({ title, children }: { title: string; children: React.ReactNode }) => <View><Text>{title}</Text>{children}</View>,
    AIButton: ({ label, disabled, onPress }: { label: string; disabled: boolean; onPress(): void }) => (
      <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
        disabled={disabled} onPress={onPress}><Text>{label}</Text></Pressable>
    ),
  };
});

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
  return { attendance: jest.fn().mockResolvedValue(snapshot()), checkInAttendance: jest.fn().mockResolvedValue({
    source: 'tronclass', schoolId: 'pu', courseId: 12, revision, rollcallId: 51,
    outcome: 'confirmed', snapshot: snapshot({ status: 'present', canCheckIn: false }),
  }) };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('native TronClass attendance', () => {
  it('keeps the four-digit code as text and waits for school readback', async () => {
    const api = client();
    const sending = deferred<unknown>();
    api.checkInAttendance.mockReturnValueOnce(sending.promise);
    const page = render(<TronClassAttendancePanel client={api} courseId={12} revision={revision} onConnectionChanged={jest.fn()} />);
    const input = await page.findByLabelText('課堂點名的點名碼');
    fireEvent.changeText(input, '012');
    expect(page.getByRole('button', { name: '簽到：課堂點名' })).toBeDisabled();
    fireEvent.changeText(input, '0123');
    fireEvent.press(page.getByRole('button', { name: '簽到：課堂點名' }));
    expect(api.checkInAttendance).toHaveBeenCalledWith({ courseId: 12, revision, rollcallId: 51,
      method: 'number', numberCode: '0123', confirmed: true }, expect.any(AbortSignal));
    expect(page.queryByText('簽到完成。')).toBeNull();
    expect(page.queryByLabelText('課堂點名的點名碼')).toBeNull();
    await act(async () => sending.resolve({ source: 'tronclass', schoolId: 'pu', courseId: 12, revision,
      rollcallId: 51, outcome: 'confirmed', snapshot: snapshot({ status: 'present', canCheckIn: false }) }));
    expect(await page.findByText('簽到完成。')).toBeTruthy();
    expect(page.getByText('已出席')).toBeTruthy();
  });

  it('offers only a result read after an uncertain self-registration', async () => {
    const api = client();
    api.attendance.mockResolvedValue(snapshot({ method: 'self_registration' }));
    api.checkInAttendance.mockResolvedValue({ source: 'tronclass', schoolId: 'pu', courseId: 12, revision,
      rollcallId: 51, outcome: 'unknown', snapshot: null });
    const page = render(<TronClassAttendancePanel client={api} courseId={12} revision={revision} onConnectionChanged={jest.fn()} />);
    fireEvent.press(await page.findByRole('button', { name: '簽到：課堂點名' }));
    expect(await page.findByText('校方結果尚未確認，請重新查詢。')).toBeTruthy();
    expect(page.queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
    expect(api.checkInAttendance).toHaveBeenCalledWith({ courseId: 12, revision, rollcallId: 51,
      method: 'self_registration', confirmed: true }, expect.any(AbortSignal));
    api.attendance.mockResolvedValue(snapshot({ status: 'present', canCheckIn: false }));
    fireEvent.press(page.getByRole('button', { name: '重新確認點名結果' }));
    expect(await page.findByText('已出席')).toBeTruthy();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
    expect(api.attendance).toHaveBeenCalledTimes(2);
  });

  it('aborts the old course request and does not show its late response after switching', async () => {
    const api = client();
    const old = deferred<TronClassAttendanceSnapshot>();
    api.attendance.mockReturnValueOnce(old.promise);
    const props = { client: api, courseId: 12, revision, onConnectionChanged: jest.fn() };
    const page = render(<TronClassAttendancePanel {...props} />);
    const oldSignal = api.attendance.mock.calls[0][1] as AbortSignal;
    api.attendance.mockResolvedValue({ ...snapshot(), courseId: 13, sessions: [] });
    page.rerender(<TronClassAttendancePanel {...props} courseId={13} />);
    expect(oldSignal.aborted).toBe(true);
    await page.findByText('今天沒有點名紀錄。');
    await act(async () => old.resolve(snapshot()));
    expect(page.queryByText('課堂點名')).toBeNull();
  });

  it('recovers a replaced binding and clears the old attendance', async () => {
    const api = client();
    const changed = jest.fn();
    const reason = new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
    const page = render(<TronClassAttendancePanel client={api} courseId={12} revision={revision} onConnectionChanged={changed} />);
    await page.findByText('課堂點名');
    api.attendance.mockRejectedValue(reason);
    fireEvent.press(page.getByRole('button', { name: '重新整理點名' }));
    await waitFor(() => expect(changed).toHaveBeenCalledWith(reason));
    expect(page.queryByText('課堂點名')).toBeNull();
  });

  it('shows unsupported proximity requirements without a check-in action', async () => {
    const api = client();
    api.attendance.mockResolvedValue(snapshot({ method: 'radar', canCheckIn: false,
      blockedReason: '這次點名需要老師指定的近距離驗證。' }));
    const page = render(<TronClassAttendancePanel client={api} courseId={12} revision={revision} onConnectionChanged={jest.fn()} />);
    expect(await page.findByText('這次點名需要老師指定的近距離驗證。')).toBeTruthy();
    expect(page.queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
    expect(api.checkInAttendance).not.toHaveBeenCalled();
  });
});
