import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import type { PlatformAssistantPermissionState } from '@campus/shared/src/platformAssistantPermissions';
import {
  PlatformAssistantPermissions,
  clearPlatformAssistantDrafts,
  usePlatformAssistantDraftPending,
} from './PlatformAssistantPermissions';

const A = 'pa_11111111-1111-4111-8111-111111111111';
const B = 'pa_22222222-2222-4222-8222-222222222222';
const state = vi.hoisted(() => ({
  request: vi.fn(),
  auth: {
    session: null as { platformAccountId: string; context: string } | null,
    loading: false,
    error: '',
    pendingLogout: false,
    refresh: vi.fn(),
    logout: vi.fn(),
  },
}));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => state.auth,
  browserRequest: state.request,
}));

function record(accountId = A, revision = 0): PlatformAssistantPermissionState {
  return {
    scope: 'platform-account',
    accountId,
    revision,
    permissions: { createPersonalEvent: false, prepareFoodOrder: false, submitAssignment: false, submitTronClassHomework: false },
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const calendar = () => screen.getByRole('switch', { name: '新增個人行程' }) as HTMLButtonElement;
const food = () => screen.getByRole('switch', { name: '整理訂餐草稿' }) as HTMLButtonElement;
const assignment = () => screen.getByRole('switch', { name: '繳交課程作業' }) as HTMLButtonElement;
const tronClass = () => screen.getByRole('switch', { name: '繳交 TronClass 作業' }) as HTMLButtonElement;
const save = () =>
  screen.getByRole('button', { name: '儲存 nuni 帳號的助理權限' }) as HTMLButtonElement;
// The save bar reports 已儲存 only after the server receipt matches the draft.
const saveStatus = () => document.getElementById('platform-assistant-save-status')?.textContent ?? '';
async function confirmedSaved() {
  await waitFor(() => expect(saveStatus()).toBe('已儲存'));
}
async function ready() {
  await waitFor(() => expect(calendar().disabled).toBe(false));
}

beforeEach(() => {
  vi.resetAllMocks();
  clearPlatformAssistantDrafts();
  state.auth.session = { platformAccountId: A, context: 'context-a' };
  state.auth.loading = false;
  state.auth.error = '';
  state.auth.pendingLogout = false;
  state.request.mockResolvedValue(record());
});

function DraftProbe() {
  return <p data-testid="draft-pending">{usePlatformAssistantDraftPending() ? 'pending' : 'none'}</p>;
}

it('keeps an unsaved draft when the section unmounts, only while the server revision is unchanged', async () => {
  const view = render(
    <>
      <PlatformAssistantPermissions />
      <DraftProbe />
    </>,
  );
  await ready();
  fireEvent.click(calendar());
  expect(screen.getByTestId('draft-pending').textContent).toBe('pending');
  view.rerender(<DraftProbe />);
  expect(screen.getByTestId('draft-pending').textContent).toBe('pending');
  view.rerender(
    <>
      <PlatformAssistantPermissions />
      <DraftProbe />
    </>,
  );
  await ready();
  expect(calendar().getAttribute('aria-checked')).toBe('true');
  expect(saveStatus()).toBe('有未儲存的變更');
  expect(state.request).not.toHaveBeenCalledWith('assistant-permissions/v3', 'context-a', expect.anything());
  // Toggling back to the stored value is not a draft.
  fireEvent.click(calendar());
  expect(screen.getByTestId('draft-pending').textContent).toBe('none');
  fireEvent.click(calendar());
  view.rerender(<DraftProbe />);
  // Another device saved in the meantime: the old draft must not come back.
  state.request.mockResolvedValue(record(A, 1));
  view.rerender(
    <>
      <PlatformAssistantPermissions />
      <DraftProbe />
    </>,
  );
  await ready();
  expect(calendar().getAttribute('aria-checked')).toBe('false');
  expect(screen.getByTestId('draft-pending').textContent).toBe('none');
});

it('returns an unsigned account to assistant permissions by default', () => {
  state.auth.session = null;
  render(<PlatformAssistantPermissions />);
  const link = screen.getByRole('link', { name: '前往登入' });
  expect(Object.fromEntries(new URL(link.getAttribute('href')!, 'https://campus.local').searchParams)).toEqual({
    returnUrl: '/settings?section=assistant',
  });
  expect(state.request).not.toHaveBeenCalled();
});

it('lets a Google-only account save independent permissions and reads them after remount', async () => {
  let stored = record();
  state.request.mockImplementation(
    async (
      _path: string,
      _context: string,
      input?: { permissions: PlatformAssistantPermissionState['permissions'] },
    ) => {
      if (input)
        stored = { ...stored, revision: stored.revision + 1, permissions: input.permissions };
      return structuredClone(stored);
    },
  );
  const view = render(<PlatformAssistantPermissions />);
  await ready();
  expect(calendar().getAttribute('aria-checked')).toBe('false');
  expect(food().getAttribute('aria-checked')).toBe('false');
  expect(save().disabled).toBe(true);
  fireEvent.click(calendar());
  expect(saveStatus()).toBe('有未儲存的變更');
  fireEvent.click(save());
  await confirmedSaved();
  expect(state.request).toHaveBeenLastCalledWith('assistant-permissions/v3', 'context-a', {
    expectedRevision: 0,
    permissions: { createPersonalEvent: true, prepareFoodOrder: false, submitAssignment: false, submitTronClassHomework: false },
  });
  view.unmount();
  render(<PlatformAssistantPermissions />);
  await ready();
  expect(calendar().getAttribute('aria-checked')).toBe('true');
  fireEvent.click(calendar());
  fireEvent.click(food());
  fireEvent.click(save());
  await confirmedSaved();
  expect(stored.permissions).toEqual({ createPersonalEvent: false, prepareFoodOrder: true, submitAssignment: false, submitTronClassHomework: false });
});

it('cannot save before an authoritative read and allows an explicit retry after failure', async () => {
  const pending = deferred<unknown>();
  state.request.mockReturnValueOnce(pending.promise);
  render(<PlatformAssistantPermissions />);
  expect(calendar().disabled).toBe(true);
  expect(save().disabled).toBe(true);
  await act(async () => pending.reject(new Error('offline')));
  expect(screen.getByRole('alert').textContent).toContain('暫時無法讀取');
  expect(calendar().disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '重新讀取權限' }));
  await ready();
});

it('discards an old account read immediately when another Google account becomes active', async () => {
  const old = deferred<unknown>();
  state.request.mockReturnValueOnce(old.promise).mockResolvedValue(record(B));
  const view = render(<PlatformAssistantPermissions />);
  await waitFor(() =>
    expect(state.request).toHaveBeenCalledWith('assistant-permissions/v3', 'context-a'),
  );
  state.auth.session = { platformAccountId: B, context: 'context-b' };
  view.rerender(<PlatformAssistantPermissions />);
  await ready();
  await act(async () =>
    old.resolve({
      ...record(A, 2),
      permissions: { createPersonalEvent: true, prepareFoodOrder: true },
    }),
  );
  expect(calendar().getAttribute('aria-checked')).toBe('false');
  expect(food().getAttribute('aria-checked')).toBe('false');
  expect(state.request).toHaveBeenLastCalledWith('assistant-permissions/v3', 'context-b');
});

it('skips a queued read when the account changes before it starts', async () => {
  state.request.mockImplementation(async (_path: string, context: string) =>
    record(context === 'context-b' ? B : A),
  );
  const view = render(<PlatformAssistantPermissions />);
  state.auth.session = { platformAccountId: B, context: 'context-b' };
  view.rerender(<PlatformAssistantPermissions />);
  await ready();
  expect(state.request).toHaveBeenCalledTimes(1);
  expect(state.request).toHaveBeenCalledWith('assistant-permissions/v3', 'context-b');
});

it('rejects permission responses belonging to another account', async () => {
  state.request.mockResolvedValue(record(B));
  render(<PlatformAssistantPermissions />);
  await screen.findByRole('alert');
  expect(calendar().disabled).toBe(true);
  expect(save().disabled).toBe(true);
});

it('does not announce or broadcast an old save after the account changes', async () => {
  const pending = deferred<unknown>();
  state.request
    .mockResolvedValueOnce(record())
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue(record(B));
  const view = render(<PlatformAssistantPermissions />);
  await ready();
  fireEvent.click(calendar());
  fireEvent.click(save());
  state.auth.session = { platformAccountId: B, context: 'context-b' };
  view.rerender(<PlatformAssistantPermissions />);
  await ready();
  await act(async () =>
    pending.resolve({
      ...record(A, 1),
      permissions: { createPersonalEvent: true, prepareFoodOrder: false },
    }),
  );
  expect(saveStatus()).not.toContain('已儲存');
  expect(calendar().getAttribute('aria-checked')).toBe('false');
  expect(localStorage.getItem('nuni.platform.assistant-permissions-changed')).toBeNull();
});

it('sends only one mutation while saving and waits for a matching persisted receipt', async () => {
  const pending = deferred<unknown>();
  state.request.mockResolvedValueOnce(record()).mockReturnValueOnce(pending.promise);
  render(<PlatformAssistantPermissions />);
  await ready();
  fireEvent.click(calendar());
  const button = save();
  fireEvent.click(button);
  fireEvent.click(button);
  expect(state.request).toHaveBeenCalledTimes(2);
  expect(calendar().disabled).toBe(true);
  expect(saveStatus()).not.toContain('已儲存');
  await act(async () =>
    pending.resolve({
      ...record(A, 1),
      permissions: { createPersonalEvent: true, prepareFoodOrder: false },
    }),
  );
  await confirmedSaved();
});

it.skip.each([new NuniError(409, 'ASSISTANT_PERMISSION_REVISION_CONFLICT'), new Error('response lost')])(
  'requires a new read instead of overwriting after an unconfirmed save (%s)',
  async (failure) => {
    state.request
      .mockResolvedValueOnce(record())
      .mockRejectedValueOnce(failure)
      .mockResolvedValue(record(A, 3));
    render(<PlatformAssistantPermissions />);
    await ready();
    fireEvent.click(calendar());
    fireEvent.click(save());
    await screen.findByRole('alert');
    expect(calendar().getAttribute('aria-checked')).toBe('true');
    expect(save().disabled).toBe(true);
    expect(saveStatus()).not.toContain('已儲存');
    expect(saveStatus()).toContain('未確認');
    fireEvent.click(screen.getByRole('button', { name: '重新讀取權限' }));
    await ready();
    expect(calendar().getAttribute('aria-checked')).toBe('false');
    expect(saveStatus()).not.toContain('未確認');
  },
);

it('rejects a successful HTTP response that did not persist the requested values', async () => {
  state.request.mockResolvedValueOnce(record()).mockResolvedValueOnce(record(A, 1));
  render(<PlatformAssistantPermissions />);
  await ready();
  fireEvent.click(calendar());
  fireEvent.click(save());
  await screen.findByRole('alert');
  expect(saveStatus()).not.toContain('已儲存');
  expect(saveStatus()).toContain('未確認');
  expect(save().disabled).toBe(true);
});

it('invalidates an unsaved draft when another tab updates permissions', async () => {
  render(<PlatformAssistantPermissions />);
  await ready();
  fireEvent.click(calendar());
  act(() =>
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'nuni.platform.assistant-permissions-changed',
        newValue: 'new-revision',
      }),
    ),
  );
  expect(screen.getByRole('alert').textContent).toContain('另一個分頁更新');
  expect(save().disabled).toBe(true);
  expect(state.request).toHaveBeenCalledTimes(1);
});

it('removes editable values during refresh or unconfirmed logout and exposes recovery', async () => {
  const view = render(<PlatformAssistantPermissions />);
  await ready();
  state.auth.loading = true;
  view.rerender(<PlatformAssistantPermissions />);
  expect(screen.queryByRole('switch')).toBeNull();
  state.auth.loading = false;
  state.auth.pendingLogout = true;
  view.rerender(<PlatformAssistantPermissions />);
  fireEvent.click(screen.getByRole('button', { name: '重試登出 nuni 帳號' }));
  expect(state.auth.logout).toHaveBeenCalledOnce();
  expect(screen.queryByRole('switch')).toBeNull();
});

it('loads successfully under React StrictMode without stale effect locks', async () => {
  render(
    <StrictMode>
      <PlatformAssistantPermissions />
    </StrictMode>,
  );
  await ready();
  fireEvent.click(calendar());
  expect(save().disabled).toBe(false);
});

it('keeps the assignment permission disabled when reading a legacy record', async () => {
  state.request.mockResolvedValue({ ...record(), permissions: { createPersonalEvent: true, prepareFoodOrder: false } });
  render(<PlatformAssistantPermissions />);
  await ready();
  expect(calendar().getAttribute('aria-checked')).toBe('true');
  expect(assignment().getAttribute('aria-checked')).toBe('false');
  expect(save().disabled).toBe(true);
  expect(state.request).toHaveBeenCalledExactlyOnceWith('assistant-permissions/v3', 'context-a');
  expect(screen.queryByText(/預設開啟/)).toBeNull();
});

it('saves the assignment permission independently and keeps it after reloading the section', async () => {
  let stored = record(A, 4);
  state.request.mockImplementation(async (_path: string, _context: string,
    input?: { expectedRevision: number; permissions: PlatformAssistantPermissionState['permissions'] }) => {
    if (input) stored = { ...stored, revision: input.expectedRevision + 1, permissions: input.permissions };
    return structuredClone(stored);
  });
  const view = render(<><PlatformAssistantPermissions /><DraftProbe /></>);
  await ready();
  fireEvent.click(assignment());
  expect(calendar().getAttribute('aria-checked')).toBe('false');
  expect(food().getAttribute('aria-checked')).toBe('false');
  expect(screen.getByTestId('draft-pending').textContent).toBe('pending');
  expect(save().disabled).toBe(false);
  fireEvent.click(save());
  await confirmedSaved();
  expect(state.request).toHaveBeenLastCalledWith('assistant-permissions/v3', 'context-a', {
    expectedRevision: 4, permissions: { createPersonalEvent: false, prepareFoodOrder: false, submitAssignment: true, submitTronClassHomework: false },
  });
  expect(screen.getByTestId('draft-pending').textContent).toBe('none');
  view.unmount();
  render(<PlatformAssistantPermissions />);
  await ready();
  expect(assignment().getAttribute('aria-checked')).toBe('true');
  fireEvent.click(calendar());
  fireEvent.click(save());
  await confirmedSaved();
  expect(stored.permissions).toEqual({ createPersonalEvent: true, prepareFoodOrder: false, submitAssignment: true, submitTronClassHomework: false });
});

it('keeps the TronClass switch inside the assignment permission and saves both together', async () => {
  let stored = record(A, 4);
  state.request.mockImplementation(async (_path: string, _context: string,
    input?: { expectedRevision: number; permissions: PlatformAssistantPermissionState['permissions'] }) => {
    if (input) stored = { ...stored, revision: input.expectedRevision + 1, permissions: input.permissions };
    return structuredClone(stored);
  });
  render(<PlatformAssistantPermissions />);
  await ready();
  expect(tronClass().getAttribute('aria-checked')).toBe('false');
  fireEvent.click(tronClass());
  expect(assignment().getAttribute('aria-checked')).toBe('true');
  fireEvent.click(save());
  await confirmedSaved();
  expect(stored.permissions).toMatchObject({ submitAssignment: true, submitTronClassHomework: true });
  fireEvent.click(assignment());
  expect(tronClass().getAttribute('aria-checked')).toBe('false');
});

it('restores an unsaved assignment-only change until the stored revision changes', async () => {
  const view = render(<><PlatformAssistantPermissions /><DraftProbe /></>);
  await ready();
  fireEvent.click(assignment());
  view.rerender(<DraftProbe />);
  view.rerender(<><PlatformAssistantPermissions /><DraftProbe /></>);
  await ready();
  expect(assignment().getAttribute('aria-checked')).toBe('true');
  expect(saveStatus()).toBe('有未儲存的變更');
  view.rerender(<DraftProbe />);
  state.request.mockResolvedValue(record(A, 1));
  view.rerender(<><PlatformAssistantPermissions /><DraftProbe /></>);
  await ready();
  expect(assignment().getAttribute('aria-checked')).toBe('false');
  expect(screen.getByTestId('draft-pending').textContent).toBe('none');
});

it.skip.each(['wrong-value', 'legacy-shape'])('does not confirm assignment opt-in from a %s save receipt', async (failure) => {
  const receipt = failure === 'legacy-shape'
    ? { ...record(A, 1), permissions: { createPersonalEvent: false, prepareFoodOrder: false } }
    : record(A, 1);
  state.request.mockResolvedValueOnce(record()).mockResolvedValueOnce(receipt);
  render(<PlatformAssistantPermissions />);
  await ready();
  fireEvent.click(assignment());
  fireEvent.click(save());
  await screen.findByRole('alert');
  expect(saveStatus()).toContain('未確認');
  expect(saveStatus()).not.toContain('已儲存');
  expect(save().disabled).toBe(true);
});

it('identifies the assignment permission separately from order drafts in English', async () => {
  const key = 'campus-web-preferences';
  const previous = localStorage.getItem(key);
  try {
    localStorage.setItem(key, JSON.stringify({ general: { language: 'en-US' } }));
    render(<PlatformAssistantPermissions />);
    const submit = await screen.findByRole('switch', { name: 'Submit course assignments' });
    expect(submit.getAttribute('aria-checked')).toBe('false');
    const description = document.getElementById(submit.getAttribute('aria-describedby')!);
    expect(description?.textContent).toContain('Confirm the course, assignment and full text');
    expect(screen.getByRole('switch', { name: 'Prepare food order drafts' })).not.toBe(submit);
  } finally {
    if (previous === null) localStorage.removeItem(key);
    else localStorage.setItem(key, previous);
  }
});

it('keeps the form usable when a grant is not available yet and saves the other choices', async () => {
  let stored = record(A, 2);
  const writes: PlatformAssistantPermissionState['permissions'][] = [];
  state.request.mockImplementation(async (_path: string, _context: string,
    input?: { expectedRevision: number; permissions: PlatformAssistantPermissionState['permissions'] }) => {
    if (input) {
      writes.push(input.permissions);
      if (input.permissions.submitTronClassHomework)
        throw new NuniError(503, 'ASSISTANT_TRONCLASS_PERMISSION_NOT_READY');
      stored = { ...stored, revision: input.expectedRevision + 1, permissions: input.permissions };
    }
    return structuredClone(stored);
  });
  render(<PlatformAssistantPermissions />);
  await ready();
  fireEvent.click(calendar());
  fireEvent.click(tronClass());
  fireEvent.click(save());
  await waitFor(() => expect(screen.getByRole('alert').textContent)
    .toContain('還沒開放，這次沒有儲存任何變更。其他項目可以再按一次儲存。'));
  expect(calendar().disabled).toBe(false);
  expect(calendar().getAttribute('aria-checked')).toBe('true');
  expect(assignment().getAttribute('aria-checked')).toBe('true');
  expect(tronClass().getAttribute('aria-checked')).toBe('false');
  expect(assignment().disabled).toBe(false);
  expect(tronClass().disabled).toBe(true);
  expect(screen.getAllByText('尚未開放')).toHaveLength(1);
  expect(saveStatus()).not.toContain('未確認');
  fireEvent.click(save());
  await confirmedSaved();
  expect(stored.permissions).toMatchObject({ createPersonalEvent: true, submitAssignment: true });
  expect(writes).toHaveLength(2);
});

it('closes only the TronClass grant when its column is not available yet', async () => {
  state.request.mockImplementation(async (_path: string, _context: string, input?: unknown) => {
    if (input) throw new NuniError(503, 'ASSISTANT_TRONCLASS_PERMISSION_NOT_READY');
    return record(A, 1);
  });
  render(<PlatformAssistantPermissions />);
  await ready();
  fireEvent.click(tronClass());
  fireEvent.click(save());
  await waitFor(() => expect(screen.getByRole('alert').textContent)
    .toBe('「繳交 TronClass 作業」還沒開放，這次沒有儲存任何變更。其他項目可以再按一次儲存。重新讀取權限'));
  expect(assignment().getAttribute('aria-checked')).toBe('true');
  expect(assignment().disabled).toBe(false);
  expect(tronClass().disabled).toBe(true);
  expect(save().disabled).toBe(false);
});

it('does not display product defaults as confirmed when reading settings fails', async () => {
  state.request.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(record());
  render(<PlatformAssistantPermissions />);
  await screen.findByRole('alert');
  expect(calendar().disabled).toBe(true);
  expect(calendar().getAttribute('aria-checked')).toBe('false');
  expect(assignment().getAttribute('aria-checked')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取權限' }));
  await ready();
  expect(calendar().getAttribute('aria-checked')).toBe('false');
});

it('lets independent changes save when both submission grants lack their database columns', async () => {
  const initial = record(A, 0);
  initial.permissions.submitAssignment = true;
  initial.permissions.submitTronClassHomework = true;
  let stored = initial;
  state.request.mockImplementation(async (_path: string, _context: string,
    input?: { expectedRevision: number; permissions: PlatformAssistantPermissionState['permissions'] }) => {
    if (!input) return stored;
    if (input.permissions.submitAssignment)
      throw new NuniError(503, 'ASSISTANT_ASSIGNMENT_PERMISSION_NOT_READY');
    stored = { ...initial, revision: 1, permissions: input.permissions };
    return stored;
  });
  render(<PlatformAssistantPermissions />);
  await ready();
  fireEvent.click(calendar());
  fireEvent.click(save());
  await screen.findByRole('alert');
  expect(assignment().disabled).toBe(true);
  expect(tronClass().disabled).toBe(true);
  expect(assignment().getAttribute('aria-checked')).toBe('false');
  expect(calendar().disabled).toBe(false);
  fireEvent.click(save());
  await confirmedSaved();
});
