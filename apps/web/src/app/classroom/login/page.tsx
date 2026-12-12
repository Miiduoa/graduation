import type { Metadata } from 'next';
import { NuniApp } from '@/features/nuni/NuniApp';

export const metadata: Metadata = { title: '登入' };

export default function ClassroomPage() {
  return <NuniApp />;
}
