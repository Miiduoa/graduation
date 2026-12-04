import {
  createMaestroLoginAttempt,
  maestroLoginErrorMessage,
  type MaestroLoginResult,
} from '../../e2e/loginAttempt';

type Overrides = Partial<{
  authenticate: () => Promise<string>;
  refreshToken: (user: string) => Promise<unknown>;
  waitForSchoolSession: () => Promise<boolean>;
  isSchoolSessionReady: () => boolean;
}>;

function setup(overrides: Overrides = {}) {
  const calls: string[] = [];
  const results: MaestroLoginResult[] = [];
  return {
    calls,
    results,
    steps: {
      onStart: () => { calls.push('start'); },
      authenticate: async () => { calls.push('auth'); return 'user'; },
      refreshToken: async (user: string) => {
        expect(user).toBe('user');
        calls.push('token');
      },
      waitForSchoolSession: async () => { calls.push('session'); return true; },
      isSchoolSessionReady: () => { calls.push('recheck'); return false; },
      onResult: (result: MaestroLoginResult) => {
        calls.push('result');
        results.push(result);
      },
      onFinish: () => { calls.push('finish'); },
      ...overrides,
    },
  };
}

test('opens the test overlay only after verified authentication, token and school session', async () => {
  const s = setup();
  expect(await createMaestroLoginAttempt()(s.steps)).toBe(true);
  expect(s.calls).toEqual(['start', 'auth', 'token', 'session', 'result', 'finish']);
  expect(s.results).toEqual([{ status: 'ready' }]);
});

test('rejects incorrect credentials and allows retry on the same attempt gate', async () => {
  const run = createMaestroLoginAttempt();
  const a = setup({ authenticate: async () => { throw new Error('private'); } });
  await run(a.steps);
  expect(a.results).toEqual([{ status: 'failed', stage: 'authentication' }]);
  expect(a.calls).toEqual(['start', 'result', 'finish']);
  const b = setup();
  await run(b.steps);
  expect(b.results).toEqual([{ status: 'ready' }]);
});

test('ignores a duplicate keyboard or button submission while authentication is pending', async () => {
  let resolve!: (user: string) => void;
  const a = setup({ authenticate: () => new Promise<string>(r => { resolve = r; }) });
  const run = createMaestroLoginAttempt();
  const first = run(a.steps);
  const b = setup();
  expect(await run(b.steps)).toBe(false);
  expect(b.calls).toEqual([]);
  resolve('user');
  await first;
  expect(a.results).toEqual([{ status: 'ready' }]);
});

test('distinguishes token refresh failure and never waits for the school session', async () => {
  const a = setup({ refreshToken: async () => { throw new Error('private'); } });
  await createMaestroLoginAttempt()(a.steps);
  expect(a.results).toEqual([{ status: 'failed', stage: 'token' }]);
  expect(a.calls).not.toContain('session');
});

test('fails closed when the school session never becomes ready', async () => {
  const a = setup({ waitForSchoolSession: async () => false });
  await createMaestroLoginAttempt()(a.steps);
  expect(a.results).toEqual([{ status: 'failed', stage: 'school-session' }]);
});

test('distinguishes a rejected school-session wait', async () => {
  const a = setup({ waitForSchoolSession: async () => { throw new Error('private'); } });
  await createMaestroLoginAttempt()(a.steps);
  expect(a.results).toEqual([{ status: 'failed', stage: 'school-session' }]);
});

test('failure labels are fixed, distinct and never include backend error text', () => {
  const messages = [
    maestroLoginErrorMessage('authentication'),
    maestroLoginErrorMessage('token'),
    maestroLoginErrorMessage('school-session'),
  ];
  expect(new Set(messages).size).toBe(3);
  expect(messages.every(message => message.startsWith('模擬器登入失敗'))).toBe(true);
});

test('rechecks readiness when timeout races with school-session publication', async () => {
  const a = setup({ waitForSchoolSession: async () => false, isSchoolSessionReady: () => true });
  await createMaestroLoginAttempt()(a.steps);
  expect(a.results).toEqual([{ status: 'ready' }]);
});

test('does not recheck when the waiter succeeds or rejects', async () => {
  const ready = setup();
  await createMaestroLoginAttempt()(ready.steps);
  expect(ready.calls).not.toContain('recheck');
  const rejected = setup({ waitForSchoolSession: async () => { throw new Error('private'); } });
  await createMaestroLoginAttempt()(rejected.steps);
  expect(rejected.calls).not.toContain('recheck');
  expect(rejected.results).toEqual([{ status: 'failed', stage: 'school-session' }]);
});
