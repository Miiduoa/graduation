import { TronClassWorkspace } from '@/features/tronclass/TronClassWorkspace';
import { getTronClassCampusLoginCapability } from '@/lib/server/tronClassCampusSignIn';
import { googleAccountManagementEnabled } from '@/lib/nuni/googleAccountLink';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'TronClass · nuni' };

export default async function TronClassPage({ searchParams }: {
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const fromStudentCard = (await searchParams).from === 'student-card';
  const { available } = await getTronClassCampusLoginCapability();
  return <TronClassWorkspace campusLoginAvailable={available} googleManagementEnabled={googleAccountManagementEnabled()} fromStudentCard={fromStudentCard} />;
}
