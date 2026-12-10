'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  assistantWorkContextOptions,
  loadAccountWorkEvidence,
  resolveAccountWork,
  type AccountWorkEvidence,
  type AssistantWorkContextOptions,
} from '@campus/shared/src/accountWork';
import type { AssistantWorkContext } from '@campus/shared/src/assistantRoleWorkflows';
import { browserRequest } from '@/features/nuni/Session';
import { useAppealReviewAssignmentState, useSchoolRoleState } from './useSchoolRole';

const FAILED: AccountWorkEvidence = {
  teaching: { status: 'error' },
  stores: { status: 'error' },
  applications: { status: 'error' },
};

/**
 * 助理的工作情境選單：依目前 nuni 帳號的「我的工作」證據提供選項，與首頁同一套規則。
 * - 授課、店家：平台 API（授課課程、已授權門市與進駐申請）。
 * - 校方工作：這間學校已確認的本校成員角色與授課指派（只有學校連線時才有）。
 *   `schoolUid` 是學校連線的帳號：null 表示沒有學校連線；undefined 表示還不知道，
 *   這時不提供校方工作，也不把已選的情境退回預設。
 * - 平台管理：目前平台 session 的 isPlatformOperator（`platformOperator`；undefined 表示還不知道）。
 * 查詢中或失敗時只提供學生與個人，以及已確認的情境；換帳號時不沿用上一個帳號的結果。
 * 這只篩選選單，不授予任何權限；每個讀取與服務入口仍各自核對。
 */
export function useAssistantWorkContexts({
  context,
  accountId,
  schoolId,
  schoolUid,
  platformOperator,
}: {
  context: string;
  accountId: string;
  schoolId: string | null | undefined;
  schoolUid: string | null | undefined;
  platformOperator: boolean | undefined;
}): AssistantWorkContextOptions {
  const uid = schoolUid ?? null;
  const schoolRole = useSchoolRoleState(uid, schoolId);
  const appeals = useAppealReviewAssignmentState(uid, schoolId, schoolRole.role);
  const scope = context && accountId ? JSON.stringify([context, accountId]) : null;
  const [result, setResult] = useState<{ scope: string; evidence: AccountWorkEvidence } | null>(
    null,
  );

  useEffect(() => {
    if (!scope) return;
    let alive = true;
    void loadAccountWorkEvidence((path, input) => browserRequest(path, context, input), accountId)
      .catch(() => FAILED)
      .then((evidence) => {
        if (alive) setResult({ scope, evidence });
      });
    return () => {
      alive = false;
    };
  }, [scope, context, accountId]);

  const evidence = result && result.scope === scope ? result.evidence : null;
  const schoolPending =
    schoolUid === undefined || schoolRole.status === 'loading' || appeals.pending;
  const schoolFailed = schoolRole.status === 'error';
  const options = assistantWorkContextOptions(
    resolveAccountWork({
      evidence,
      isPlatformOperator: platformOperator === true,
      schoolRole: schoolRole.role,
      appealsAssigned: appeals.assigned,
    }),
  );
  const settled =
    options.settled && platformOperator !== undefined && !schoolPending && !schoolFailed;
  // 每次重算都是新陣列；只在情境清單或確認狀態改變時給新物件，避免下游重複套用。
  const contextsKey = options.contexts.join('|');
  return useMemo(
    () => ({ contexts: contextsKey.split('|') as AssistantWorkContext[], settled }),
    [contextsKey, settled],
  );
}
