import type { Metadata } from 'next';
import { SchoolAdminConsole } from '@/features/school-admin/SchoolAdminConsole';

export const metadata: Metadata = {
  title: '學校設定',
};

export default function SchoolAdminSettingsPage() {
  return <SchoolAdminConsole page="settings" />;
}
