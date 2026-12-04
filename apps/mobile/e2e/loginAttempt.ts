export type MaestroLoginFailureStage = 'authentication' | 'token' | 'school-session';

export type MaestroLoginResult =
  | { status: 'ready' }
  | { status: 'failed'; stage: MaestroLoginFailureStage };

export function maestroLoginErrorMessage(stage: MaestroLoginFailureStage): string {
  switch (stage) {
    case 'authentication':
      return '模擬器登入失敗，請確認測試帳號與密碼';
    case 'token':
      return '模擬器登入失敗，權杖更新未完成';
    case 'school-session':
      return '模擬器登入失敗，校務工作階段尚未就緒';
  }
}

// Test-only: do not expose credentials, tokens or backend error messages.
export function createMaestroLoginAttempt() {
  let pending = false;
  return async function run<T>(steps: {
    onStart: () => void;
    authenticate: () => Promise<T>;
    refreshToken: (user: T) => Promise<unknown>;
    waitForSchoolSession: () => Promise<boolean>;
    isSchoolSessionReady: () => boolean;
    onResult: (result: MaestroLoginResult) => void;
    onFinish: () => void;
  }): Promise<boolean> {
    // A React state update is not a synchronous lock. Ignore a second tap
    // or keyboard submission until the first attempt has settled.
    if (pending) return false;
    pending = true;
    try {
      steps.onStart();
      let stage: MaestroLoginFailureStage = 'authentication';
      let result: MaestroLoginResult;
      try {
        const user = await steps.authenticate();
        stage = 'token';
        await steps.refreshToken(user);
        stage = 'school-session';
        // The waiter may time out in the same tick that readiness is published.
        // Preserve the existing shell-readiness recheck before failing closed.
        const sessionReady = await steps.waitForSchoolSession();
        result = (sessionReady || steps.isSchoolSessionReady())
          ? { status: 'ready' }
          : { status: 'failed', stage };
      } catch {
        result = { status: 'failed', stage };
      }
      steps.onResult(result);
      return true;
    } finally {
      pending = false;
      steps.onFinish();
    }
  };
}
