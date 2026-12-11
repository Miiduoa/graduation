import { TronClassWorkspace } from '@/features/tronclass/TronClassWorkspace';
import { googleAccountManagementEnabled } from '@/lib/nuni/googleAccountLink';
import { parseTronClassWorkLanding } from '@/lib/tronClassWorkLanding';
import { parseSchoolCourseDestination } from '@/lib/schoolCourseRoutes';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'TronClass · nuni' };

export default async function TronClassPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(await searchParams)) {
    if (typeof value === 'string') search.append(name, value);
    else if (Array.isArray(value)) for (const item of value) search.append(name, item);
  }
  return <TronClassWorkspace googleManagementEnabled={googleAccountManagementEnabled()}
    workLanding={parseTronClassWorkLanding(search) ?? parseSchoolCourseDestination(search)} />;
}
