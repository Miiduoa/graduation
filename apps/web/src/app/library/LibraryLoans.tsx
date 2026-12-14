'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { collection, getDocsFromServer, query, where } from 'firebase/firestore';
import { formatTaipeiDateTime } from '@campus/shared/src/taipeiTime';
import { useAuth } from '@/components/AuthGuard';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { useOptionalAssistantWorkspace } from '@/components/AssistantWorkspaceContext';
import { Button } from '@/components/ui/Button';
import { getCurrentUser, getDb, isFirebaseConfigured, renewLibraryLoan } from '@/lib/firebase';
import { areFunctionsConfigured } from '@/lib/functionsUrl';
import { campusServiceHref } from '@/lib/campusNavigationLinks';
import { schoolLoginHref } from '@/lib/navigation';
import { readLoan, renewalError, renewalResult, type Loan, type Renewal } from './libraryModel';
import styles from './library.module.css';

type Scope = {
  schoolId: string;
  schoolName: string;
  schoolSearch: string;
  onBusy: (busy: boolean) => void;
};

export function LibraryLoans(props: Scope) {
  const { user, loading } = useAuth();
  if (loading) return <p role="status">正在確認 TronClass 帳號…</p>;
  if (!isFirebaseConfigured()) return <p role="status">站內借閱尚未開通</p>;
  if (!user) {
    const returnUrl = campusServiceHref('/library?view=loans', props.schoolSearch);
    return (
      <SignInPrompt compact>
        <Link className="btn" href={schoolLoginHref(returnUrl)}>
          登入 TronClass 查看站內借閱
        </Link>
      </SignInPrompt>
    );
  }
  return (
    <BorrowerLoans
      key={JSON.stringify([props.schoolId, user.uid])}
      {...props}
      uid={user.uid}
      account={user.displayName || user.email || '目前的 TronClass 帳號'}
    />
  );
}

async function loadLoans(schoolId: string, uid: string) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(schoolId) || getCurrentUser()?.uid !== uid) throw new Error();
  const ref = collection(getDb(), 'schools', schoolId, 'libraryLoans');
  const snapshot = await getDocsFromServer(query(ref, where('userId', '==', uid)));
  if (
    snapshot.metadata.fromCache ||
    snapshot.metadata.hasPendingWrites ||
    getCurrentUser()?.uid !== uid
  )
    throw new Error();
  return snapshot.docs
    .map((doc) => readLoan(doc.id, doc.data(), uid, schoolId))
    .filter((loan): loan is Loan => loan !== null)
    .sort((a, b) => (a.dueAt ?? '~').localeCompare(b.dueAt ?? '~'));
}

type Stage = 'list' | 'review' | 'sending' | 'result';

function BorrowerLoans({
  schoolId,
  schoolName,
  schoolSearch,
  uid,
  account,
  onBusy,
}: Scope & {
  uid: string;
  account: string;
}) {
  const [loans, setLoans] = useState<Loan[] | 'error' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [stage, setStage] = useState<Stage>('list');
  const [results, setResults] = useState<Renewal[]>([]);
  const workspace = useOptionalAssistantWorkspace();
  const active = useRef(false);
  const locked = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const ready = areFunctionsConfigured();

  useEffect(() => {
    let current = true;
    active.current = true;
    void loadLoans(schoolId, uid).then(
      (rows) => {
        if (current) setLoans(rows);
      },
      () => {
        if (current) setLoans('error');
      },
    );
    return () => {
      current = false;
      active.current = false;
      if (locked.current) onBusy(false);
    };
  }, [schoolId, uid, attempt, onBusy]);

  useEffect(() => {
    if (stage === 'review' || stage === 'result') heading.current?.focus();
  }, [stage]);

  function reload() {
    setLoans(null);
    setSelected([]);
    setResults([]);
    setStage('list');
    setAttempt((count) => count + 1);
  }

  if (!loans) return <p role="status">正在核對站內借閱…</p>;
  const refresh = <Button onClick={reload}>重新核對借閱</Button>;
  if (loans === 'error')
    return (
      <div className={styles.entry}>
        <p role="alert">暫時無法取得站內借閱紀錄</p>
        {refresh}
      </div>
    );
  const chosen = loans.filter((loan) => !loan.blocked && selected.includes(loan.id));
  const sending = stage === 'sending';

  async function submit() {
    if (locked.current || stage !== 'review' || !chosen.length || !ready) return;
    locked.current = true;
    onBusy(true);
    setStage('sending');
    const outcomes: Renewal[] = [];
    try {
      for (const loan of chosen) {
        if (!active.current) return;
        if (getCurrentUser()?.uid !== uid || !areFunctionsConfigured()) {
          setLoans('error');
          return;
        }
        const request = { schoolId, loanId: loan.id, expectedLoanVersion: loan.version };
        try {
          const receipt = await renewLibraryLoan(request);
          outcomes.push(renewalResult(loan, receipt));
        } catch (error) {
          outcomes.push(renewalError(loan, error));
        }
      }
      if (!active.current) return;
      if (getCurrentUser()?.uid !== uid) {
        setLoans('error');
        return;
      }
      setResults(outcomes);
      setStage('result');
    } finally {
      locked.current = false;
      if (active.current) onBusy(false);
    }
  }

  return (
    <section className={styles.borrower} aria-labelledby="loan-stage-title">
      <header className={styles.catalogHeader}>
        <h2 id="loan-stage-title" tabIndex={-1} ref={heading}>
          {stage === 'list' ? '站內借閱' : stage === 'result' ? '續借結果' : '確認續借'}
        </h2>
        {workspace && (
          <Button
            variant="ghost"
            disabled={workspace.paused || sending}
            onClick={() => workspace.openWorkspace({ toType: true })}
          >
            問 nuni
          </Button>
        )}
      </header>
      {stage === 'result' ? (
        <>
          <Results results={results} />
          {refresh}
          <Link className="btn primary" href={campusServiceHref('/explore', schoolSearch)}>
            返回校園
          </Link>
        </>
      ) : stage === 'list' ? (
        <>
          {loans.length === 0 ? (
            <p role="status">目前沒有待歸還的站內借閱</p>
          ) : (
            <ul className={styles.bookList}>
              {loans.map((loan) => (
                <li key={loan.id}>
                  <label className={styles.bookRow}>
                    <Book loan={loan} />
                    {loan.blocked || !ready ? (
                      <span>{loan.blocked ?? '借閱中'}</span>
                    ) : (
                      <input
                        type="checkbox"
                        aria-label={`選取《${loan.title}》`}
                        checked={selected.includes(loan.id)}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setSelected((ids) =>
                            checked ? [...ids, loan.id] : ids.filter((id) => id !== loan.id),
                          );
                        }}
                      />
                    )}
                  </label>
                </li>
              ))}
            </ul>
          )}
          {!ready ? (
            <p role="status">站內續借尚未開通</p>
          ) : (
            loans.some((loan) => !loan.blocked) && (
              <Button
                variant="primary"
                disabled={!chosen.length}
                onClick={() => setStage('review')}
              >
                申請續借
              </Button>
            )
          )}
          {refresh}
        </>
      ) : (
        <>
          <ul className={styles.bookList}>
            {chosen.map((loan) => (
              <li key={loan.id} className={styles.bookRow}>
                <Book loan={loan} prefix="原到期日" />
                <span>已選取</span>
              </li>
            ))}
          </ul>
          <dl className={styles.details}>
            <dt>借閱帳號</dt>
            <dd>{account}</dd>
            <dt>學校</dt>
            <dd>{schoolName}</dd>
          </dl>
          <p>這次只續借 nuni 站內的書。校方館藏請到官方讀者帳戶辦理。</p>
          <Button variant="primary" loading={sending} disabled={!ready} onClick={submit}>
            {sending ? '正在逐本核對…' : '送出續借申請'}
          </Button>
          <Button disabled={sending} onClick={() => setStage('list')}>
            返回我的借閱
          </Button>
        </>
      )}
    </section>
  );
}

function Book({
  loan,
  prefix = '到期日',
  dueAt = loan.dueAt,
}: {
  loan: Loan;
  prefix?: string;
  dueAt?: string;
}) {
  return (
    <>
      <span className={styles.bookIcon} aria-hidden="true" />
      <span className={styles.bookText}>
        <strong>{loan.title}</strong>
        {dueAt ? (
          <time dateTime={dueAt}>
            {prefix} {formatTaipeiDateTime(dueAt, { seconds: false })}
          </time>
        ) : (
          '到期日待核對'
        )}
      </span>
    </>
  );
}

const groups = { confirmed: '已續借', rejected: '未能續借', unknown: '結果待核對' } as const;

function Results({ results }: { results: Renewal[] }) {
  const confirmed = results.filter((item) => item.status === 'confirmed').length;
  return (
    <>
      <p role="status" className={styles.summary}>
        {confirmed === results.length
          ? '續借完成'
          : confirmed
            ? '部分續借完成'
            : results.some((item) => item.status === 'unknown')
              ? '請核對續借結果'
              : '本次未能續借'}
      </p>
      {Object.entries(groups).map(([status, label]) => {
        const rows = results.filter((item) => item.status === status);
        if (!rows.length) return null;
        return (
          <section key={status} className={styles.resultGroup}>
            <h3>{label}</h3>
            <ul className={styles.bookList}>
              {rows.map((item) => (
                <li key={item.loan.id} className={styles.bookRow}>
                  {item.status === 'confirmed' ? (
                    <>
                      <Book loan={item.loan} prefix="新到期日" dueAt={item.newDueAt} />
                      <span>已完成</span>
                    </>
                  ) : (
                    <>
                      <Book loan={item.loan} prefix="原到期日" />
                      <span>{item.reason}</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
