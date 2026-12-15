import { redirect } from 'next/navigation';
import { redirectQuery } from '@/lib/legacyPageRedirect';

/** 舊「今天」別名：統一進首頁。 */
export default async function TodayPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(`/${redirectQuery(await searchParams)}`);
}
