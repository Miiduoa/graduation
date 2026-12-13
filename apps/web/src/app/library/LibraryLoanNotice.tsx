'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { schoolLoginHref } from '@/lib/navigation';
import { doc, getDocFromServer } from 'firebase/firestore';
import {
  libraryLoanNoticeTitle,
  libraryLoanNoticeUnavailable,
  readLibraryLoanNotice,
} from '@campus/shared/src/libraryLoanNotice';
import { useAuth } from '@/components/AuthGuard';
import { getDb } from '@/lib/firebase';

export function LibraryLoanNotice(props: {
  schoolId: string | null;
  sourceSchoolId?: string;
  loanId: string;
}) {
  const { user, loading } = useAuth();
  if (loading) return <p role="status">正在確認 TronClass 帳號…</p>;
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
      <Link className="btn" href={schoolLoginHref('/library?' + query.toString())}>
        登入原帳號查看借閱
      </Link>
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
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void readLibraryLoanNotice(uid, schoolId, sourceSchoolId, loanId, async (school, id) => {
      const snap = await getDocFromServer(doc(getDb(), 'schools', school, 'libraryLoans', id));
      return snap.data();
    })
      .catch(() => libraryLoanNoticeUnavailable)
      .then((value) => {
        if (active) setMessage(value);
      });
    return () => {
      active = false;
    };
  }, [uid, schoolId, sourceSchoolId, loanId, attempt]);
  return (
    <section className="card">
      <h2>{libraryLoanNoticeTitle}</h2>
      <p role="status">{message || '正在核對借閱紀錄…'}</p>
      {message && (
        <button
          className="btn"
          type="button"
          onClick={() => {
            setMessage('');
            setAttempt((value) => value + 1);
          }}
        >
          重新核對借閱
        </button>
      )}
    </section>
  );
}
