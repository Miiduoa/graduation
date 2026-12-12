import type { Metadata } from 'next';
import { publicPageMetadata } from '@/lib/publicPageMetadata';
import { DeletionStatus } from './DeletionStatusView';
import { PUBLIC_PAGE_INTRO } from './deletionStatus';

export const metadata: Metadata = publicPageMetadata({
  title: '刪除進度',
  description: PUBLIC_PAGE_INTRO,
  path: '/account-deletion/status',
});

export default function DeletionStatusPage() {
  return <DeletionStatus />;
}
