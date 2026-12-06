import type { Metadata } from 'next';
import {
  UnavailableCourseTool,
  type CourseToolProps,
} from '@/components/teaching/UnavailableCourseTool';

export const metadata: Metadata = { title: '測驗管理' };

export default function Page(props: CourseToolProps) {
  return <UnavailableCourseTool {...props} title="測驗管理" />;
}
