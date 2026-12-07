import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useAccountWork, type AccountWorkReuse } from '../hooks/useAccountWork';

// 助理沿用首頁剛查過的「我的工作」，不另外多讀；只在同一條連線、同一個 session 內沿用。
const EVIDENCE: Record<string, unknown> = {
  'class-workspaces': { workspaces: [{
    id: 'cw_11111111-1111-4111-8111-111111111111', title: '資料庫管理', memberRole: 'owner-teacher', state: 'active',
  }] },
  'merchant-applications': { applications: [] },
  'merchant-workspaces': { workspaces: [] },
};
const READS = ['class-workspaces', 'merchant-applications', 'merchant-workspaces'];

type Auth = NonNullable<Parameters<typeof useAccountWork>[0]>;
function connection(fail?: string) {
  const request = jest.fn(async (path: string) => {
    if (path === fail) throw new Error('UPSTREAM_UNAVAILABLE');
    return EVIDENCE[path] ?? {};
  });
  return (accountId: string | null, context = 'native-1'): Auth => ({
    session: accountId ? { platformAccountId: accountId, context } as Auth['session'] : null,
    loading: false, error: null, pendingLogout: false,
    request: request as unknown as Auth['request'],
    isSessionCurrent: () => true,
  } as Auth);
}
const paths = (auth: Auth) => (auth.request as unknown as jest.Mock).mock.calls.map(([path]) => path).sort();
const roles = (state: ReturnType<typeof useAccountWork>) => state.roles.map((role) => role.id);

function mount(auth: Auth | null, reuse: AccountWorkReuse = 'none', readTeaching = true) {
  return renderHook(
    (props: { auth: Auth | null; reuse: AccountWorkReuse }) =>
      useAccountWork(props.auth, { reuse: props.reuse, readTeaching }),
    { initialProps: { auth, reuse } },
  );
}

test('a later entry reuses the landing read instead of reading again', async () => {
  const auth = connection()('pa_1');
  const landing = mount(auth);
  await waitFor(() => expect(roles(landing.result.current)).toEqual(['teaching']));
  expect(paths(auth)).toEqual(READS);
  const assistant = mount(auth, 'only');
  await waitFor(() => expect(roles(assistant.result.current)).toEqual(['teaching']));
  expect(assistant.result.current.pending).toBe(false);
  expect(paths(auth)).toEqual(READS);
});

test('only-reuse stays pending without a recent read and never reads by itself', async () => {
  const auth = connection()('pa_1', 'native-only');
  const view = mount(auth, 'only');
  await act(async () => {});
  expect(view.result.current).toMatchObject({ roles: [], pending: true, failed: false });
  expect(paths(auth)).toEqual([]);
  view.rerender({ auth, reuse: 'recent' });
  await waitFor(() => expect(roles(view.result.current)).toEqual(['teaching']));
  expect(paths(auth)).toEqual(READS);
});

test('another account, another session or another connection never reuses a read', async () => {
  const forConnection = connection();
  const first = forConnection('pa_1', 'native-scope');
  const landing = mount(first);
  await waitFor(() => expect(roles(landing.result.current)).toEqual(['teaching']));
  for (const auth of [forConnection('pa_2', 'native-scope'), forConnection('pa_1', 'native-next'), connection()('pa_1', 'native-scope')]) {
    const view = mount(auth, 'only');
    await act(async () => {});
    expect(view.result.current).toMatchObject({ roles: [], pending: true });
    view.unmount();
  }
});

test('a failed read is not reused, and a store-only read is never offered for reuse', async () => {
  const failing = connection('merchant-workspaces')('pa_1', 'native-failed');
  const landing = mount(failing);
  await waitFor(() => expect(landing.result.current.failed).toBe(true));
  const assistant = mount(failing, 'only');
  await act(async () => {});
  expect(assistant.result.current).toMatchObject({ roles: [], pending: true });

  const drawerOnly = connection()('pa_1', 'native-drawer');
  const drawer = mount(drawerOnly, 'none', false);
  await waitFor(() => expect(drawer.result.current.pending).toBe(false));
  const later = mount(drawerOnly, 'only');
  await act(async () => {});
  expect(later.result.current).toMatchObject({ roles: [], pending: true });
});

test('signing out drops the reusable read for that connection', async () => {
  const forConnection = connection();
  const auth = forConnection('pa_1', 'native-signout');
  const landing = mount(auth);
  await waitFor(() => expect(roles(landing.result.current)).toEqual(['teaching']));
  landing.rerender({ auth: forConnection(null), reuse: 'none' });
  await act(async () => {});
  const assistant = mount(auth, 'only');
  await act(async () => {});
  expect(assistant.result.current).toMatchObject({ roles: [], pending: true });
});
