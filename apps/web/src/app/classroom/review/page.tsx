import type { Metadata } from 'next';
import { TeacherReviewWorkspace } from '@/features/nuni/TeacherReviewWorkspace';

export const metadata: Metadata = { title: '批閱工作台' };

export default function TeacherReviewPage() {
  return <TeacherReviewWorkspace />;
}
