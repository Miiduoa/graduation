import { TronClassWorkspace } from '@/features/tronclass/TronClassWorkspace';
import { getTronClassCampusLoginCapability } from '@/lib/server/tronClassCampusSignIn';
import { enabledTronClassLoginSchools } from '@/lib/server/tronClassLoginSchoolPolicy';
import { googleAccountManagementEnabled } from '@/lib/nuni/googleAccountLink';
import { parseTronClassWorkLanding } from '@/lib/tronClassWorkLanding';
import { parseSchoolCourseQuery } from '@/lib/schoolCourseRoutes';
import { parseTronClassWorkspaceDestination } from '@/lib/tronClassWorkspaceLink';

export const dynamic = 'force-dynamic';
export const metadata = { title: '玩課雲課務' };

export default async function TronClassPage({ searchParams }: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const values = searchParams ? await searchParams : {};
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (typeof value === 'string') search.append(name, value);
    else if (Array.isArray(value)) for (const item of value) search.append(name, item);
  }
  const fromStudentCard = values.from === 'student-card';
  // A navigation hint never supplies a school course, student or binding identity.
  const initialTab = values.tab === 'attendance' ? 'attendance' : 'homework';
  const workLanding = parseTronClassWorkLanding(search) ?? parseSchoolCourseQuery(search);
  const capability = await getTronClassCampusLoginCapability();
  const workspaceSchoolId = [values.schoolId, values.school, values.campus]
    .find((value): value is string => typeof value === 'string') ?? null;
  return <TronClassWorkspace
    campusLoginAvailable={capability.available && capability.schoolIds.includes('pu')}
    googleManagementEnabled={googleAccountManagementEnabled()}
    fromStudentCard={fromStudentCard}
    workLanding={workLanding}
    destination={parseTronClassWorkspaceDestination(values)}
    initialTab={initialTab}
    workspaceSchoolId={workspaceSchoolId}
    tronClassLoginSchoolIds={enabledTronClassLoginSchools().map(school => school.schoolId)}
  />;
}
