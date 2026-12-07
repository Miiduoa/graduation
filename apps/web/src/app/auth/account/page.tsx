import { Suspense } from 'react';
import type { Metadata } from 'next';
import { AccountEntry, AccountEntryChecking } from './AccountEntry';

export const metadata: Metadata = {
  title: '登入',
  description: '學生、教師、店家與管理人員的註冊及登入入口。',
};

export default function AccountPage() {
  return (
    <Suspense fallback={<AccountEntryChecking />}>
      <AccountEntry />
    </Suspense>
  );
}
