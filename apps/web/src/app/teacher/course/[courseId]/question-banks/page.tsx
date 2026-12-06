import type { Metadata } from 'next';
import {
  UnavailableCourseTool,
  type CourseToolProps,
} from '@/components/teaching/UnavailableCourseTool';

export const metadata: Metadata = { title: '題庫' };

export default function Page(props: CourseToolProps) {
  return <UnavailableCourseTool {...props} title="題庫" />;
}
