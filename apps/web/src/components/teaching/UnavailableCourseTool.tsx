'use client';

import { use } from 'react';
import { SiteShell } from '@/components/SiteShell';
import { StatusView } from '@/components/ui/StatusView';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';

export type CourseToolProps = {
  params: Promise<{ courseId: string }>;
  searchParams?: Promise<{ school?: string; schoolId?: string }>;
};

/** Not-enabled course tool (R025D 題庫 / R026D 學校測驗 / R027D 評分規準). */
export function UnavailableCourseTool({ title, ...props }: CourseToolProps & { title: string }) {
  const { courseId } = use(props.params);
  const searchParams = props.searchParams ? use(props.searchParams) : undefined;
  const { schoolSearch } = useBrowsingSchoolPageContext(searchParams);
  return (
    <SiteShell title={title}>
      <StatusView
        kind="unavailable"
        title={`${title}尚未開放`}
        details={[{ label: '服務狀態', value: '學校課程目前未提供此工具。' }]}
        action={{
          label: '返回工作台',
          href: `/teacher/course/${encodeURIComponent(courseId)}${schoolSearch}`,
        }}
      />
    </SiteShell>
  );
}
