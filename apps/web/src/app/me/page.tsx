import { redirect } from 'next/navigation';
import { redirectQuery } from '@/lib/legacyPageRedirect';

// 「我」統一進個人頁
export default async function MePage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(`/profile${redirectQuery(await searchParams)}`);
}
