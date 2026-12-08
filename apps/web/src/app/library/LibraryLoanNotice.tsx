'use client';

import { useEffect, useState } from 'react';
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
  if (loading) return <p role="status">正在確認學校帳號…</p>;
  if (!user) return <p role="status">請登入原學校帳號查看這筆借閱。</p>;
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
