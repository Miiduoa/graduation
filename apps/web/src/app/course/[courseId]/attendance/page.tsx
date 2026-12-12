import type { Metadata } from 'next';
import { CourseAttendance } from '@/components/CourseAttendance';

export const metadata: Metadata = { title: '點名' };

export default async function AttendancePage({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  return <CourseAttendance courseId={courseId} />;
}
