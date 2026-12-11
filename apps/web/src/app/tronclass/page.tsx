import { TronClassWorkspace } from '@/features/tronclass/TronClassWorkspace';
import { googleAccountManagementEnabled } from '@/lib/nuni/googleAccountLink';
import { parseTronClassWorkspaceDestination } from '@/lib/tronClassWorkspaceLink';

export const dynamic = 'force-dynamic';
export const metadata = { title: '玩課雲課務 · nuni' };

export default async function TronClassPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const destination = parseTronClassWorkspaceDestination(await searchParams);
  return <TronClassWorkspace googleManagementEnabled={googleAccountManagementEnabled()} destination={destination} />;
}
