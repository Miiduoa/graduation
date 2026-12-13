import type { Metadata } from 'next';
import { Suspense } from 'react';
import { nuniEnabled } from '@/lib/nuni/server';
import { SiteShell } from '@/components/SiteShell';
import { StatusView } from '@/components/ui/StatusView';
import { AssistantTaskLog } from './AssistantTaskLog';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '任務紀錄' };

/** 任務紀錄（Figma M19，桌面為 LA3xxD 內容欄）。 */
export default function AssistantTasksPage() {
  return (
    <SiteShell title="任務紀錄">
      {nuniEnabled() ? (
        <Suspense fallback={<StatusView kind="loading" title="正在讀取任務紀錄…" />}>
          <AssistantTaskLog />
        </Suspense>
      ) : (
        <StatusView
          kind="unavailable"
          title="任務紀錄尚未開放"
          action={{ label: '返回對話', href: '/ai-assistant' }}
        />
      )}
    </SiteShell>
  );
}
