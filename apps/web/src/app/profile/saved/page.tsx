import { redirect } from 'next/navigation';
import { redirectQuery } from '@/lib/legacyPageRedirect';

export default async function ProfileSavedPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(`/saved${redirectQuery(await searchParams)}`);
}
