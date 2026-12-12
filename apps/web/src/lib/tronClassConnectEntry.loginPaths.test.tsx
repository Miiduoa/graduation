import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { schoolPreferenceKey } from '@/components/SelectedSchoolProvider';

const platform = vi.hoisted(() => ({
  session: null as { platformAccountId: string } | null,
  loading: false,
  pendingLogout: false,
  error: '',
}));
const firebase = vi.hoisted(() => ({
  user: null as { uid: string; isAnonymous?: boolean } | null,
  loading: false,
  error: null as Error | null,
}));
const selection = vi.hoisted(() => ({
  selectedSchoolId: null as string | null,
  selectedSchool: null as { id: string; name: string } | null,
  loading: false,
}));
const request = vi.hoisted(() => vi.fn());

vi.mock('@/components/AuthGuard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/AuthGuard')>();
  return {
    ...actual,
    useOptionalAuth: () => firebase,
  };
});
vi.mock('@/features/nuni/Session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/nuni/Session')>();
  return {
    ...actual,
    useOptionalNuniSession: () => platform,
    browserRequest: (...args: unknown[]) => request(...args),
  };
});
vi.mock('@/components/SelectedSchoolProvider', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/SelectedSchoolProvider')>();
  return {
    ...actual,
    useOptionalSelectedSchool: () => selection,
  };
});

import { useTronClassConnectEntryVisible } from './tronClassConnectEntry';

function resetIdentity() {
  Object.assign(platform, {
    session: null,
    loading: false,
    pendingLogout: false,
    error: '',
  });
  Object.assign(firebase, { user: null, loading: false, error: null });
  Object.assign(selection, { selectedSchoolId: null, selectedSchool: null, loading: false });
  localStorage.clear();
  request.mockReset();
  request.mockResolvedValue({ studentId: true, tronClassWorkspace: true });
}

describe('useTronClassConnectEntryVisible login paths', () => {
  beforeEach(resetIdentity);

  it('shows the entry after 學號登入 even without a nuni platform session', async () => {
    firebase.user = { uid: 'pu-1110700321', isAnonymous: false };
    localStorage.setItem(schoolPreferenceKey(null), JSON.stringify({ schoolId: 'pu' }));
    const view = renderHook(() => useTronClassConnectEntryVisible());
    await waitFor(() => expect(view.result.current).toBe(true));
    expect(request).toHaveBeenCalledWith(
      'sign-in-options',
      undefined,
      undefined,
      undefined,
      { scope: 'school', schoolId: 'pu' },
    );
  });

  it('shows the entry after Google login using the guest 靜宜 preference', async () => {
    platform.session = { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111' };
    localStorage.setItem(schoolPreferenceKey(null), JSON.stringify({ schoolId: 'pu' }));
    const view = renderHook(() => useTronClassConnectEntryVisible());
    await waitFor(() => expect(view.result.current).toBe(true));
    expect(request).toHaveBeenCalledWith(
      'sign-in-options',
      undefined,
      undefined,
      undefined,
      { scope: 'school', schoolId: 'pu' },
    );
  });

  it('shows the entry after nuni account login using the guest 靜宜 preference', async () => {
    platform.session = { platformAccountId: 'pa_22222222-2222-4222-8222-222222222222' };
    localStorage.setItem(schoolPreferenceKey(null), JSON.stringify({ schoolId: 'pu' }));
    const view = renderHook(() => useTronClassConnectEntryVisible());
    await waitFor(() => expect(view.result.current).toBe(true));
  });

  it('shows the entry for a returning nuni account that already selected 靜宜', async () => {
    platform.session = { platformAccountId: 'pa_33333333-3333-4333-8333-333333333333' };
    selection.selectedSchoolId = 'pu';
    selection.selectedSchool = { id: 'pu', name: '靜宜大學' };
    const view = renderHook(() => useTronClassConnectEntryVisible());
    await waitFor(() => expect(view.result.current).toBe(true));
  });

  it('keeps guests, other campuses and a closed workspace flag hidden', async () => {
    selection.selectedSchoolId = 'pu';
    selection.selectedSchool = { id: 'pu', name: '靜宜大學' };
    const guest = renderHook(() => useTronClassConnectEntryVisible());
    await waitFor(() => expect(guest.result.current).toBe(false));

    platform.session = { platformAccountId: 'pa_44444444-4444-4444-8444-444444444444' };
    selection.selectedSchoolId = 'ntu';
    selection.selectedSchool = { id: 'ntu', name: '國立臺灣大學' };
    request.mockResolvedValue({ studentId: false });
    const otherSchool = renderHook(() => useTronClassConnectEntryVisible());
    await waitFor(() => expect(otherSchool.result.current).toBe(false));

    selection.selectedSchoolId = 'pu';
    selection.selectedSchool = { id: 'pu', name: '靜宜大學' };
    request.mockResolvedValue({ studentId: true });
    const flagOff = renderHook(() => useTronClassConnectEntryVisible());
    await waitFor(() => expect(flagOff.result.current).toBe(false));
  });
});
