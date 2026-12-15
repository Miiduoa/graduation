import { redirect } from 'next/navigation';
import { redirectQuery } from '@/lib/legacyPageRedirect';

export default async function AcademicsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(`/classroom${redirectQuery(await searchParams)}`);
}
