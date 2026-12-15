'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { schoolLoginHref } from '@/lib/navigation';
import { doc, getDocFromServer } from 'firebase/firestore';
import {
  libraryLoanNoticeUnavailable,
  libraryLoanStatusMessage,
  libraryLoanStatusRows,
  libraryLoanStatusTitle,
  readLibraryLoanStatus,
  type LibraryLoanStatus,
} from '@campus/shared/src/libraryLoanNotice';
import { Button } from '@/components/ui/Button';
import kit from '@/components/ui/Kit.module.css';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusView } from '@/components/ui/StatusView';
import { SummaryCard } from '@/components/ui/Summary';
import { useAuth } from '@/components/AuthGuard';
import { SignInPrompt } from '@/components/TronClassSignedIn';
import { getDb } from '@/lib/firebase';

export function LibraryLoanNotice(props: {
  schoolId: string | null;
  sourceSchoolId?: string;
  loanId: string;
}) {
  const { user, loading } = useAuth();
  if (loading) return <StatusView kind="loading" title="正在確認 TronClass 帳號…" />;
  if (!user) {
    const { schoolId, sourceSchoolId, loanId } = props;
    if (
      !schoolId ||
      !sourceSchoolId ||
      toPublicSchoolId(schoolId) !== toPublicSchoolId(sourceSchoolId) ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(sourceSchoolId) ||
      !loanId ||
      loanId.length > 128 ||
      loanId.includes('/') ||
      loanId === '.' ||
      loanId === '..'
    ) {
      return <p role="status">{libraryLoanNoticeUnavailable}</p>;
    }
    const query = new URLSearchParams({ schoolId: sourceSchoolId, campus: schoolId, loanId });
    return (
      <SignInPrompt compact>
        <section aria-describedby="library-loan-login-hint" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link className="btn primary" href={schoolLoginHref('/library?' + query.toString())}>
            登入原帳號查看借閱
          </Link>
          <Link className="btn" href="/profile">
            返回我的
          </Link>
          <span id="library-loan-login-hint" className={kit.srOnly}>
            請登入原 TronClass 帳號查看這筆站內借閱。
          </span>
        </section>
      </SignInPrompt>
    );
  }
  return (
    <LoanDetails
      key={JSON.stringify([user.uid, props.schoolId, props.sourceSchoolId, props.loanId])}
      uid={user.uid}
      {...props}
    />
  );
}

function LoanDetails({
  uid,
  schoolId,
  sourceSchoolId,
  loanId,
}: {
  uid: string;
  schoolId: string | null;
  sourceSchoolId?: string;
  loanId: string;
}) {
  const [status, setStatus] = useState<LibraryLoanStatus | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void readLibraryLoanStatus(uid, schoolId, sourceSchoolId, loanId, async (school, id) => {
      const snap = await getDocFromServer(doc(getDb(), 'schools', school, 'libraryLoans', id));
      return snap.data();
    })
      .catch((): LibraryLoanStatus => ({ kind: 'unavailable' }))
      .then((value) => {
        if (active) setStatus(value);
      });
    return () => {
      active = false;
    };
  }, [uid, schoolId, sourceSchoolId, loanId, attempt]);
  const recheck = () => {
    setStatus(null);
    setAttempt((value) => value + 1);
  };
  if (!status) return <StatusView kind="loading" title="正在核對借閱紀錄…" />;
  if (status.kind === 'unavailable')
    return (
      <StatusView
        kind="error"
        title={libraryLoanStatusTitle(status)}
        description={libraryLoanNoticeUnavailable}
        retryLabel="重新核對借閱"
        onRetry={recheck}
      />
    );
  return (
    <SummaryCard
      title={libraryLoanStatusTitle(status)}
      titleAccessory={
        status.kind === 'returned' ? (
          <StatusPill status="done" label="已歸還" />
        ) : status.kind === 'due' ? null : (
          <StatusPill status="unknown" />
        )
      }
      items={libraryLoanStatusRows(status)}
    >
      <p className={kit.srOnly} role="status">
        {libraryLoanStatusMessage(status)}
      </p>
      <div>
        <Button type="button" size="action" onClick={recheck}>
          重新核對借閱
        </Button>
      </div>
    </SummaryCard>
  );
}
