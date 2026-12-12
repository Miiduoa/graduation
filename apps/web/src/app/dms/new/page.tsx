'use client';

import { use } from 'react';
import { MessagingShell } from '@/components/messaging/Messaging';
import { NewPrivateConversation } from '@/components/messaging/NewPrivateConversation';

export default function NewDmPage({ searchParams }: {
  searchParams: Promise<{ peer?: string | string[] }>;
}) {
  const params = use(searchParams);
  const peerUid = typeof params.peer === 'string' ? params.peer : undefined;
  const returnUrl = peerUid ? `/dms/new?peer=${encodeURIComponent(peerUid)}` : '/dms/new';
  return (
    <MessagingShell
      title={peerUid ? '對話' : '選擇對話對象'}
      returnUrl={returnUrl}
    >
      {(session) => <NewPrivateConversation session={session} peerUid={peerUid} />}
    </MessagingShell>
  );
}
