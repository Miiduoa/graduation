import { CourseList, type CourseListProps } from '../CourseList';

export default function QuizzesPage(props: CourseListProps) {
  return <CourseList {...props} kind="quizzes" />;
}
