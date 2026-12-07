'use client';

import { use } from 'react';
import { SiteShell } from '@/components/SiteShell';
import { StatusView } from '@/components/ui/StatusView';
import { useBrowsingSchoolPageContext } from '@/lib/useBrowsingSchoolPageContext';

export type CourseToolProps = {
  params: Promise<{ courseId: string }>;
  searchParams?: Promise<{ school?: string; schoolId?: string }>;
};

export function UnavailableCourseTool({ title, ...props }: CourseToolProps & { title: string }) {
  const { courseId } = use(props.params);
  const searchParams = props.searchParams ? use(props.searchParams) : undefined;
  const { schoolSearch } = useBrowsingSchoolPageContext(searchParams);
  return (
    <SiteShell title={title}>
      <StatusView
        kind="unavailable"
        title={`${title}尚未開放`}
        description="教材、作業批改與課堂點名，可以在課程工作台繼續。"
        action={{
          label: '回課程工作台',
          href: `/teacher/course/${encodeURIComponent(courseId)}${schoolSearch}`,
        }}
      />
    </SiteShell>
  );
}
