'use client';

import { useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { browserRequest } from '@/features/nuni/Session';
import { NuniError, nuniErrorMessage } from '@campus/shared/src/nuni';
import {
  membershipStateLabel,
  existingSchoolAccountRequestMessage,
  membershipReceiptMessage,
  parseMembershipRequestReceipt,
  parseNuniMemberships,
  validateMembershipRequestInput,
  type NuniMembership,
} from '@campus/shared/src/nuniAccount';
import styles from './NuniAccountPanel.module.css';
import { hasAdmittedTronClassSchoolSession, readVerifiedTronClassSchoolAccount, readServerVerifiedTronClassSchoolAccount, subscribeVerifiedTronClassSchoolAccount } from '@campus/shared/src/tronClassSchoolSession';
import { useAuth } from './AuthGuard';
import { SchoolSessionOwnerContext } from './SchoolSessionOwnerContext';

type Result =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'expired' }
  | { status: 'ready'; memberships: NuniMembership[] };

/** The parent remounts this reader whenever the account or session context changes. */
export function AccountMemberships({
  context,
  paused = false,
  refreshAccount,
}: {
  context: string;
  paused?: boolean;
  refreshAccount: () => Promise<void>;
}) {
  return (
    <MembershipScope key={context} context={context} paused={paused} refreshAccount={refreshAccount} />
  );
}

function MembershipScope({
  context,
  paused,
  refreshAccount,
}: {
  context: string;
  paused: boolean;
  refreshAccount: () => Promise<void>;
}) {
  const school = useAuth();
  const schoolScope = useContext(SchoolSessionOwnerContext);
  const verifiedAccount = useSyncExternalStore(subscribeVerifiedTronClassSchoolAccount,
    readVerifiedTronClassSchoolAccount, readServerVerifiedTronClassSchoolAccount);
  const [result, setResult] = useState<Result>({ status: 'loading' });
  const hasVerifiedSchool = result.status !== 'expired' && !paused && !school.loading &&
    hasAdmittedTronClassSchoolSession(school.user, schoolScope);
  const hasUnconfirmedSchool = result.status !== 'expired' && !paused && !school.loading &&
    !!schoolScope && verifiedAccount?.scopeKey === schoolScope;
  const hasLinkedSchool = hasVerifiedSchool || hasUnconfirmedSchool;
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState('');
  const [submissionPending, setSubmissionPending] = useState(false);
  const [accountCheck, setAccountCheck] = useState<'idle' | 'pending' | 'error'>('idle');
  const submissionLocked = useRef(false);
  const accountCheckLocked = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (paused || result.status !== 'loading') return;
    let active = true;
    void browserRequest('memberships', context)
      .then((value) => {
        const memberships = parseNuniMemberships(value);
        if (active) setResult({ status: 'ready', memberships });
      })
      .catch((error) => {
        if (active)
          setResult({
            status:
              error instanceof NuniError &&
              (error.status === 401 || error.code === 'SESSION_CHANGED')
                ? 'expired'
                : 'error',
          });
      });
    return () => {
      active = false;
    };
  }, [context, attempt, paused, result.status]);
  function markSubmissionPending(pending: boolean) {
    submissionLocked.current = pending;
    setSubmissionPending(pending);
  }
  function requestReload() {
    setResult({ status: 'loading' });
    setAttempt((value) => value + 1);
  }
  function reload() {
    if (paused || submissionLocked.current) return;
    requestReload();
  }
  async function confirmAccount() {
    if (paused || accountCheckLocked.current || !active.current) return;
    accountCheckLocked.current = true;
    setAccountCheck('pending');
    let failed = false;
    try {
      await refreshAccount();
      if (active.current) requestReload();
    } catch {
      failed = true;
    } finally {
      accountCheckLocked.current = false;
      if (active.current) setAccountCheck(failed ? 'error' : 'idle');
    }
  }
  return (
    <section className={styles.memberships} aria-labelledby="account-schools-title">
      <div className={styles.membershipHeading}>
        <h3 id="account-schools-title">學校資格</h3>
        {result.status === 'ready' && (
          <button className="btn" onClick={reload} disabled={paused || submissionPending}>
            更新學校資格
          </button>
        )}
      </div>
      {hasLinkedSchool && (
        <ul className={styles.membershipList} aria-label="已驗證的 TronClass 帳號">
          <li>
            <strong>靜宜大學</strong>
            <span>{hasVerifiedSchool ? 'TronClass 帳號已登入・已驗證' : 'TronClass 帳號已驗證'}</span>
            {!hasVerifiedSchool && <span>學生／教師資格待確認</span>}
          </li>
        </ul>
      )}
      {notice ? <p role="status">{notice}</p> : null}
      {result.status === 'loading' ? (
        <p role="status">正在確認學校資格…</p>
      ) : result.status === 'expired' ? (
        <div role="alert">
          <p>登入已失效或帳號已變更，學校資格已隱藏。</p>
          {accountCheck === 'error' && <p>目前無法重新確認帳號，請稍後再試。</p>}
          <button
            className="btn"
            onClick={() => void confirmAccount()}
            disabled={paused || accountCheck === 'pending'}
          >
            {accountCheck === 'pending' ? '正在確認帳號…' : '重新確認帳號'}
          </button>
        </div>
      ) : result.status === 'error' ? (
        <div role="alert">
          <p>{hasLinkedSchool ? '目前無法讀取其他學校資格，請稍後再試。' : '目前無法讀取學校資格，請稍後再試。'}</p>
          <button className="btn" onClick={reload} disabled={paused}>
            重新讀取學校資格
          </button>
        </div>
      ) : result.memberships.length === 0 ? (
        hasLinkedSchool ? null : <p>這個帳號目前沒有學校資格紀錄。</p>
      ) : (
        <ul className={styles.membershipList}>
          {result.memberships.map((membership) => (
            <li key={membership.membershipId}>
              <strong>{membership.campusName}</strong>
              <span>{membershipStateLabel(membership.state)}</span>
            </li>
          ))}
        </ul>
      )}
      {result.status === 'ready' ? (
        <MembershipRequestForm
          key={context}
          context={context}
          paused={paused}
          otherSchool={hasLinkedSchool}
          onStarted={() => {
            markSubmissionPending(true);
            setNotice('');
          }}
          onRejected={() => markSubmissionPending(false)}
          onExpired={() => {
            markSubmissionPending(false);
            setNotice('');
            setResult({ status: 'expired' });
          }}
          onSubmitted={(message) => {
            markSubmissionPending(false);
            setNotice(message);
            requestReload();
          }}
        />
      ) : null}
    </section>
  );
}

function MembershipRequestForm({
  context,
  paused,
  otherSchool,
  onStarted,
  onRejected,
  onSubmitted,
  onExpired,
}: {
  context: string;
  paused: boolean;
  otherSchool: boolean;
  onStarted(): void;
  onRejected(): void;
  onSubmitted(message: string): void;
  onExpired(): void;
}) {
  const inputId = useId();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const active = useRef(true);
  const locked = useRef(false);
  const pending = useRef<{ claimedEmail: string } | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (paused || locked.current || !active.current) return;
    try {
      if (!uncertain || !pending.current) {
        const input = validateMembershipRequestInput({ claimedEmail: email });
        const existing = existingSchoolAccountRequestMessage(input, otherSchool);
        if (existing) {
          setError(existing);
          return;
        }
        pending.current = input;
      }
    } catch {
      setError('請填寫學校配發的完整電子郵件地址。');
      return;
    }
    locked.current = true;
    onStarted();
    setBusy(true);
    setError('');
    try {
      const receipt = parseMembershipRequestReceipt(
        await browserRequest('memberships', context, pending.current),
      );
      if (active.current) onSubmitted(membershipReceiptMessage(receipt));
    } catch (failure) {
      if (!active.current) return;
      if (
        failure instanceof NuniError &&
        (failure.status === 401 || failure.code === 'SESSION_CHANGED')
      ) {
        onExpired();
        return;
      }
      const unknown =
        !(failure instanceof NuniError) || failure.status === 0 || failure.status >= 500;
      setUncertain(unknown);
      if (!unknown) onRejected();
      if (unknown) {
        setError('尚未確認申請結果。信箱已保留，請重試確認同一筆申請。');
      } else if (failure instanceof NuniError && failure.code === 'MEMBERSHIP_CLAIM_INVALID') {
        setError(
          '這個信箱無法對應目前開放資格申請的合作學校。請確認學校配發的信箱，或聯絡該校管理者。',
        );
      } else {
        setError(nuniErrorMessage(failure));
      }
    } finally {
      locked.current = false;
      if (active.current) setBusy(false);
    }
  }
  return (
    <form
      className={styles.membershipForm}
      onSubmit={(event) => void submit(event)}
      aria-label={otherSchool ? '申請其他學校資格' : '申請學校資格'}
      noValidate
    >
      <h4>{otherSchool ? '申請其他學校資格' : '申請學校資格'}</h4>
      <label htmlFor={inputId}>學校配發的電子郵件</label>
      <input
        id={inputId}
        type="email"
        autoComplete="email"
        inputMode="email"
        value={email}
        maxLength={254}
        disabled={paused || busy || uncertain}
        onChange={(event) => {
          if (!paused && !busy && !uncertain) setEmail(event.target.value);
        }}
      />
      {error ? <p role="alert">{error}</p> : null}
      <button type="submit" className="btn" disabled={paused || busy}>
        {busy ? '正在確認申請…' : uncertain ? '重試確認申請' : '送出資格申請'}
      </button>
    </form>
  );
}
