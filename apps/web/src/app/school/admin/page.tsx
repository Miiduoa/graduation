import type { Metadata } from 'next';
import { SchoolAdminConsole } from '@/features/school-admin/SchoolAdminConsole';

export const metadata: Metadata = {
  title: '校方工作台',
};

export default function SchoolAdminPage() {
  return <SchoolAdminConsole />;
}
