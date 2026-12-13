import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sha256 } from 'js-sha256';
import { NuniError } from '@campus/shared/src/nuni';
import { hasAdmittedTronClassSchoolSession, prepareSchoolSessionUser, TronClassSchoolSessionController, TronClassSchoolSessionError, type SchoolSessionUser } from '@campus/shared/src/tronClassSchoolSession';
import { AccountMemberships } from './AccountMemberships';
import { SchoolSessionOwnerContext } from './SchoolSessionOwnerContext';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  school: { user: null as SchoolSessionUser | null, loading: false },
}));
vi.mock('@/features/nuni/Session', () => ({ browserRequest: mocks.request }));
vi.mock('./AuthGuard', () => ({ useAuth: () => mocks.school }));
const controllers: TronClassSchoolSessionController<SchoolSessionUser>[] = [];
afterEach(async () => {
  for (const controller of controllers.splice(0)) {
    controller.setScope(null);
    await controller.refresh(true);
    controller.dispose();
  }
});
const receipt = {
  membershipId: 'pm_11111111-1111-4111-8111-111111111111',
  tenantId: 'school-a',
  state: 'pending',
  created: true,
};
const refresh = vi.fn();
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.school = { user: null, loading: false };
  mocks.request.mockImplementation(async (_path, _context, input) =>
    input ? receipt : { memberships: [] },
  );
});

async function admittedSchool() {
  const ownerKey = 'platform:account-a';
  const scope = JSON.stringify(['account-a', 'context-a']);
  mocks.school.user = {
    uid: 'pu-410000001',
    getIdTokenResult: async () => ({ claims: {
      schoolId: 'pu', schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2', role: 'student',
      tronClassOwnerKey: ownerKey, tronClassGrantId: sha256(ownerKey),
      bindingRevision: 'a'.repeat(32), schoolIdentityExpiresAt: String(Date.now() + 60_000),
    } }),
  };
  await prepareSchoolSessionUser(mocks.school.user, () => true);
  const controller = new TronClassSchoolSessionController({
    currentUser: () => mocks.school.user,
    signIn: async () => { throw new Error('Retained identity does not exchange'); },
    signOut: async () => { mocks.school.user = null; },
    verifyExisting: async () => true,
    refresh: async () => {},
    changed: () => {},
  });
  controllers.push(controller);
  controller.setScope({
    key: scope, ownerKey, isCurrent: () => true,
    status: async () => ({ connected: false, revision: null, account: null, expiresAt: null }),
    exchange: async () => { throw new Error('No active cookie binding'); },
  });
  await controller.refresh(true);
  return scope;
}

async function verifiedSchoolAccount(proof: unknown = true) {
  const scope = JSON.stringify(['account-a', 'context-a']);
  const signIn = vi.fn(async (): Promise<SchoolSessionUser> => { throw new Error('An unknown role cannot sign in'); });
  const controller = new TronClassSchoolSessionController({
    currentUser: () => mocks.school.user, signIn,
    signOut: async () => { mocks.school.user = null; },
    verifyExisting: async () => false, refresh: async () => {}, changed: () => {},
  });
  controllers.push(controller);
  controller.setScope({
    key: scope, ownerKey: 'platform:account-a', isCurrent: () => true,
    status: async () => ({ connected: true, revision: 'a'.repeat(32), account: 'private-school-account', expiresAt: new Date(Date.now() + 60_000).toISOString() }),
    exchange: async () => { throw new TronClassSchoolSessionError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', proof); },
  });
  await controller.refresh(true);
  return { scope, controller, signIn };
}

it('shows a verified school account with qualification pending without a Firebase identity or membership write', async () => {
  const { scope, controller, signIn } = await verifiedSchoolAccount();
  render(
    <SchoolSessionOwnerContext.Provider value={scope}>
      <AccountMemberships context="context-a" refreshAccount={refresh} />
    </SchoolSessionOwnerContext.Provider>,
  );
  await screen.findByRole('form', { name: '申請其他學校資格' });
  expect(screen.getByText('靜宜大學')).toBeTruthy();
  expect(screen.getByText('TronClass 帳號已驗證')).toBeTruthy();
  expect(screen.getByText('學生／教師資格待確認')).toBeTruthy();
  expect(screen.queryByText(/沒有學校資格紀錄|private-school-account/)).toBeNull();
  expect(hasAdmittedTronClassSchoolSession(mocks.school.user, scope)).toBe(false);
  expect(signIn).not.toHaveBeenCalled();
  expect(mocks.request.mock.calls.every(call => call[2] === undefined)).toBe(true);
  act(() => { controller.setScope(undefined); });
  expect(screen.queryByText('TronClass 帳號已驗證')).toBeNull();
  expect(screen.queryByText('學生／教師資格待確認')).toBeNull();
  expect(screen.getByText('這個帳號目前沒有學校資格紀錄。')).toBeTruthy();
});

it.each(['owner', 'context'])('does not display the previous verified account in a new %s', async kind => {
  const { scope } = await verifiedSchoolAccount();
  const content = (key: string, context = 'context-a') => (
    <SchoolSessionOwnerContext.Provider value={key}>
      <AccountMemberships context={context} refreshAccount={refresh} />
    </SchoolSessionOwnerContext.Provider>
  );
  const view = render(content(scope));
  await screen.findByText('TronClass 帳號已驗證');
  view.rerender(content(JSON.stringify([kind === 'owner' ? 'account-b' : 'account-a',
    kind === 'context' ? 'context-b' : 'context-a']), kind === 'context' ? 'context-b' : 'context-a'));
  expect(screen.queryByText('TronClass 帳號已驗證')).toBeNull();
  expect(screen.queryByText('學生／教師資格待確認')).toBeNull();
  await screen.findByRole('form', { name: '申請學校資格' });
});

it.each(['paused', 'expired'])('hides account-only verification when the platform reader is %s', async state => {
  const { scope } = await verifiedSchoolAccount();
  if (state === 'expired') mocks.request.mockRejectedValueOnce(new NuniError(401, 'SESSION_EXPIRED'));
  render(
    <SchoolSessionOwnerContext.Provider value={scope}>
      <AccountMemberships context="context-a" paused={state === 'paused'} refreshAccount={refresh} />
    </SchoolSessionOwnerContext.Provider>,
  );
  if (state === 'expired') await screen.findByText('登入已失效或帳號已變更，學校資格已隱藏。');
  expect(screen.queryByText('TronClass 帳號已驗證')).toBeNull();
  expect(screen.queryByText('學生／教師資格待確認')).toBeNull();
});

it.each([false, undefined])('does not show an account verification badge without positive proof (%s)', async proof => {
  const { scope } = await verifiedSchoolAccount(proof === undefined ? null : proof);
  render(
    <SchoolSessionOwnerContext.Provider value={scope}>
      <AccountMemberships context="context-a" refreshAccount={refresh} />
    </SchoolSessionOwnerContext.Provider>,
  );
  await screen.findByRole('form', { name: '申請學校資格' });
  expect(screen.queryByText('TronClass 帳號已驗證')).toBeNull();
  expect(screen.queryByText('學生／教師資格待確認')).toBeNull();
});

it('shows an admitted school identity even when the separate membership list is empty', async () => {
  const scope = await admittedSchool();
  render(
    <SchoolSessionOwnerContext.Provider value={scope}>
      <AccountMemberships context="context-a" refreshAccount={refresh} />
    </SchoolSessionOwnerContext.Provider>,
  );
  await screen.findByRole('form', { name: '申請其他學校資格' });
  expect(screen.getByText('靜宜大學')).toBeTruthy();
  expect(screen.getByText('TronClass 帳號已登入・已驗證')).toBeTruthy();
  expect(screen.queryByText('學生／教師資格待確認')).toBeNull();
  expect(screen.queryByText(/沒有學校資格紀錄/)).toBeNull();
  expect(mocks.request).toHaveBeenCalledWith('memberships', 'context-a');
  expect(mocks.request.mock.calls.every((call) => call[2] === undefined)).toBe(true);
});

it('immediately hides the previous account identity when its owner or context changes', async () => {
  const scope = await admittedSchool();
  const content = (value: string, context: string) => (
    <SchoolSessionOwnerContext.Provider value={value}>
      <AccountMemberships context={context} refreshAccount={refresh} />
    </SchoolSessionOwnerContext.Provider>
  );
  const view = render(content(scope, 'context-a'));
  await screen.findByText('TronClass 帳號已登入・已驗證');
  view.rerender(content(JSON.stringify(['account-a', 'context-b']), 'context-b'));
  expect(screen.queryByText('TronClass 帳號已登入・已驗證')).toBeNull();
  await screen.findByRole('form', { name: '申請學校資格' });
  view.rerender(content(JSON.stringify(['account-b', 'context-a']), 'context-a'));
  expect(screen.queryByText('TronClass 帳號已登入・已驗證')).toBeNull();
});

it('does not treat an independent school login or a claimed profile as a linked platform identity', async () => {
  mocks.school.user = { uid: 'pu-410000001', getIdTokenResult: async () => ({ claims: { schoolId: 'pu', role: 'student' } }) };
  render(
    <SchoolSessionOwnerContext.Provider value={JSON.stringify(['account-a', 'context-a'])}>
      <AccountMemberships context="context-a" refreshAccount={refresh} />
    </SchoolSessionOwnerContext.Provider>,
  );
  await screen.findByRole('form', { name: '申請學校資格' });
  expect(screen.queryByText('TronClass 帳號已登入・已驗證')).toBeNull();
});

it('hides the linked identity when the platform rejects the membership reader session', async () => {
  const scope = await admittedSchool();
  mocks.request.mockRejectedValueOnce(new NuniError(409, 'SESSION_CHANGED'));
  render(
    <SchoolSessionOwnerContext.Provider value={scope}>
      <AccountMemberships context="context-a" refreshAccount={refresh} />
    </SchoolSessionOwnerContext.Provider>,
  );
  await screen.findByText('登入已失效或帳號已變更，學校資格已隱藏。');
  expect(screen.queryByText('TronClass 帳號已登入・已驗證')).toBeNull();
});
async function form() {
  const view = render(
    <AccountMemberships key="context-a" context="context-a" refreshAccount={refresh} />,
  );
  await screen.findByRole('form', { name: '申請學校資格' });
  return view;
}
function fill(email = 'Student@school.edu.tw') {
  fireEvent.change(screen.getByLabelText('學校配發的電子郵件'), { target: { value: email } });
}
function submit() {
  fireEvent.submit(screen.getByRole('form', { name: '申請學校資格' }));
}

it('submits only the school-issued email and reports pending verification before refreshing real memberships', async () => {
  await form();
  fill();
  submit();
  await screen.findByText('申請已收件，等待學校驗證。送出申請不會授予學生、教師或管理權限。');
  expect(mocks.request).toHaveBeenCalledWith('memberships', 'context-a', {
    claimedEmail: 'student@school.edu.tw',
  });
  await waitFor(() =>
    expect(mocks.request.mock.calls.filter((call) => call[2] === undefined)).toHaveLength(2),
  );
  expect(screen.queryByText(/已寄出|驗證信|信箱已驗證/)).toBeNull();
});
it('blocks invalid input before issuing a request', async () => {
  await form();
  fill('not-an-email');
  submit();
  expect(screen.getByRole('alert').textContent).toBe('請填寫學校配發的完整電子郵件地址。');
  expect(mocks.request).toHaveBeenCalledTimes(1);
});
it('prevents same-tick duplicate requests and retries an unknown response with its original email', async () => {
  await form();
  const pending = deferred<unknown>();
  mocks.request.mockImplementationOnce(() => pending.promise);
  fill('Student@school.edu.tw');
  act(() => {
    submit();
    submit();
  });
  expect(mocks.request.mock.calls.filter((call) => call[2])).toHaveLength(1);
  await act(async () => pending.reject(new NuniError(0, 'NETWORK_ERROR')));
  expect((screen.getByLabelText('學校配發的電子郵件') as HTMLInputElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('學校配發的電子郵件'), {
    target: { value: 'other@school.edu.tw' },
  });
  fireEvent.click(screen.getByRole('button', { name: '重試確認申請' }));
  await screen.findByText('申請已收件，等待學校驗證。送出申請不會授予學生、教師或管理權限。');
  const writes = mocks.request.mock.calls.filter((call) => call[2]);
  expect(writes).toHaveLength(2);
  expect(writes[1][2]).toEqual(writes[0][2]);
});
it('allows correction after a definite school-email mismatch', async () => {
  await form();
  mocks.request.mockRejectedValueOnce(new NuniError(400, 'MEMBERSHIP_CLAIM_INVALID'));
  fill('me@gmail.com');
  submit();
  await screen.findByText(
    '這個信箱無法對應目前開放資格申請的合作學校。請確認學校配發的信箱，或聯絡該校管理者。',
  );
  expect((screen.getByLabelText('學校配發的電子郵件') as HTMLInputElement).disabled).toBe(false);
  fill('me@school.edu.tw');
  submit();
  await screen.findByText('申請已收件，等待學校驗證。送出申請不會授予學生、教師或管理權限。');
  expect(mocks.request).toHaveBeenCalledWith('memberships', 'context-a', {
    claimedEmail: 'me@school.edu.tw',
  });
});
it.each(['pending', 'verified', 'rejected', 'revoked'])(
  'describes the existing %s record without promising a new verification',
  async (state) => {
    await form();
    mocks.request.mockResolvedValueOnce({ ...receipt, state, created: false });
    fill();
    submit();
    await screen.findByText(/未建立重複申請；如需更正/);
    expect(screen.queryByText(/申請已收件，等待/)).toBeNull();
  },
);
it('does not offer an application form while membership reads fail', async () => {
  mocks.request.mockRejectedValueOnce(new NuniError(503, 'UNAVAILABLE'));
  render(<AccountMemberships context="context-a" refreshAccount={refresh} />);
  await screen.findByText('目前無法讀取學校資格，請稍後再試。');
  expect(screen.queryByRole('form')).toBeNull();
});
it('drops a successful response from a previous account and clears its draft', async () => {
  const view = await form();
  const late = deferred<unknown>();
  mocks.request.mockImplementationOnce(() => late.promise);
  fill();
  submit();
  view.rerender(
    <AccountMemberships key="context-b" context="context-b" refreshAccount={refresh} />,
  );
  await screen.findByRole('form', { name: '申請學校資格' });
  await act(async () => late.resolve(receipt));
  expect(screen.queryByText(/申請已收件，等待/)).toBeNull();
  expect((screen.getByLabelText('學校配發的電子郵件') as HTMLInputElement).value).toBe('');
  expect(mocks.request.mock.calls.filter((call) => call[1] === 'context-b')).toHaveLength(1);
});
it('hides the application after a session change and asks for account verification', async () => {
  await form();
  mocks.request.mockRejectedValueOnce(new NuniError(409, 'SESSION_CHANGED'));
  fill();
  submit();
  await screen.findByText('登入已失效或帳號已變更，學校資格已隱藏。');
  expect(screen.queryByRole('form')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新確認帳號' }));
  expect(refresh).toHaveBeenCalledOnce();
});
it('retains the confirmed receipt if the follow-up list read fails without showing an editable form', async () => {
  await form();
  mocks.request
    .mockResolvedValueOnce(receipt)
    .mockRejectedValueOnce(new NuniError(503, 'UNAVAILABLE'));
  fill();
  submit();
  await screen.findByText('目前無法讀取學校資格，請稍後再試。');
  expect(screen.getByText(/申請已收件，等待學校驗證/)).toBeTruthy();
  expect(screen.queryByRole('form')).toBeNull();
});

it.each(['admitted', 'account-only'])('does not create a second PU verification request for an already verified %s school account', async kind => {
  const scope = kind === 'admitted' ? await admittedSchool() : (await verifiedSchoolAccount()).scope;
  render(<SchoolSessionOwnerContext.Provider value={scope}><AccountMemberships context="context-a" refreshAccount={refresh} /></SchoolSessionOwnerContext.Provider>);
  const form = await screen.findByRole('form', { name: '申請其他學校資格' });
  fill(' Student@PU.EDU.TW ');
  fireEvent.submit(form);
  expect(screen.getByText('你的靜宜 TronClass 帳號已驗證，不需要再次申請。')).toBeTruthy();
  expect(mocks.request.mock.calls.every(call => call[2] === undefined)).toBe(true);
  fill('student@other.edu.tw');
  fireEvent.submit(form);
  await waitFor(() => expect(mocks.request).toHaveBeenCalledWith('memberships', 'context-a', { claimedEmail: 'student@other.edu.tw' }));
});
