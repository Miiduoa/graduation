import { TronClassWorkspace } from '@/features/tronclass/TronClassWorkspace';
import { googleAccountManagementEnabled } from '@/lib/nuni/googleAccountLink';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'TronClass · nuni' };

export default async function TronClassPage({ searchParams }: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = searchParams ? await searchParams : undefined;
  // A navigation hint never supplies a school course, student or binding identity.
  const initialTab = params?.tab === 'attendance' ? 'attendance' : 'homework';
  return <TronClassWorkspace initialTab={initialTab} googleManagementEnabled={googleAccountManagementEnabled()} />;
}
