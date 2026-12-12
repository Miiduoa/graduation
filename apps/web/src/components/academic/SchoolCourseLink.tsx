import { ExternalMark } from '@/components/ExternalMark';
import Link from 'next/link';
import { useTronClassIntegrationEnabled } from '@/components/SchoolLmsReadonlyProvider';
import { schoolCourseHref } from '@/lib/schoolCourseReconciliation';
import { tronClassWorkspaceHref } from '@/lib/tronClassWorkspaceLink';
import type { TronClassCourseStatus } from '@/lib/tronClassCourses';

export function SchoolCourseLink({ id, name, status }: {
  id: number;
  name: string;
  status: TronClassCourseStatus;
}) {
  const integrated = useTronClassIntegrationEnabled();
  if (integrated && status !== 'completed') {
    return <Link href={tronClassWorkspaceHref(id)} aria-label={`開啟課程：${name}`}>開啟課程</Link>;
  }
  return <a href={schoolCourseHref(id)} target="_blank" rel="noopener noreferrer"
    aria-label={`在校方網站開啟課程：${name}（另開分頁）`}>校方課堂<ExternalMark /></a>;
}
