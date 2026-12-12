import type { Metadata } from 'next';
import { CourseList, type CourseListProps } from '../CourseList';

export const metadata: Metadata = { title: '測驗與題庫' };

export default function QuizzesPage(props: CourseListProps) {
  return <CourseList {...props} kind="quizzes" />;
}
