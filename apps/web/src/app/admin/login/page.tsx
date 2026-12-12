import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AdminLogin } from '@/features/admin/AdminLogin';

export const metadata: Metadata = { title: '管理員登入' };

export default function AdminLoginPage() {
  return (
    <Suspense>
      <AdminLogin />
    </Suspense>
  );
}
