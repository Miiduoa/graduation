'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { NuniError, nuniRecord, parseNuniPrincipal } from '@campus/shared/src/nuni';
import { SiteShell } from '@/components/SiteShell';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { useNuniSession } from '@/features/nuni/Session';
import { adminLoginReturnPath } from '@/app/auth/account/legacyLogin';
import { navigateAfterLogin } from '@/lib/navigation';
import { useAdminMutation } from './hooks';
import { adminError } from './api';
import common from '@/app/servicePages.module.css';
import { ACCOUNT_TERMS } from '@campus/shared/src/accountWork';
import styles from './Admin.module.css';
import { AdminHeader } from './AdminHeader';

export function AdminLogin() {
  const auth = useNuniSession();
  const router = useRouter();
  const params = useSearchParams();
  const destination = adminLoginReturnPath(params.get('returnUrl') ?? params.get('next'));
  const [completing, setCompleting] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function authenticated() {
    setCompleting(true);
    await auth.refresh();
    if (mounted.current) navigateAfterLogin((href) => router.replace(href), destination);
  }
  return (
    <SiteShell
      header={<AdminHeader />}
      title="管理員登入"
    >
      {completing || auth.loading ? (
        <p role="status" className={common.loading}>
          正在確認登入狀態…
        </p>
      ) : auth.session?.isPlatformOperator ? (
        <section className={`${common.stateCard} ${styles.gateCard}`}>
          <h2>管理員權限已確認</h2>
          <StatusRows rows={[['處理狀態', '管理員權限已確認']]} />
          <Link className={styles.link} href={destination}>
            進入管理台
          </Link>
        </section>
      ) : auth.session || auth.pendingLogout ? (
        <section className={`${common.stateCard} ${styles.gateCard}`}>
          <h2>{auth.pendingLogout ? '完成登出後再登入' : '目前帳號沒有管理權限'}</h2>
          <span id="admin-login-switch-hint" className={styles.srOnly}>
            請先登出目前帳號，再使用管理員帳號登入。學校管理員身分不能進入此管理台。
          </span>
          {auth.pendingLogout ? null : (
            <StatusRows rows={[['存取狀態', '已登入帳號未被授予平台管理能力。']]} />
          )}
          {auth.error && (
            <p role="alert" className={styles.error}>
              {auth.error}
            </p>
          )}
          <div className={common.actions}>
            <Button aria-describedby="admin-login-switch-hint" onClick={() => void auth.logout()}>
              {auth.pendingLogout ? '重試登出' : '登出目前帳號'}
            </Button>
            {auth.pendingLogout ? null : (
              <Button variant="ghost" onClick={() => void auth.refresh()}>
                重新確認權限
              </Button>
            )}
          </div>
        </section>
      ) : auth.error ? (
        <section className={`${common.stateCard} ${styles.gateCard}`}>
          <h2>重新確認管理能力</h2>
          <StatusRows rows={[['狀態', '無法讀取管理能力']]} />
          <p role="alert" className={styles.error}>
            {auth.error}
          </p>
          <div className={common.actions}>
            <Button onClick={() => void auth.refresh()}>重新確認</Button>
          </div>
        </section>
      ) : (
        <LoginForm onAuthenticated={authenticated} destination={destination} />
      )}
    </SiteShell>
  );
}

function LoginForm({
  onAuthenticated,
  destination,
}: {
  onAuthenticated: () => Promise<void>;
  destination: string;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [complete, setComplete] = useState(false);
  const [responseError, setResponseError] = useState('');
  const mutation = useAdminMutation(undefined, !complete);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!email.trim() || !password || complete) return;
    setResponseError('');
    const result = await mutation.run('login', { email: email.trim(), password }, false);
    if (result === undefined || !mounted.current) return;
    try {
      const principal = parseNuniPrincipal(result);
      const context = nuniRecord(result).context;
      if (
        !principal.isPlatformOperator ||
        typeof context !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(context)
      )
        throw new NuniError(502, 'INVALID_RESPONSE');
    } catch (failure) {
      setResponseError(adminError(failure));
      return;
    }
    setPassword('');
    setComplete(true);
    await onAuthenticated();
  }
  return (
    <div className={styles.loginLayout}>
      <form
        className={styles.loginForm}
        onSubmit={submit}
        aria-labelledby="admin-login-heading"
        aria-describedby="admin-login-scope-hint"
      >
        <h2 id="admin-login-heading" className={styles.loginHeading}>
          管理員帳號登入
        </h2>
        <span id="admin-login-scope-hint" className={styles.srOnly}>
          僅限平台營運帳號。一般登入或校方身分不會取得此權限。
        </span>
        <Input
          label="電子郵件"
          type="email"
          autoComplete="username"
          required
          maxLength={200}
          value={email}
          disabled={mutation.busy || complete}
          onChange={(event) => setEmail(event.target.value)}
        />
        <Input
          label="密碼"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          disabled={mutation.busy || complete}
          onChange={(event) => setPassword(event.target.value)}
        />
        {(mutation.error || responseError) && (
          <div role="alert" className={styles.loginFailure}>
            <strong>管理員登入未完成</strong>
            <p className={styles.error}>{mutation.error || responseError}</p>
          </div>
        )}
        <Button type="submit" variant="primary" loading={mutation.busy || complete}>
          登入並確認權限
        </Button>
      </form>
      <aside className={styles.loginHelp}>
        <h2>已有平台管理權限的 {ACCOUNT_TERMS.platformAccount}</h2>
        <span id="admin-login-google-hint" className={styles.srOnly}>
          用 Google 登入 {ACCOUNT_TERMS.platformAccount}，登入後會確認平台管理權限並返回管理台。一般帳號登入不會取得管理權限。
        </span>
        <Link
          className={styles.link}
          aria-describedby="admin-login-google-hint"
          href={
            destination.includes('#')
              ? `/classroom/login?returnUrl=${encodeURIComponent(destination)}#`
              : `/classroom/login?returnUrl=${encodeURIComponent(destination)}`
          }
        >
          使用 Google 登入
        </Link>
      </aside>
    </div>
  );
}

function StatusRows({ rows }: { rows: ReadonlyArray<readonly [string, string]> }) {
  return (
    <dl className={styles.statusRows}>
      {rows.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
