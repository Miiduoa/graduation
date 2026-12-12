'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import { POLICY_VERSION, SUPPORT_EMAIL } from '@/lib/legal';
import styles from './accountConsent.module.css';

export function AccountConsent({
  disabled = false,
  onChange,
}: {
  disabled?: boolean;
  onChange: (accepted: boolean) => void;
}) {
  const id = useId();
  const [terms, setTerms] = useState(false);
  const [adult, setAdult] = useState(false);
  return (
    <fieldset className={styles.consent} disabled={disabled}>
      <legend>登入前確認</legend>
      <input type="hidden" name="policyVersion" value={POLICY_VERSION} />
      <label>
        <input
          type="checkbox"
          name="termsAccepted"
          value="yes"
          required
          checked={terms}
          onChange={(event) => {
            setTerms(event.target.checked);
            onChange(event.target.checked && adult);
          }}
        />
        <span>
          我已閱讀
          <Link
            href="/privacy"
            aria-label="隱私權政策（另開分頁）"
            target="_blank"
            rel="noopener noreferrer"
          >
            隱私權政策
          </Link>
          ，並同意
          <Link
            href="/terms"
            aria-label="服務條款（另開分頁）"
            target="_blank"
            rel="noopener noreferrer"
          >
            服務條款
          </Link>
          。
        </span>
      </label>
      <label>
        <input
          type="checkbox"
          name="adultConfirmed"
          value="yes"
          required
          checked={adult}
          onChange={(event) => {
            setAdult(event.target.checked);
            onChange(terms && event.target.checked);
          }}
        />
        <span>我已滿 18 歲。</span>
      </label>
      <details>
        <summary>年齡與同意範圍</summary>
        <div id={`${id}-details`}>
          這個網站登入入口目前供成年人使用。未滿 18 歲可先瀏覽公開資訊；請由法定代理人來信{' '}
          <a
            href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('未成年人使用 nuni 的同意確認')}`}
          >
            {SUPPORT_EMAIL}
          </a>{' '}
          確認可用方式，完成確認前請勿提交帳號或校務資料。不需提供生日或證件。
          這些確認不包含行銷、廣告或使用分析，也不授權助理代你執行操作。
        </div>
      </details>
    </fieldset>
  );
}
