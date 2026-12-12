import type { Metadata } from 'next';
import { SiteShell } from '@/components/SiteShell';
import { platformDestination } from '@/lib/accountDestination';
import { GoogleLoginComplete } from './GoogleLoginComplete';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '完成 Google 登入', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function GoogleLoginCompletePage({ searchParams }: {
  searchParams: Promise<{ state?: string | string[]; returnUrl?: string | string[] }>;
}) {
  const params = await searchParams;
  const state = typeof params.state === 'string' ? params.state : '';
  const returnUrl = platformDestination(typeof params.returnUrl === 'string' ? params.returnUrl : undefined);
  return <SiteShell title="Google 登入"><GoogleLoginComplete key={state} state={state} returnUrl={returnUrl} /></SiteShell>;
}
