'use client';

import Link from 'next/link';
import { schoolLoginHref } from '@/lib/navigation';
import social from '@/features/social/Social.module.css';

const DEFAULT_LOST_FOUND_SCHOOL_PROMPT = '查看失物招領需要 TronClass 帳號。';
const SCHOOL_ACCOUNT_ACTION_TEXT = '連線 TronClass';

export function LoginRequiredLostFoundComments({
  returnUrl,
  text = DEFAULT_LOST_FOUND_SCHOOL_PROMPT,
}: {
  returnUrl: string;
  text?: string;
}) {
  return (
    <p className={social.actions} role="status">
      <span>{text}</span>
      <Link className="btn primary" href={schoolLoginHref(returnUrl)}>
        {SCHOOL_ACCOUNT_ACTION_TEXT}
      </Link>
    </p>
  );
}
