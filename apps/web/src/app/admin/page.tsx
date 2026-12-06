import type { Metadata } from 'next';
import { AdminWorkspace } from '@/features/admin/AdminWorkspace';

export const metadata: Metadata = { title: '平台管理' };

export default function AdminPage() {
  return <AdminWorkspace />;
}
