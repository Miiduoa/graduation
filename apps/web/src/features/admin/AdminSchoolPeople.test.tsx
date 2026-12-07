import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  AdminSchoolPeople,
  operatorPeopleTransport,
  type SchoolPeopleResource,
  type SchoolPeopleTransport,
} from './AdminSchoolPeople';
import type { OversightPeople, OversightPerson } from './oversightApi';

const context = 'a'.repeat(43);
const fetcher = vi.fn();

function ok(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function deferred() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function person(
  personId: string,
  displayName: string,
  role: OversightPerson['role'],
  state: OversightPerson['state'] = 'active',
): OversightPerson {
  return {
    personId,
    displayName,
    email: `${personId}@a.edu.tw`,
    role,
    roleLabel: role === 'school_admin' ? '學校管理員' : '學校職員',
    state,
    stateLabel: state === 'active' ? '使用中' : state === 'suspended' ? '已停用' : '已移除',
  };
}

function roster(people: OversightPerson[], tenantId = 'school-a'): OversightPeople {
  const roleAdmins = people
    .filter((row) => row.role === 'school_admin' && row.state === 'active')
    .map((row) => ({ personId: row.personId, displayName: row.displayName }));
  return {
    tenantId,
    displayName: '第一大學',
    tenantState: 'provisioned',
    hasRoleAdmin: roleAdmins.length > 0,
    roleAdmins,
    people,
    honesty: '',
  };
}

const admin = person('admin-a', '現任管理員', 'school_admin');
const staff = person('staff-b', '教務職員', 'school_staff');

/** Hosts the section the way a school page does: it owns the list and reloads it. */
function Harness({
  initial,
  canEdit = true,
  disabled = false,
  tenantId = 'school-a',
  transport,
  showSignInGuide,
  onChanged = () => {},
  onDraftChange,
}: {
  initial: OversightPeople;
  canEdit?: boolean;
  disabled?: boolean;
  tenantId?: string;
  transport?: SchoolPeopleTransport;
  showSignInGuide?: boolean;
  onChanged?: () => void;
  onDraftChange?: (dirty: boolean) => void;
}) {
  const [value] = useState(initial);
  const people: SchoolPeopleResource = { value, loading: false, reload: () => {} };
  return (
    <AdminSchoolPeople
      transport={transport ?? operatorPeopleTransport(tenantId, context)}
      tenantId={tenantId}
      schoolName="第一大學"
      people={people}
      canEdit={canEdit}
      lockedHint="已開通的學校要先在上方開始代操作，才能新增或調整校方人員。"
      disabled={disabled}
      showSignInGuide={showSignInGuide}
      onChanged={onChanged}
      onDraftChange={onDraftChange}
    />
  );
}

function posts() {
  return fetcher.mock.calls.filter(([, options]) => options?.method === 'POST');
}

beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal('fetch', fetcher);
  window.history.replaceState(null, '', '/admin#schools/school-a');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('adds a staff member by Google sign-in address and shows the confirmed list at once', async () => {
  fetcher.mockResolvedValue(ok(roster([admin, staff])));
  const onChanged = vi.fn();
  const onDraftChange = vi.fn();
  render(<Harness initial={roster([admin])} onChanged={onChanged} onDraftChange={onDraftChange} />);
  const account = screen.getByLabelText('對方的 Google 登入信箱');
  expect(screen.getByRole('combobox', { name: '角色' })).toHaveProperty('value', 'school_staff');
  fireEvent.change(account, { target: { value: '  staff-b@a.edu.tw ' } });
  expect(onDraftChange).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }));
  await screen.findByText('已將這個帳號加入第一大學的學校職員。');
  expect(posts()).toHaveLength(1);
  expect(posts()[0][0]).toBe('/api/platform-admin/people/bind');
  expect(JSON.parse(posts()[0][1].body)).toEqual({
    tenantId: 'school-a',
    role: 'school_staff',
    email: 'staff-b@a.edu.tw',
    idempotencyKey: expect.any(String),
  });
  expect(posts()[0][1].headers['X-Campus-Session']).toBe(context);
  // The server's answer is shown before the page's own reload lands.
  expect(screen.getByText('教務職員')).toBeTruthy();
  expect((account as HTMLInputElement).value).toBe('');
  expect(onChanged).toHaveBeenCalledOnce();
  await waitFor(() => expect(onDraftChange).toHaveBeenLastCalledWith(false));
});

it('does not promise opening when a school that is already open or closed has no administrator', () => {
  render(<Harness initial={{ ...roster([]), tenantState: 'suspended' }} />);
  expect(
    screen.getByText('這所學校目前沒有學校管理員。請在下方新增一位管理員，校方才能自己管理人員。'),
  ).toBeTruthy();
  expect(screen.queryByText(/之後才能開通/)).toBeNull();
});

it('makes the first person an administrator without offering another role', async () => {
  fetcher.mockResolvedValue(ok(roster([admin])));
  render(<Harness initial={roster([])} />);
  expect(
    screen.getByText('這所學校還沒有學校管理員。請在下方新增第一位管理員，之後才能開通。'),
  ).toBeTruthy();
  expect(screen.getByText('目前沒有任何校方人員。')).toBeTruthy();
  expect(screen.getByRole('combobox', { name: '角色' })).toHaveProperty('value', 'school_admin');
  expect(screen.queryByRole('option', { name: '學校職員' })).toBeNull();
  expect(screen.getByText('第一位人員必須是學校管理員。')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('對方的 Google 登入信箱'), {
    target: { value: 'admin-a@a.edu.tw' },
  });
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }));
  await screen.findByText('已將這個帳號設為第一大學的學校管理員。');
  expect(JSON.parse(posts()[0][1].body)).toMatchObject({ role: 'school_admin' });
  // With an administrator in place, staff can be added next.
  expect(screen.getByRole('option', { name: '學校職員' })).toBeTruthy();
});

it('says what to do when the address has never signed in', async () => {
  fetcher.mockResolvedValue(ok({ error: 'SCHOOL_FIRST_TEACHER_ACCOUNT_NOT_FOUND' }, 404));
  const onChanged = vi.fn();
  render(<Harness initial={roster([admin])} onChanged={onChanged} />);
  const account = screen.getByLabelText('對方的 Google 登入信箱');
  fireEvent.change(account, { target: { value: 'new-teacher@a.edu.tw' } });
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    '找不到這個信箱的帳號。請對方先到登入頁用這個 Google 帳號登入一次，再回來新增。',
  );
  // Nothing was added, and the address is still there to retry after they sign in.
  expect((account as HTMLInputElement).value).toBe('new-teacher@a.edu.tw');
  expect(onChanged).not.toHaveBeenCalled();
});

it.each([
  [
    'SCHOOL_PERSON_ALREADY_BOUND',
    409,
    '這個帳號已經是這所學校的校方人員。要調整角色，請直接在名單上操作。',
  ],
  ['SCHOOL_OPS_PROXY_REQUIRED', 403, '代操作已到期或尚未開始，請先開始代操作再試一次。'],
  ['RATE_LIMITED', 429, '操作較頻繁，請稍候一分鐘再試。'],
])('explains a %s refusal in plain words', async (code, status, message) => {
  fetcher.mockResolvedValue(ok({ error: code }, status));
  render(<Harness initial={roster([admin])} />);
  fireEvent.change(screen.getByLabelText('對方的 Google 登入信箱'), {
    target: { value: 'staff-b@a.edu.tw' },
  });
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }));
  expect((await screen.findByRole('alert')).textContent).toBe(message);
});

it('sends one request per click and reuses its key when an unclear failure is retried', async () => {
  const first = deferred();
  fetcher.mockReturnValueOnce(first.promise).mockResolvedValue(ok(roster([admin, staff])));
  render(<Harness initial={roster([admin])} />);
  fireEvent.change(screen.getByLabelText('對方的 Google 登入信箱'), {
    target: { value: 'staff-b@a.edu.tw' },
  });
  const form = screen.getByRole('form', { name: '新增校方人員' });
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  expect(posts()).toHaveLength(1);
  await act(async () => first.resolve(ok({}, 503)));
  await screen.findByText('新增人員沒有完成，請稍後再試。');
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }));
  await screen.findByText('已將這個帳號加入第一大學的學校職員。');
  const bodies = posts().map(([, options]) => JSON.parse(options.body));
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toEqual(bodies[0]);
});

it('returns an ended session to the administrator sign-in for this exact school', async () => {
  fetcher.mockResolvedValue(ok({}, 401));
  const replace = vi.fn();
  vi.stubGlobal('location', { ...window.location, replace });
  render(<Harness initial={roster([admin])} />);
  fireEvent.change(screen.getByLabelText('對方的 Google 登入信箱'), {
    target: { value: 'staff-b@a.edu.tw' },
  });
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }));
  await waitFor(() =>
    expect(replace).toHaveBeenCalledWith('/admin/login?returnUrl=%2Fadmin%23schools%2Fschool-a#'),
  );
});

it('does not trust an answer about another school', async () => {
  fetcher.mockResolvedValue(ok(roster([admin, staff], 'school-b')));
  const onChanged = vi.fn();
  render(<Harness initial={roster([admin])} onChanged={onChanged} />);
  fireEvent.change(screen.getByLabelText('對方的 Google 登入信箱'), {
    target: { value: 'staff-b@a.edu.tw' },
  });
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }));
  await screen.findByText('無法確認操作結果，請重新讀取人員名單。');
  expect(screen.queryByText('教務職員')).toBeNull();
  expect(onChanged).not.toHaveBeenCalled();
});

it('promotes a staff member to administrator in one step', async () => {
  const promoted = { ...staff, role: 'school_admin' as const, roleLabel: '學校管理員' };
  fetcher.mockResolvedValue(ok(roster([admin, promoted])));
  render(<Harness initial={roster([admin, staff])} />);
  fireEvent.click(screen.getByRole('button', { name: '設為管理員教務職員' }));
  await screen.findByText('教務職員現在是學校管理員。');
  expect(posts()[0][0]).toBe('/api/platform-admin/people/school-a/staff-b/role');
  expect(JSON.parse(posts()[0][1].body)).toEqual({
    role: 'school_admin',
    idempotencyKey: expect.any(String),
  });
  // Two administrators now, so either one can step down.
  expect(screen.getByRole('button', { name: '改為職員現任管理員' })).toHaveProperty(
    'disabled',
    false,
  );
});

it('keeps the only administrator in place and says how to replace them', () => {
  render(<Harness initial={roster([admin, staff])} />);
  for (const name of ['改為職員現任管理員', '停用現任管理員']) {
    const button = screen.getByRole('button', { name });
    expect(button).toHaveProperty('disabled', true);
    expect(button.getAttribute('title')).toBe('至少要保留一位學校管理員');
  }
  expect(
    screen.getByText(
      '目前只有一位學校管理員。要更換管理員，請先新增或指定另一位，再調整原本那位。',
    ),
  ).toBeTruthy();
  expect(posts()).toHaveLength(0);
});

it('asks before suspending someone and can be cancelled', async () => {
  fetcher.mockResolvedValue(
    ok(roster([admin, { ...staff, state: 'suspended', stateLabel: '已停用' }])),
  );
  render(<Harness initial={roster([admin, staff])} />);
  fireEvent.click(screen.getByRole('button', { name: '停用教務職員' }));
  expect(screen.getByText('確定要停用教務職員？')).toBeTruthy();
  expect(posts()).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByText('確定要停用教務職員？')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '停用教務職員' }));
  fireEvent.click(screen.getByRole('button', { name: '確定停用' }));
  await screen.findByText('已停用教務職員，對方暫時不能使用校方功能。');
  expect(posts()).toHaveLength(1);
  expect(posts()[0][0]).toBe('/api/platform-admin/people/school-a/staff-b/suspend');
  expect(JSON.parse(posts()[0][1].body)).toEqual({ idempotencyKey: expect.any(String) });
  // A suspended person can come back or be removed for good.
  const row = within(screen.getByText('教務職員').closest('tr')!);
  expect(row.getByText('已停用')).toBeTruthy();
  expect(row.getByRole('button', { name: '恢復教務職員' })).toBeTruthy();
  expect(row.getByRole('button', { name: '移除教務職員' })).toBeTruthy();
});

it('restores a suspended person at once and removes one only after confirmation', async () => {
  const suspended = person('staff-b', '教務職員', 'school_staff', 'suspended');
  const revoked = person('staff-c', '離職職員', 'school_staff', 'revoked');
  fetcher.mockImplementation(async (url: string) =>
    ok(
      roster(
        url.endsWith('/restore')
          ? [admin, staff, revoked]
          : [admin, person('staff-b', '教務職員', 'school_staff', 'revoked'), revoked],
      ),
    ),
  );
  render(<Harness initial={roster([admin, suspended, revoked])} />);
  // Someone already removed can only be brought back.
  const gone = within(screen.getByText('離職職員').closest('tr')!);
  expect(gone.getAllByRole('button').map((button) => button.textContent)).toEqual(['恢復']);
  fireEvent.click(screen.getByRole('button', { name: '移除教務職員' }));
  expect(posts()).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '確定移除' }));
  await screen.findByText('已移除教務職員的校方身分。');
  expect(posts()[0][0]).toBe('/api/platform-admin/people/school-a/staff-b/revoke');
  fireEvent.click(screen.getByRole('button', { name: '恢復教務職員' }));
  await screen.findByText('已恢復教務職員的校方身分。');
  expect(posts()[1][0]).toBe('/api/platform-admin/people/school-a/staff-b/restore');
});

it('explains why the last administrator cannot be changed when the server refuses', async () => {
  const second = person('admin-c', '第二位管理員', 'school_admin');
  fetcher.mockResolvedValue(ok({ error: 'SCHOOL_LAST_ADMIN_REQUIRED' }, 409));
  render(<Harness initial={roster([admin, second])} />);
  fireEvent.click(screen.getByRole('button', { name: '改為職員第二位管理員' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    '至少要保留一位學校管理員，請先指派另一位管理員。',
  );
});

it('locks every control until the school page allows editing', () => {
  render(<Harness initial={roster([admin, staff])} canEdit={false} />);
  expect(
    screen.getByText('已開通的學校要先在上方開始代操作，才能新增或調整校方人員。'),
  ).toBeTruthy();
  expect(screen.getByLabelText('對方的 Google 登入信箱')).toHaveProperty('disabled', true);
  expect(screen.getByRole('button', { name: '新增人員' })).toHaveProperty('disabled', true);
  expect(screen.getByRole('button', { name: '設為管理員教務職員' })).toHaveProperty(
    'disabled',
    true,
  );
  fireEvent.submit(screen.getByRole('form', { name: '新增校方人員' }));
  expect(fetcher).not.toHaveBeenCalled();
});

it('does not send anything while the page is revalidating the session', () => {
  render(<Harness initial={roster([admin, staff])} disabled />);
  fireEvent.click(screen.getByRole('button', { name: '設為管理員教務職員' }));
  expect(fetcher).not.toHaveBeenCalled();
});

it('never offers to change the demonstration school', () => {
  render(<Harness initial={roster([admin, staff], 'campus-demo')} tenantId="campus-demo" />);
  expect(screen.getByText('示範學校不開放調整校方人員。')).toBeTruthy();
  expect(screen.getByRole('button', { name: '新增人員' })).toHaveProperty('disabled', true);
  expect(screen.getByRole('button', { name: '停用教務職員' })).toHaveProperty('disabled', true);
});

it('tells the operator how the other person signs in and copies the page address', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { ...window.navigator, clipboard: { writeText } });
  render(<Harness initial={roster([admin])} />);
  const guide = within(screen.getByRole('complementary', { name: '校方人員怎麼登入' }));
  expect(guide.getByText('/login')).toBeTruthy();
  expect(guide.getByText('/school/admin')).toBeTruthy();
  expect(guide.getByText(/不需要另外設定密碼/)).toBeTruthy();
  fireEvent.click(guide.getByRole('button', { name: '複製學校管理頁網址' }));
  await guide.findByText('已複製，可以直接貼給對方。');
  expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/school/admin`);
});

it('shows the address to copy by hand when the browser refuses the clipboard', async () => {
  vi.stubGlobal('navigator', {
    ...window.navigator,
    clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
  });
  render(<Harness initial={roster([admin])} />);
  fireEvent.click(screen.getByRole('button', { name: '複製學校管理頁網址' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    `無法自動複製，請手動複製網址：${window.location.origin}/school/admin`,
  );
});

it('leaves the sign-in guide out for someone who is already signed in as the school', () => {
  render(<Harness initial={roster([admin])} showSignInGuide={false} />);
  expect(screen.queryByRole('complementary', { name: '校方人員怎麼登入' })).toBeNull();
});

it('goes through whichever door the hosting page provides', async () => {
  const transport: SchoolPeopleTransport = {
    bind: vi.fn().mockResolvedValue({ ok: true, status: 200, body: roster([admin, staff]) }),
    act: vi.fn().mockResolvedValue({ ok: true, status: 200, body: roster([admin]) }),
    signInHref: () => '/login?returnUrl=%2Fschool%2Fadmin',
  };
  render(<Harness initial={roster([admin])} transport={transport} />);
  fireEvent.change(screen.getByLabelText('對方的 Google 登入信箱'), {
    target: { value: 'staff-b@a.edu.tw' },
  });
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }));
  await screen.findByText('已將這個帳號加入第一大學的學校職員。');
  expect(transport.bind).toHaveBeenCalledWith({
    role: 'school_staff',
    email: 'staff-b@a.edu.tw',
    idempotencyKey: expect.any(String),
  });
  fireEvent.click(screen.getByRole('button', { name: '停用教務職員' }));
  fireEvent.click(screen.getByRole('button', { name: '確定停用' }));
  await waitFor(() =>
    expect(transport.act).toHaveBeenCalledWith('staff-b', 'suspend', {
      idempotencyKey: expect.any(String),
    }),
  );
  expect(fetcher).not.toHaveBeenCalled();
});
