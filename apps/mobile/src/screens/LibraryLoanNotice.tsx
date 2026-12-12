import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import {
  libraryLoanNoticeUnavailable,
  libraryLoanStatusMessage,
  libraryLoanStatusRows,
  libraryLoanStatusTitle,
  type LibraryLoanStatus,
} from '@campus/shared/src/libraryLoanNotice';
import { loadLibraryLoanStatus } from '../features/libraryLoanNotice';
import { ActionButton, StatePanel, StatusPill, SummaryCard } from '../ui/kit';

/**
 * 站內借閱紀錄 (SV971–SV975): loading, confirmed deadline, returned, deadline pending,
 * read failed and signed-out are separate states. Never shows another account's loan.
 */
export function LibraryLoanNotice({
  uid,
  schoolId,
  sourceSchoolId,
  loanId,
  onBack,
}: {
  uid?: string;
  schoolId: string;
  sourceSchoolId?: string;
  loanId: string;
  onBack?: () => void;
}) {
  const [status, setStatus] = useState<LibraryLoanStatus | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setStatus(null);
    if (!uid) return;
    let active = true;
    void loadLibraryLoanStatus(uid, schoolId, sourceSchoolId, loanId)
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

  if (!uid)
    return (
      <StatePanel
        kind="unavailable"
        title="登入原帳號查看借閱"
        primaryAction={
          onBack
            ? {
                label: '返回我的',
                onPress: onBack,
                accessibilityHint: '請登入原學校帳號查看這筆站內借閱',
              }
            : undefined
        }
        testID="library-loan-login-required"
      />
    );
  if (!status) return <StatePanel kind="loading" title="正在核對借閱紀錄…" />;
  if (status.kind === 'unavailable')
    return (
      <StatePanel
        kind="error"
        title={libraryLoanStatusTitle(status)}
        message={libraryLoanNoticeUnavailable}
        primaryAction={{ label: '重新核對', onPress: recheck }}
        testID="library-loan-error"
      />
    );
  return (
    <View
      style={{ gap: 16 }}
      accessible={false}
      accessibilityLabel={libraryLoanStatusMessage(status)}
      testID={`library-loan-${status.kind}`}
    >
      <SummaryCard
        title={libraryLoanStatusTitle(status)}
        titleAccessory={
          status.kind === 'returned' ? (
            <StatusPill status="done" label="已歸還" />
          ) : status.kind === 'due' ? undefined : (
            <StatusPill status="unknown" />
          )
        }
        rows={libraryLoanStatusRows(status)}
      />
      <ActionButton label="重新核對借閱" variant="secondary" onPress={recheck} />
    </View>
  );
}
