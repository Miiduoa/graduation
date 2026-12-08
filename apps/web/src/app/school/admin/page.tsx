import type { Metadata } from 'next';
import { SchoolAdminConsole } from '@/features/school-admin/SchoolAdminConsole';

export const metadata: Metadata = {
  title: '學校管理',
  description: '學校管理員登入後，管理自己學校的校方人員。',
};

export default function SchoolAdminPage() {
  return <SchoolAdminConsole />;
}
