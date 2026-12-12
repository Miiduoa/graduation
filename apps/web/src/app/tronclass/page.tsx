import { TronClassWorkspace } from '@/features/tronclass/TronClassWorkspace';
import { getTronClassCampusLoginCapability } from '@/lib/server/tronClassCampusSignIn';
import { googleAccountManagementEnabled } from '@/lib/nuni/googleAccountLink';
import { parseTronClassWorkLanding } from '@/lib/tronClassWorkLanding';
import { parseSchoolCourseQuery } from '@/lib/schoolCourseRoutes';
import { parseTronClassWorkspaceDestination } from '@/lib/tronClassWorkspaceLink';

export const dynamic = 'force-dynamic';
export const metadata = { title: '玩課雲課務' };

export default async function TronClassPage({ searchParams }: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = searchParams ? await searchParams : {};
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (typeof value === 'string') search.append(name, value);
    else if (Array.isArray(value)) for (const item of value) search.append(name, item);
  }
  const fromStudentCard = params.from === 'student-card';
  const destination = parseTronClassWorkspaceDestination(params);
  // A navigation hint never supplies a school course, student or binding identity.
  const initialTab = params.tab === 'attendance' ? 'attendance' : 'homework';
  const workLanding = parseTronClassWorkLanding(search) ?? parseSchoolCourseQuery(search);
  const { available } = await getTronClassCampusLoginCapability();
  return <TronClassWorkspace
    campusLoginAvailable={available}
    googleManagementEnabled={googleAccountManagementEnabled()}
    fromStudentCard={fromStudentCard}
    destination={destination}
    initialTab={initialTab}
    workLanding={workLanding}
    destination={parseTronClassWorkspaceDestination(values)}
    initialTab={initialTab}
  />;
}
