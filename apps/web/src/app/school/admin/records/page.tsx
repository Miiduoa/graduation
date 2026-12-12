import type { Metadata } from 'next';
import { SchoolAdminConsole } from '@/features/school-admin/SchoolAdminConsole';

export const metadata: Metadata = {
  title: '紀錄與匯出',
};

export default function SchoolAdminRecordsPage() {
  return <SchoolAdminConsole page="records" />;
}
