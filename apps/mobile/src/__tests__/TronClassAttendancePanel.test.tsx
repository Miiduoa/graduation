import React from 'react';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { NuniError } from '@campus/shared/src/nuni';
import type { TronClassAttendanceSnapshot } from '@campus/shared/src/tronClassAttendance';
import { TronClassAttendancePanel } from '../screens/tronclass/TronClassAttendancePanel';

jest.mock('../ui/useThemeStyleSheet', () => ({ useThemeVersion: () => 0 }));
jest.mock('../ui/aiFirst', () => {
  const { View, Text, Pressable } = require('react-native');
  return {
    aiTokens: { text: '#111', muted: '#555', border: '#ddd', danger: '#b00' },
    AICard: ({ title, children }: { title: string; children: React.ReactNode }) => <View><Text>{title}</Text>{children}</View>,
    AIButton: ({ label, accessibilityLabel, disabled, onPress }: { label: string; accessibilityLabel?: string; disabled: boolean; onPress(): void }) => (
      <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled }}
        disabled={disabled} onPress={onPress}><Text>{label}</Text></Pressable>
    ),
  };
});

describe('native foreground attendance reconciliation', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => {
    cleanup();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  async function show(api: ReturnType<typeof client>, changed = jest.fn(), navigation?: React.ContextType<typeof NavigationContext>) {
    const panel = <TronClassAttendancePanel client={api} courseId={12} revision={revision} onConnectionChanged={changed} />;
    const page = render(navigation ? <NavigationContext.Provider value={navigation}>{panel}</NavigationContext.Provider> : panel);
    await act(async () => {});
    return page;
  }
  async function advance(ms: number) {
    await act(async () => { await jest.advanceTimersByTimeAsync(ms); });
  }

  it('discovers a teacher rollcall, preserves the typed code, and serializes reads and writes', async () => {
    const api = client();
    api.attendance.mockResolvedValueOnce({ ...snapshot(), sessions: [] });
    const page = await show(api);
    expect(page.getByText('今天沒有點名紀錄。')).toBeTruthy();
    await advance(30_000);
    fireEvent.changeText(page.getByLabelText('課堂點名的點名碼'), '0123');
    const reading = deferred<TronClassAttendanceSnapshot>();
    api.attendance.mockReturnValueOnce(reading.promise);
    await advance(30_000);
    expect(page.getByLabelText('課堂點名的點名碼').props.value).toBe('0123');
    expect(page.getByRole('button', { name: '簽到：課堂點名' })).toBeDisabled();
    await advance(60_000);
    expect(api.attendance).toHaveBeenCalledTimes(3);
    await act(async () => reading.resolve(snapshot()));
    expect(page.getByLabelText('課堂點名的點名碼').props.value).toBe('0123');
    const sending = deferred<unknown>();
    api.checkInAttendance.mockReturnValueOnce(sending.promise);
    fireEvent.press(page.getByRole('button', { name: '簽到：課堂點名' }));
    await advance(60_000);
    expect(api.attendance).toHaveBeenCalledTimes(3);
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
    page.unmount();
    expect((api.checkInAttendance.mock.calls[0][1] as AbortSignal).aborted).toBe(true);
    await advance(60_000);
    expect(api.attendance).toHaveBeenCalledTimes(3);
  });

  it('requires both an active app and focused route, clears codes, and ignores a canceled read', async () => {
    const api = client();
    const listeners = new Map<string, () => void>();
    const navigation = { isFocused: () => true, addListener: (event: string, listener: () => void) => {
      listeners.set(event, listener);
      return () => { listeners.delete(event); };
    } } as unknown as React.ContextType<typeof NavigationContext>;
    const removed = jest.fn();
    const appEvents = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: removed });
    const page = await show(api, jest.fn(), navigation);
    fireEvent.changeText(page.getByLabelText('課堂點名的點名碼'), '0123');
    const old = deferred<TronClassAttendanceSnapshot>();
    api.attendance.mockReturnValueOnce(old.promise);
    await advance(30_000);
    const signal = api.attendance.mock.calls[1][1] as AbortSignal;
    const appState = (state: 'active' | 'background') => appEvents.mock.calls
      .filter(([event]) => event === 'change').forEach(([, listener]) => listener(state));
    act(() => appState('background'));
    expect(signal.aborted).toBe(true);
    expect(page.getByLabelText('課堂點名的點名碼').props.value).toBe('');
    await advance(90_000);
    expect(api.attendance).toHaveBeenCalledTimes(2);
    act(() => listeners.get('blur')!());
    act(() => appState('active'));
    await advance(30_000);
    expect(api.attendance).toHaveBeenCalledTimes(2);
    api.attendance.mockResolvedValue(snapshot({ title: '目前點名' }));
    await act(async () => listeners.get('focus')!());
    expect(api.attendance).toHaveBeenCalledTimes(3);
    await act(async () => old.resolve(snapshot({ title: '過期回覆' })));
    expect(page.getByText('目前點名')).toBeTruthy();
    expect(page.queryByText('過期回覆')).toBeNull();
    page.unmount();
    expect(removed).toHaveBeenCalled();
    expect(listeners.size).toBe(0);
    await advance(30_000);
    expect(api.attendance).toHaveBeenCalledTimes(3);
  });

  it.each(['number', 'self_registration'] as const)('requires a manual result read and another explicit %s retry', async (method) => {
    const api = client();
    api.attendance.mockResolvedValue(snapshot({ method }));
    api.checkInAttendance.mockResolvedValue({ source: 'tronclass', schoolId: 'pu', courseId: 12, revision,
      rollcallId: 51, outcome: 'unknown', snapshot: snapshot({ method }) });
    const page = await show(api);
    if (method === 'number') fireEvent.changeText(page.getByLabelText('課堂點名的點名碼'), '0123');
    await act(async () => fireEvent.press(page.getByRole('button', { name: '簽到：課堂點名' })));
    await advance(30_000);
    expect(page.queryByRole('button', { name: /再次送出簽到/ })).toBeNull();
    expect(page.queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
    await act(async () => fireEvent.press(page.getByRole('button', { name: '重新確認點名結果' })));
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
    const retry = page.getByRole('button', { name: '再次送出簽到：課堂點名' });
    if (method === 'number') {
      expect(page.getByLabelText('課堂點名的點名碼').props.value).toBe('');
      expect(retry).toBeDisabled();
      fireEvent.changeText(page.getByLabelText('課堂點名的點名碼'), '0007');
    }
    api.checkInAttendance.mockResolvedValueOnce({ source: 'tronclass', schoolId: 'pu', courseId: 12, revision,
      rollcallId: 51, outcome: 'confirmed', snapshot: snapshot({ status: 'present', canCheckIn: false }) });
    await act(async () => fireEvent.press(retry));
    expect(api.checkInAttendance).toHaveBeenCalledTimes(2);
    expect(api.checkInAttendance).toHaveBeenLastCalledWith({ courseId: 12, revision, rollcallId: 51, method,
      ...(method === 'number' ? { numberCode: '0007' } : {}), confirmed: true }, expect.any(AbortSignal));
    expect(page.getByText('簽到完成。')).toBeTruthy();
  });

  it('expires retry permission from school time without trusting a skewed device clock', async () => {
    jest.setSystemTime(new Date('2040-01-01T00:00:00Z'));
    const api = client();
    const closing = snapshot({ endsAt: '2026-12-11T01:00:01.000Z' });
    api.attendance.mockResolvedValue(closing);
    api.checkInAttendance.mockResolvedValue({ source: 'tronclass', schoolId: 'pu', courseId: 12, revision,
      rollcallId: 51, outcome: 'unknown', snapshot: closing });
    const page = await show(api);
    fireEvent.changeText(page.getByLabelText('課堂點名的點名碼'), '0123');
    await act(async () => fireEvent.press(page.getByRole('button', { name: '簽到：課堂點名' })));
    await act(async () => fireEvent.press(page.getByRole('button', { name: '重新確認點名結果' })));
    fireEvent.changeText(page.getByLabelText('課堂點名的點名碼'), '0007');
    expect(page.getByRole('button', { name: '再次送出簽到：課堂點名' })).not.toBeDisabled();
    const readback = deferred<TronClassAttendanceSnapshot>();
    api.attendance.mockReturnValueOnce(readback.promise);
    await advance(1_001);
    expect(page.queryByRole('button', { name: /再次送出簽到/ })).toBeNull();
    expect(page.getByText('簽到期限已到')).toBeTruthy();
    await act(async () => readback.resolve(closing));
    expect(page.queryByLabelText('課堂點名的點名碼')).toBeNull();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
  });

  it.each(['TRONCLASS_ATTENDANCE_REJECTED', 'TRONCLASS_ATTENDANCE_BLOCKED'])('shows %s as a known failure and requires a manual refresh before retry', async (code) => {
    const api = client();
    api.attendance.mockResolvedValue(snapshot({ method: 'self_registration' }));
    api.checkInAttendance.mockRejectedValue(new NuniError(409, code));
    const page = await show(api);
    await act(async () => fireEvent.press(page.getByRole('button', { name: '簽到：課堂點名' })));
    expect(page.getByRole('alert')).toBeTruthy();
    expect(page.queryByText('校方結果尚未確認，請重新查詢。')).toBeNull();
    await advance(30_000);
    expect(page.queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
    await act(async () => fireEvent.press(page.getByRole('button', { name: '重新整理點名' })));
    expect(page.getByRole('button', { name: '簽到：課堂點名' })).toBeTruthy();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
  });

  it.each(['TRONCLASS_ATTENDANCE_IN_PROGRESS', 'TRONCLASS_READ_TIMEOUT'])('does not infer retry safety from %s or an automatic pending read', async (code) => {
    const api = client();
    api.attendance.mockResolvedValue(snapshot({ method: 'self_registration' }));
    api.checkInAttendance.mockRejectedValue(new NuniError(409, code));
    const page = await show(api);
    await act(async () => fireEvent.press(page.getByRole('button', { name: '簽到：課堂點名' })));
    await advance(30_000);
    expect(page.getByText('校方結果尚未確認，請重新查詢。')).toBeTruthy();
    expect(page.queryByRole('button', { name: /再次送出簽到/ })).toBeNull();
    expect(page.queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
  });

  it('clears old attendance and retires reads after course access is revoked during a write', async () => {
    const api = client();
    const changed = jest.fn();
    const reason = new NuniError(403, 'TRONCLASS_COURSE_ACCESS_DENIED');
    api.attendance.mockResolvedValue(snapshot({ method: 'self_registration' }));
    api.checkInAttendance.mockRejectedValue(reason);
    const page = await show(api, changed);
    await act(async () => fireEvent.press(page.getByRole('button', { name: '簽到：課堂點名' })));
    expect(changed).toHaveBeenCalledWith(reason);
    expect(page.queryByText('課堂點名')).toBeNull();
    await advance(120_000);
    expect(api.attendance).toHaveBeenCalledTimes(1);
  });

  it('keeps same-name codes and receipts separate when A is unknown and B succeeds', async () => {
    const api = client();
    const both = twoSessions({ title: '課堂點名' }, { title: '課堂點名' });
    api.attendance.mockResolvedValue(both);
    api.checkInAttendance.mockResolvedValueOnce(answer(51, both))
      .mockResolvedValueOnce(answer(52, twoSessions({ title: '課堂點名' },
        { title: '課堂點名', status: 'present', canCheckIn: false }), 'confirmed'));
    const page = await show(api);
    const row = (id: number) => within(page.getByTestId(`tronclass-rollcall-${id}`));
    fireEvent.changeText(row(51).getByLabelText('課堂點名的點名碼'), '0123');
    fireEvent.changeText(row(52).getByLabelText('課堂點名的點名碼'), '0042');
    await act(async () => fireEvent.press(row(51).getByRole('button', { name: '簽到：課堂點名' })));
    expect(row(51).getByText('校方結果尚未確認，請重新查詢。')).toBeTruthy();
    expect(row(52).getByLabelText('課堂點名的點名碼').props.value).toBe('0042');
    await act(async () => fireEvent.press(row(52).getByRole('button', { name: '簽到：課堂點名' })));
    expect(row(52).getByText('簽到完成。')).toBeTruthy();
    expect(row(51).queryByText('簽到完成。')).toBeNull();
    expect(row(51).getByText('校方結果尚未確認，請重新查詢。')).toBeTruthy();
    expect(row(51).queryByRole('button', { name: /再次送出/ })).toBeNull();
    expect(api.checkInAttendance.mock.calls.map(([input]) => [input.rollcallId, input.numberCode])).toEqual([[51, '0123'], [52, '0042']]);
    expect(api.attendance).toHaveBeenCalledTimes(1);
    api.attendance.mockResolvedValue({ ...both, sessions: [] });
    await advance(30_000);
    expect(page.queryByTestId('tronclass-rollcall-52')).toBeNull();
    expect(row(51).getByText('校方結果尚未確認，請重新查詢。')).toBeTruthy();
    expect(page.queryByText('今天沒有點名紀錄。')).toBeNull();
    expect(page.queryByText('簽到完成。')).toBeNull();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(2);
  });

  it('keeps a missing A identifiable and restores B only after fresh readback following a null snapshot', async () => {
    const api = client();
    const both = twoSessions({ method: 'self_registration' }, { method: 'self_registration' });
    api.attendance.mockResolvedValue(both);
    api.checkInAttendance.mockResolvedValueOnce(answer(51, null));
    const page = await show(api);
    await act(async () => fireEvent.press(page.getByRole('button', { name: '簽到：第一場點名' })));
    expect(within(page.getByTestId('tronclass-rollcall-51')).getByText('第一場點名')).toBeTruthy();
    expect(page.queryByRole('button', { name: '簽到：第二場點名' })).toBeNull();
    const onlyB = { ...both, sessions: [both.sessions[1]] };
    api.attendance.mockResolvedValue(onlyB);
    await advance(30_000);
    expect(page.getByRole('button', { name: '簽到：第二場點名' })).toBeTruthy();
    await act(async () => fireEvent.press(page.getByRole('button', { name: '重新確認點名結果' })));
    expect(page.queryByRole('button', { name: /再次送出/ })).toBeNull();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
    api.checkInAttendance.mockResolvedValueOnce(answer(52, { ...onlyB,
      sessions: [{ ...onlyB.sessions[0], status: 'present', canCheckIn: false }] }, 'confirmed'));
    await act(async () => fireEvent.press(page.getByRole('button', { name: '簽到：第二場點名' })));
    expect(within(page.getByTestId('tronclass-rollcall-51')).getByText('校方結果尚未確認，請重新查詢。')).toBeTruthy();
    expect(within(page.getByTestId('tronclass-rollcall-52')).getByText('簽到完成。')).toBeTruthy();
    expect(api.checkInAttendance.mock.calls.map(([input]) => input.rollcallId)).toEqual([51, 52]);
    expect(api.attendance).toHaveBeenCalledTimes(3);
  });

  it('isolates a known rejection from B and never treats B write readback as A manual refresh', async () => {
    const api = client();
    const both = twoSessions({ title: '課堂點名', method: 'self_registration' },
      { title: '課堂點名', method: 'self_registration' });
    api.attendance.mockResolvedValue(both);
    api.checkInAttendance.mockRejectedValueOnce(new NuniError(409, 'TRONCLASS_ATTENDANCE_REJECTED'))
      .mockResolvedValueOnce(answer(52, both));
    const page = await show(api);
    const row = (id: number) => within(page.getByTestId(`tronclass-rollcall-${id}`));
    await act(async () => fireEvent.press(row(51).getByRole('button', { name: '簽到：課堂點名' })));
    expect(row(51).getByRole('alert')).toBeTruthy();
    expect(row(52).queryByRole('alert')).toBeNull();
    await act(async () => fireEvent.press(row(52).getByRole('button', { name: '簽到：課堂點名' })));
    expect(row(51).getByRole('alert')).toBeTruthy();
    expect(row(51).queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
    expect(row(52).getByText('校方結果尚未確認，請重新查詢。')).toBeTruthy();
    api.attendance.mockResolvedValue({ ...both, sessions: [
      { ...both.sessions[0], status: 'absent', isOpen: false, canCheckIn: false }, both.sessions[1],
    ] });
    await advance(30_000);
    api.attendance.mockResolvedValue(both);
    await advance(30_000);
    expect(row(51).getByRole('alert')).toBeTruthy();
    expect(row(51).queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
    expect(row(52).queryByRole('button', { name: /再次送出/ })).toBeNull();
    await act(async () => fireEvent.press(page.getByRole('button', { name: '重新確認點名結果' })));
    expect(row(51).queryByRole('alert')).toBeNull();
    expect(row(51).getByRole('button', { name: '簽到：課堂點名' })).toBeTruthy();
    expect(row(52).getByRole('button', { name: '再次送出簽到：課堂點名' })).toBeTruthy();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(2);
    expect(api.attendance).toHaveBeenCalledTimes(4);
  });

  it('tracks two unknown attempts independently and clears all retry grants in the background', async () => {
    const api = client();
    const both = twoSessions();
    api.attendance.mockResolvedValue(both);
    api.checkInAttendance.mockResolvedValueOnce(answer(51, both)).mockResolvedValueOnce(answer(52, both));
    const appListeners = new Set<(state: AppStateStatus) => void>();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
      if (event === 'change') appListeners.add(listener);
      return { remove: () => { appListeners.delete(listener); } };
    });
    const emitAppState = (state: AppStateStatus) => {
      [...appListeners].forEach((listener) => listener(state));
    };
    const page = await show(api);
    for (const [title, code] of [['第一場點名', '0123'], ['第二場點名', '0042']]) {
      fireEvent.changeText(page.getByLabelText(`${title}的點名碼`), code);
      await act(async () => fireEvent.press(page.getByRole('button', { name: `簽到：${title}` })));
    }
    await advance(30_000);
    expect(page.queryByRole('button', { name: /再次送出/ })).toBeNull();
    await act(async () => fireEvent.press(page.getByRole('button', { name: '重新確認點名結果' })));
    for (const title of ['第一場點名', '第二場點名']) {
      expect(page.getByLabelText(`${title}的點名碼`).props.value).toBe('');
      expect(page.getByRole('button', { name: `再次送出簽到：${title}` })).toBeDisabled();
    }
    fireEvent.changeText(page.getByLabelText('第一場點名的點名碼'), '0007');
    fireEvent.changeText(page.getByLabelText('第二場點名的點名碼'), '0099');
    api.checkInAttendance.mockResolvedValueOnce(answer(51, both));
    await act(async () => fireEvent.press(page.getByRole('button', { name: '再次送出簽到：第一場點名' })));
    expect(page.queryByRole('button', { name: '再次送出簽到：第一場點名' })).toBeNull();
    expect(page.getByLabelText('第二場點名的點名碼').props.value).toBe('0099');
    expect(page.getByRole('button', { name: '再次送出簽到：第二場點名' })).not.toBeDisabled();
    expect(appListeners.size).toBe(1);
    act(() => emitAppState('background'));
    expect(page.queryByRole('button', { name: /再次送出/ })).toBeNull();
    await advance(60_000);
    expect(api.attendance).toHaveBeenCalledTimes(3);
    await act(async () => emitAppState('active'));
    expect(page.queryByRole('button', { name: /再次送出/ })).toBeNull();
    expect(page.getAllByText('校方結果尚未確認，請重新查詢。')).toHaveLength(2);
    expect(api.checkInAttendance.mock.calls.map(([input]) => input.rollcallId)).toEqual([51, 52, 51]);
    expect(api.attendance).toHaveBeenCalledTimes(4);
    api.attendance.mockResolvedValue({ ...both, sessions: [both.sessions[1]] });
    await advance(30_000);
    await act(async () => fireEvent.press(page.getByRole('button', { name: '重新確認點名結果' })));
    expect(page.queryByRole('button', { name: '再次送出簽到：第一場點名' })).toBeNull();
    expect(within(page.getByTestId('tronclass-rollcall-51')).getByText('校方結果尚未確認，請重新查詢。')).toBeTruthy();
    expect(page.getByRole('button', { name: '再次送出簽到：第二場點名' })).toBeDisabled();
    expect(page.getByLabelText('第二場點名的點名碼').props.value).toBe('');
    expect(api.checkInAttendance).toHaveBeenCalledTimes(3);
  });

  it.each(['method', 'endsAt'] as const)('requires a new manual read and explicit retry after the %s signature changes', async (field) => {
    const api = client();
    const both = twoSessions();
    api.attendance.mockResolvedValue(both);
    api.checkInAttendance.mockResolvedValueOnce(answer(51, both));
    const page = await show(api);
    fireEvent.changeText(page.getByLabelText('第一場點名的點名碼'), '0123');
    await act(async () => fireEvent.press(page.getByRole('button', { name: '簽到：第一場點名' })));
    await act(async () => fireEvent.press(page.getByRole('button', { name: '重新確認點名結果' })));
    fireEvent.changeText(page.getByLabelText('第一場點名的點名碼'), '0007');
    fireEvent.changeText(page.getByLabelText('第二場點名的點名碼'), '0042');
    const changed = twoSessions(field === 'method' ? { method: 'self_registration' }
      : { endsAt: '2026-12-11T01:20:00.000Z' });
    api.attendance.mockResolvedValue(changed);
    await advance(30_000);
    expect(page.queryByRole('button', { name: '再次送出簽到：第一場點名' })).toBeNull();
    expect(page.getByLabelText('第二場點名的點名碼').props.value).toBe('0042');
    await act(async () => fireEvent.press(page.getByRole('button', { name: '重新確認點名結果' })));
    expect(page.getByRole('button', { name: '再次送出簽到：第一場點名' })).toBeTruthy();
    api.attendance.mockResolvedValue(twoSessions({ ...changed.sessions[0], endsAt: '2026-12-11T01:30:00.000Z' }));
    await advance(30_000);
    expect(page.queryByRole('button', { name: '再次送出簽到：第一場點名' })).toBeNull();
    api.attendance.mockResolvedValue(changed);
    await advance(30_000);
    expect(page.queryByRole('button', { name: '再次送出簽到：第一場點名' })).toBeNull();
    await act(async () => fireEvent.press(page.getByRole('button', { name: '重新確認點名結果' })));
    const retry = page.getByRole('button', { name: '再次送出簽到：第一場點名' });
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
    if (field === 'endsAt') {
      expect(page.getByLabelText('第一場點名的點名碼').props.value).toBe('');
      expect(retry).toBeDisabled();
      fireEvent.changeText(page.getByLabelText('第一場點名的點名碼'), '0009');
    }
    api.checkInAttendance.mockResolvedValueOnce(answer(51, changed));
    await act(async () => fireEvent.press(retry));
    expect(api.checkInAttendance).toHaveBeenLastCalledWith({ courseId: 12, revision, rollcallId: 51,
      method: field === 'method' ? 'self_registration' : 'number',
      ...(field === 'endsAt' ? { numberCode: '0009' } : {}), confirmed: true }, expect.any(AbortSignal));
    api.attendance.mockResolvedValue(twoSessions(changed.sessions[0], field === 'method'
      ? { method: 'self_registration' } : { endsAt: '2026-12-11T01:20:00.000Z' }));
    await advance(30_000);
    if (field === 'method') {
      expect(page.queryByLabelText('第二場點名的點名碼')).toBeNull();
      api.attendance.mockResolvedValue(changed);
      await advance(30_000);
    }
    expect(page.getByLabelText('第二場點名的點名碼').props.value).toBe('');
    expect(page.queryByRole('button', { name: '再次送出簽到：第一場點名' })).toBeNull();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(2);
  });

  it('blocks every stale control after a read failure and restores B without granting A a retry', async () => {
    const api = client();
    const both = twoSessions();
    api.attendance.mockResolvedValue(both);
    api.checkInAttendance.mockResolvedValueOnce(answer(51, both));
    const page = await show(api);
    fireEvent.changeText(page.getByLabelText('第一場點名的點名碼'), '0123');
    await act(async () => fireEvent.press(page.getByRole('button', { name: '簽到：第一場點名' })));
    await act(async () => fireEvent.press(page.getByRole('button', { name: '重新確認點名結果' })));
    fireEvent.changeText(page.getByLabelText('第一場點名的點名碼'), '0007');
    fireEvent.changeText(page.getByLabelText('第二場點名的點名碼'), '0042');
    api.attendance.mockRejectedValueOnce(new NuniError(503, 'NETWORK_ERROR'));
    await advance(30_000);
    expect(page.queryByLabelText('第一場點名的點名碼')).toBeNull();
    expect(page.queryByLabelText('第二場點名的點名碼')).toBeNull();
    await advance(30_000);
    expect(page.queryByRole('button', { name: /再次送出/ })).toBeNull();
    expect(page.getByLabelText('第二場點名的點名碼').props.value).toBe('');
    expect(page.getByText('校方結果尚未確認，請重新查詢。')).toBeTruthy();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
    expect(api.attendance).toHaveBeenCalledTimes(4);
  });

  it('expires A retry without discarding B input or permitting another automatic write', async () => {
    const api = client();
    const both = twoSessions({ endsAt: '2026-12-11T01:00:01.000Z' });
    api.attendance.mockResolvedValue(both);
    api.checkInAttendance.mockResolvedValueOnce(answer(51, both));
    const page = await show(api);
    fireEvent.changeText(page.getByLabelText('第一場點名的點名碼'), '0123');
    await act(async () => fireEvent.press(page.getByRole('button', { name: '簽到：第一場點名' })));
    await act(async () => fireEvent.press(page.getByRole('button', { name: '重新確認點名結果' })));
    fireEvent.changeText(page.getByLabelText('第一場點名的點名碼'), '0007');
    fireEvent.changeText(page.getByLabelText('第二場點名的點名碼'), '0042');
    await advance(1_001);
    expect(page.queryByRole('button', { name: '再次送出簽到：第一場點名' })).toBeNull();
    expect(page.getByText('簽到期限已到')).toBeTruthy();
    expect(page.getByLabelText('第二場點名的點名碼').props.value).toBe('0042');
    expect(page.getByRole('button', { name: '簽到：第二場點名' })).not.toBeDisabled();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
  });

  it('clears every retained attempt when B discovers a revoked course', async () => {
    const api = client();
    const both = twoSessions({ method: 'self_registration' }, { method: 'self_registration' });
    api.attendance.mockResolvedValue(both);
    api.checkInAttendance.mockResolvedValueOnce(answer(51, both))
      .mockRejectedValueOnce(new NuniError(403, 'TRONCLASS_COURSE_ACCESS_DENIED'));
    const changed = jest.fn();
    const page = await show(api, changed);
    await act(async () => fireEvent.press(page.getByRole('button', { name: '簽到：第一場點名' })));
    await act(async () => fireEvent.press(page.getByRole('button', { name: '簽到：第二場點名' })));
    expect(page.queryByTestId('tronclass-rollcall-51')).toBeNull();
    expect(page.queryByTestId('tronclass-rollcall-52')).toBeNull();
    expect(page.queryByText('校方結果尚未確認，請重新查詢。')).toBeNull();
    expect(changed).toHaveBeenCalledTimes(1);
    await advance(120_000);
    expect(api.attendance).toHaveBeenCalledTimes(1);
  });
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
function twoSessions(
  first: Partial<TronClassAttendanceSnapshot['sessions'][number]> = {},
  second: Partial<TronClassAttendanceSnapshot['sessions'][number]> = {},
): TronClassAttendanceSnapshot {
  const value = snapshot();
  return { ...value, sessions: [
    { ...value.sessions[0], title: '第一場點名', ...first },
    { ...value.sessions[0], id: 52, title: '第二場點名', ...second },
  ] };
}
function answer(rollcallId: number, value: TronClassAttendanceSnapshot | null, outcome: 'unknown' | 'confirmed' = 'unknown') {
  return { source: 'tronclass', schoolId: 'pu', courseId: 12, revision, rollcallId, outcome, snapshot: value };
}
let clientSequence = 0;
function client() {
  return { owner: `platform:attendance-test-${++clientSequence}`, attendance: jest.fn().mockResolvedValue(snapshot()), checkInAttendance: jest.fn().mockResolvedValue({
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
  it('retains a dispatched unknown write after unmount and never restores its retry grant', async () => {
    const api = client();
    const sending = deferred<unknown>();
    api.checkInAttendance.mockReturnValueOnce(sending.promise);
    const onWriteBusy = jest.fn();
    const props = { client: api, courseId: 12, revision, onConnectionChanged: jest.fn(), onWriteBusy };
    const page = render(<TronClassAttendancePanel {...props} />);
    fireEvent.changeText(await page.findByLabelText('課堂點名的點名碼'), '0123');
    fireEvent.press(page.getByRole('button', { name: '簽到：課堂點名' }));
    expect(onWriteBusy).toHaveBeenLastCalledWith(true);
    page.unmount();
    expect(onWriteBusy).toHaveBeenLastCalledWith(false);
    expect((api.checkInAttendance.mock.calls[0][1] as AbortSignal).aborted).toBe(true);

    const restored = render(<TronClassAttendancePanel {...props} />);
    await restored.findByText('校方結果尚未確認，請重新查詢。');
    await waitFor(() => expect(restored.queryByLabelText('正在讀取點名')).toBeNull());
    expect(restored.queryByRole('button', { name: '簽到：課堂點名' })).toBeNull();
    expect(restored.queryByRole('button', { name: '再次送出簽到：課堂點名' })).toBeNull();
    await act(async () => sending.resolve(answer(51, snapshot({ status: 'present', canCheckIn: false }), 'confirmed')));
    expect(restored.queryByText('簽到完成。')).toBeNull();
    fireEvent.press(restored.getByRole('button', { name: '重新確認點名結果' }));
    const retry = await restored.findByRole('button', { name: '再次送出簽到：課堂點名' });
    expect(retry).toBeDisabled();
    expect(restored.getByLabelText('課堂點名的點名碼').props.value).toBe('');
    restored.unmount();

    const revisited = render(<TronClassAttendancePanel {...props} />);
    await revisited.findByText('校方結果尚未確認，請重新查詢。');
    await waitFor(() => expect(revisited.queryByLabelText('正在讀取點名')).toBeNull());
    expect(revisited.queryByRole('button', { name: '再次送出簽到：課堂點名' })).toBeNull();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
  });

  it.each(['owner', 'revision', 'course'] as const)('does not restore another %s scope\'s uncertain attendance', async (changed) => {
    const api = client();
    api.checkInAttendance.mockResolvedValue(answer(51, snapshot()));
    const props = { client: api, courseId: 12, revision, onConnectionChanged: jest.fn() };
    const page = render(<TronClassAttendancePanel {...props} />);
    fireEvent.changeText(await page.findByLabelText('課堂點名的點名碼'), '0123');
    fireEvent.press(page.getByRole('button', { name: '簽到：課堂點名' }));
    await page.findByText('校方結果尚未確認，請重新查詢。');
    const otherScope = { ...props,
      client: changed === 'owner' ? { ...api, owner: `${api.owner}-other` } : api,
      revision: changed === 'revision' ? 'b'.repeat(32) : revision,
      courseId: changed === 'course' ? 13 : 12,
    };
    api.attendance.mockResolvedValue({ ...snapshot(), revision: otherScope.revision, courseId: otherScope.courseId,
      sessions: snapshot().sessions.map(session => ({ ...session, courseId: otherScope.courseId })) });
    page.rerender(<TronClassAttendancePanel {...otherScope} />);
    await page.findByRole('button', { name: '簽到：課堂點名' });
    expect(page.queryByText('校方結果尚未確認，請重新查詢。')).toBeNull();
    expect(api.checkInAttendance).toHaveBeenCalledTimes(1);
  });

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
