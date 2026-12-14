import { tronClassCourseScheduleText, type TronClassCourseSummary } from '@campus/shared/src/tronClassCourseIndex';
import Link from 'next/link';
import { schoolCourseHref } from '@/lib/schoolCourseRoutes';

export function TronClassScheduleList({ courses }: { courses: TronClassCourseSummary[] }) {
  if (!courses.length) return <p>目前沒有校方課程。</p>;
  return (
    <dl>
      {courses.map(course => (
        <div key={course.id}>
          <dt><Link href={schoolCourseHref(course.id)}>{course.name}</Link>{course.semester ? `（${course.semester}）` : ''}</dt>
          <dd>{tronClassCourseScheduleText(course) || '校方未提供上課時間'}</dd>
        </div>
      ))}
    </dl>
  );
}
