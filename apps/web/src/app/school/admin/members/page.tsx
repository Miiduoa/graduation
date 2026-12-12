import type { Metadata } from 'next';
import { SchoolAdminConsole } from '@/features/school-admin/SchoolAdminConsole';

export const metadata: Metadata = {
  title: '成員與權限',
};

export default function SchoolAdminMembersPage() {
  return <SchoolAdminConsole page="members" />;
}
