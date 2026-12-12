import type { Metadata } from 'next';
import { CourseList, type CourseListProps } from '../CourseList';

export const metadata: Metadata = { title: '共同授課成員' };

export default function MembersPage(props: CourseListProps) {
  return <CourseList {...props} kind="members" />;
}
