import { TronClassWorkspace } from '@/features/tronclass/TronClassWorkspace';
import { getTronClassCampusLoginCapability } from '@/lib/server/tronClassCampusSignIn';
import { googleAccountManagementEnabled } from '@/lib/nuni/googleAccountLink';
import { parseTronClassWorkspaceDestination } from '@/lib/tronClassWorkspaceLink';

export const dynamic = 'force-dynamic';
export const metadata = { title: '玩課雲課務 · nuni' };

export default async function TronClassPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const fromStudentCard = params.from === 'student-card';
  const destination = parseTronClassWorkspaceDestination(params);
  const { available } = await getTronClassCampusLoginCapability();
  return <TronClassWorkspace
    campusLoginAvailable={available}
    googleManagementEnabled={googleAccountManagementEnabled()}
    fromStudentCard={fromStudentCard}
    destination={destination}
  />;
}
