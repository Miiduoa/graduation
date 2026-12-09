import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import {
  libraryLoanNoticeTitle,
  libraryLoanNoticeUnavailable,
} from '@campus/shared/src/libraryLoanNotice';
import { loadLibraryLoanNotice } from '../features/libraryLoanNotice';
import { AIButton, AICard, aiTokens } from '../ui/aiFirst';

export function LibraryLoanNotice({
  uid,
  schoolId,
  sourceSchoolId,
  loanId,
}: {
  uid?: string;
  schoolId: string;
  sourceSchoolId?: string;
  loanId: string;
}) {
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!uid) return;
    let active = true;
    void loadLibraryLoanNotice(uid, schoolId, sourceSchoolId, loanId)
      .catch(() => libraryLoanNoticeUnavailable)
      .then((value) => {
        if (active) setMessage(value);
      });
    return () => {
      active = false;
    };
  }, [uid, schoolId, sourceSchoolId, loanId, attempt]);
  return (
    <AICard title={libraryLoanNoticeTitle}>
      <Text accessibilityLiveRegion="polite" style={{ color: aiTokens.text }}>
        {uid ? message || '正在核對借閱紀錄…' : '請登入原學校帳號查看這筆借閱。'}
      </Text>
      {uid && message ? (
        <AIButton
          label="重新核對借閱"
          onPress={() => {
            setMessage('');
            setAttempt((value) => value + 1);
          }}
        />
      ) : null}
    </AICard>
  );
}
