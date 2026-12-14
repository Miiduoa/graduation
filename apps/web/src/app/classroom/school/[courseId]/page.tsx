import { notFound } from 'next/navigation';
import { SchoolCourseWorkspace } from '@/features/tronclass/SchoolCourseWorkspace';
import { parseSchoolCourseDestination } from '@/lib/schoolCourseRoutes';
import { getTronClassCampusLoginCapability } from '@/lib/server/tronClassCampusSignIn';

export const dynamic = 'force-dynamic';
export const metadata = { title: '課程' };

export default async function SchoolCoursePage({ params, searchParams }: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [route, search] = await Promise.all([params, searchParams]);
  const destination = parseSchoolCourseDestination(route.courseId, search);
  if (!destination) notFound();
  const capability = await getTronClassCampusLoginCapability();
  return <SchoolCourseWorkspace
    destination={destination}
    campusLoginAvailable={capability.available && capability.schoolIds.includes('pu')}
  />;
}
