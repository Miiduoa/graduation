import type { Metadata } from 'next';
import { RequireAdmin } from '@/components/RequireAdmin';
import { SiteShell } from '@/components/SiteShell';

export const metadata: Metadata = { title: '學生資料管理' };

export default function StudentManagementPage() {
  return (
    <SiteShell title="學生資料管理">
      <RequireAdmin unboundTitle="學生資料管理尚未開放">{null}</RequireAdmin>
    </SiteShell>
  );
}
