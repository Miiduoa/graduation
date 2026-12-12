import type { Metadata } from 'next';
import { NuniApp } from '@/features/nuni/NuniApp';

export const metadata: Metadata = { title: '教材收藏' };

export default function MaterialBookmarksPage() {
  return <NuniApp />;
}
