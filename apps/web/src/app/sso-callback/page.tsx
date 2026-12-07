'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  PROVIDENCE_UNIVERSITY_SCHOOL_CODE,
  PROVIDENCE_UNIVERSITY_SCHOOL_ID,
} from '@campus/shared/src';

import { completeWebSSOCallback, signInWithCustomAuthToken } from '@/features/auth/client';
import { appendSchoolContext, readLoginReturnParam, sanitizeInternalPath } from '@/lib/navigation';
import { SiteShell } from '@/components/SiteShell';
import { StatusView } from '@/components/ui/StatusView';
import {
  buildCurrentSsoRedirectUri,
  clearPendingWebSsoTransaction,
  consumePendingSamlResponse,
  consumePendingWebSsoTransaction,
  getSsoTransactionState,
  readWebSsoCallbackParams,
} from '@/lib/sso';

type CallbackStatus = 'loading' | 'success' | 'error';

const SIGN_IN_NOT_COMPLETED = '請回到登入頁重新開始。';

function SSOCallbackContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<CallbackStatus>('loading');
  const [message, setMessage] = useState('正在確認登入資訊…');

  useEffect(() => {
    let cancelled = false;

    async function run() {
      const school = PROVIDENCE_UNIVERSITY_SCHOOL_CODE;
      const schoolId = PROVIDENCE_UNIVERSITY_SCHOOL_ID;
      const returnUrl = sanitizeInternalPath(readLoginReturnParam(searchParams));
      const authError = searchParams.get('error');
      const callbackParams = readWebSsoCallbackParams(searchParams);
      const transactionState = getSsoTransactionState(searchParams);

      if (authError) {
        if (transactionState) {
          clearPendingWebSsoTransaction(transactionState);
        }
        if (!cancelled) {
          // The provider's error text comes from the URL: never echo it to people.
          setStatus('error');
          setMessage(SIGN_IN_NOT_COMPLETED);
        }
        return;
      }

      if (!callbackParams.provider || !transactionState) {
        if (!cancelled) {
          setStatus('error');
          setMessage('這個登入連結不完整或已失效，請回到登入頁重新開始。');
        }
        return;
      }

      try {
        setMessage('正在確認學校帳號…');
        const pendingTransaction = consumePendingWebSsoTransaction(transactionState);
        if (!pendingTransaction?.transactionId) {
          throw new Error('這次登入已失效，請回到登入頁重新開始。');
        }

        const redirectUri = buildCurrentSsoRedirectUri(new URL(window.location.href));
        const samlResponse =
          callbackParams.samlResponse ||
          (callbackParams.provider === 'saml' ? consumePendingSamlResponse(redirectUri) : null);

        if (!callbackParams.code && !callbackParams.ticket && !samlResponse) {
          throw new Error('沒有收到學校的驗證結果，請回到登入頁重新開始。');
        }

        const result = await completeWebSSOCallback({
          provider: callbackParams.provider,
          schoolId,
          redirectUri,
          transactionId: pendingTransaction.transactionId,
          state: transactionState,
          codeVerifier: pendingTransaction.codeVerifier,
          code: callbackParams.code ?? undefined,
          ticket: callbackParams.ticket ?? undefined,
          samlResponse: samlResponse ?? undefined,
        });

        setMessage('正在完成登入…');
        await signInWithCustomAuthToken(result.customToken);

        if (cancelled) return;

        setStatus('success');
        setMessage('已登入，正在返回原本瀏覽的頁面…');

        const target = appendSchoolContext(returnUrl, { code: school, id: schoolId });

        window.setTimeout(() => {
          if (!cancelled) {
            router.replace(target);
          }
        }, 900);
      } catch (error) {
        if (!cancelled) {
          setStatus('error');
          setMessage(error instanceof Error ? error.message : SIGN_IN_NOT_COMPLETED);
        }
      }
    }

    void run();

    return () => {
      cancelled = true;
    };
  }, [router, searchParams]);

  const loginQuery = new URLSearchParams();
  const returnUrl = sanitizeInternalPath(readLoginReturnParam(searchParams));

  loginQuery.set('school', PROVIDENCE_UNIVERSITY_SCHOOL_CODE);
  loginQuery.set('schoolId', PROVIDENCE_UNIVERSITY_SCHOOL_ID);
  if (returnUrl !== '/') loginQuery.set('returnUrl', returnUrl);
  const loginQueryString = loginQuery.toString();

  const loginHref = `/login${loginQueryString ? `?${loginQueryString}` : ''}`;

  if (status === 'error') {
    // Readable reasons are shown as-is; internal codes are not shown to people.
    const readable = /[\u3400-\u9fff]/.test(message);
    return (
      <StatusView
        kind="error"
        size="compact"
        title="無法完成登入"
        description={readable ? message : SIGN_IN_NOT_COMPLETED}
        retryLabel="返回登入頁"
        onRetry={() => router.push(loginHref)}
      />
    );
  }

  return (
    <StatusView
      kind="loading"
      size="compact"
      title={status === 'success' ? '已完成登入' : message}
      description={
        status === 'success'
          ? '正在返回原本瀏覽的頁面…'
          : '確認完成後，會自動返回你原本瀏覽的頁面。'
      }
    />
  );
}

export default function SSOCallbackPage() {
  return (
    <SiteShell title="學校帳號登入">
      <Suspense fallback={<StatusView kind="loading" size="compact" title="正在載入登入資訊…" />}>
        <SSOCallbackContent />
      </Suspense>
    </SiteShell>
  );
}
