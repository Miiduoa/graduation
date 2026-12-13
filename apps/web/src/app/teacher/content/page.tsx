'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { TeachingCourseChooser } from '@/components/teaching/TeachingCourseChooser';

const TOOLS = new Set(['modules', 'quizzes', 'members', 'gradebook', 'attendance']);

/** 課程內容 (R001D 授課課程): pick a taught course, optionally straight into one course tool. */
function ContentChooser() {
  const params = useSearchParams();
  const raw = params.get('tool') ?? '';
  const tool = TOOLS.has(raw) ? raw : '';
  return (
    <TeachingCourseChooser
      title="授課課程"
      returnPath={tool ? `/teacher/content?tool=${tool}` : '/teacher/content'}
      hrefFor={(course) =>
        `/teacher/course/${encodeURIComponent(course.id)}${tool ? `/${tool}` : ''}`
      }
    />
  );
}

export default function TeacherContentPage() {
  return (
    <Suspense fallback={null}>
      <ContentChooser />
    </Suspense>
  );
}
