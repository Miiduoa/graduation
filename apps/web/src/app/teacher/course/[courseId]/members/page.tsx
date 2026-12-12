import { CourseList, type CourseListProps } from '../CourseList';

export default function MembersPage(props: CourseListProps) {
  return <CourseList {...props} kind="members" />;
}
