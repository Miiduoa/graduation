import type { Metadata } from 'next';
import { NuniApp } from '@/features/nuni/NuniApp';
import { googleAccountManagementEnabled } from '@/lib/nuni/googleAccountLink';

export const metadata: Metadata = { title: '我的帳號' };

export default function ClassroomPage() {
  return <NuniApp googleLinkEnabled={googleAccountManagementEnabled()} />;
}
