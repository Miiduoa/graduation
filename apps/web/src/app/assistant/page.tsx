import { redirect } from 'next/navigation';
import { redirectQuery } from '@/lib/legacyPageRedirect';

export default async function AssistantPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(`/ai-assistant${redirectQuery(await searchParams)}`);
}
