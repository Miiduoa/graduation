import type { Metadata } from 'next';
import { SchoolAdminConsole } from '@/features/school-admin/SchoolAdminConsole';

export const metadata: Metadata = {
  title: '審核工作台',
};

export default function SchoolAdminReviewPage() {
  return <SchoolAdminConsole page="review" />;
}
