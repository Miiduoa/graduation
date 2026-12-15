'use client';

import { useEffect, useState } from 'react';
import { nuniRecord } from '@campus/shared/src/nuni';
import { parseMerchantOverview } from '@campus/shared/src/nuniMerchant';
import { Button } from '@/components/ui/Button';
import { merchantLocationsHref } from '@/lib/merchantWorkspaceNavigation';
import { useOpsCapabilities } from './capabilities';
import styles from '@/features/platform/Platform.module.css';

export const MERCHANT_APPLY_PATH = '/merchant/apply';

/** Names of the schools that accept store applications right now. */
export type MerchantProgramLoader = (signal: AbortSignal) => Promise<string[]>;

/** The same list a store sees on the application page. */
export function merchantProgramLoader(context: string): MerchantProgramLoader {
  return async (signal) => {
    const response = await fetch('/api/nuni/merchant-onboarding-programs', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      headers: { 'X-Campus-Session': context },
    });
    if (!response.ok) throw new Error('Programs unavailable');
    return parseMerchantOverview({
      ...nuniRecord(await response.json()),
      applications: [],
    }).programs.map((program) => program.name);
  };
}

/**
 * How a store joins and signs in, and whether any school can take applications
 * at all. What the operator can do about it depends on the deployed API, so
 * the page says what is possible here instead of sending stores to a form
 * that refuses them.
 */
export function AdminMerchantGuide({
  loadPrograms,
  onDirectory,
  onSchools,
}: {
  loadPrograms?: MerchantProgramLoader;
  onDirectory?: () => void;
  /** Open the school list, where a school is opened for store applications. */
  onSchools?: () => void;
}) {
  const capabilities = useOpsCapabilities();
  const canOpenSchools = capabilities.has('merchant-onboarding');
  const canFileForStore = canOpenSchools && capabilities.has('merchant-application-on-behalf');
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    loader: MerchantProgramLoader;
    attempt: number;
    names?: string[];
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  useEffect(() => {
    if (!loadPrograms) return;
    const controller = new AbortController();
    let live = true;
    loadPrograms(controller.signal)
      .then((names) => {
        if (live) setResult({ loader: loadPrograms, attempt, names });
      })
      .catch(() => {
        if (live) setResult({ loader: loadPrograms, attempt });
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [loadPrograms, attempt]);
  const current =
    result && result.loader === loadPrograms && result.attempt === attempt ? result : null;

  async function copyApplyLink() {
    const link = `${window.location.origin}${MERCHANT_APPLY_PATH}`;
    setCopyError('');
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyError(`無法自動複製，請手動複製網址：${link}`);
    }
  }

  return (
    <aside className={styles.panel} aria-labelledby="merchant-signin-heading">
      <h3 id="merchant-signin-heading">店家怎麼加入與登入</h3>
      <ol className={styles.guideList}>
        <li>
          店家使用自己的 nuni 帳號，到「店家進駐」頁（<code>{MERCHANT_APPLY_PATH}</code>
          ）填寫門市資料並送出。平台不需要、也不能替店家建立帳號。
          {canFileForStore &&
            '店家不方便自己填寫時，你可以用這一頁的「代店家送出申請」替他填；店家仍要先登入自己的 nuni 帳號。'}
        </li>
        <li>
          你在這裡核准之後，店家用申請時使用的帳號回到「我的門市」頁（<code>{merchantLocationsHref}</code>）。
        </li>
        <li>店家在那裡完成營運設定與菜單，再確認公開門市。</li>
      </ol>
      {loadPrograms && (
        <div>
          <h4>店家現在可以向哪些學校申請</h4>
          {!current ? (
            <p role="status">正在確認哪些學校開放店家申請…</p>
          ) : !current.names ? (
            <div className={styles.actions}>
              <p role="alert">目前無法確認哪些學校開放店家申請。</p>
              <Button size="sm" onClick={() => setAttempt((value) => value + 1)}>
                重新確認
              </Button>
            </div>
          ) : current.names.length === 0 ? (
            <p role="alert">
              目前沒有任何學校開放店家申請，店家到進駐頁也送不出申請。
              {canOpenSchools
                ? '請到要開放的學校頁面，在「店家進駐」按「開放店家申請」。'
                : '開放某所學校的店家進駐要由系統維護人員設定，這一頁還不能開啟。'}
            </p>
          ) : (
            <p>
              目前開放店家申請的學校：{current.names.join('、')}。
              {canOpenSchools
                ? '其他學校要開放，請到該校頁面的「店家進駐」設定。'
                : '其他學校的店家還送不出申請；要開放需由系統維護人員設定。'}
            </p>
          )}
          {canOpenSchools && onSchools && (
            <div className={styles.actions}>
              <Button size="sm" onClick={onSchools}>
                前往學校設定店家進駐
              </Button>
            </div>
          )}
        </div>
      )}
      <div className={styles.actions}>
        <Button size="sm" onClick={() => void copyApplyLink()}>
          複製店家申請頁網址
        </Button>
        {onDirectory ? <Button onClick={onDirectory}>查看已登錄的店家</Button> : null}
        {copied && <span role="status">已複製，可以直接貼給店家。</span>}
      </div>
      {copyError && <p role="alert">{copyError}</p>}
    </aside>
  );
}
