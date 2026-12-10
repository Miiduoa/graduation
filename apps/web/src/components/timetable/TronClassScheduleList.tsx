import type { TronClassCourseSummary } from '@campus/shared/src/tronClassCourseIndex';

export function TronClassScheduleList({ courses }: { courses: TronClassCourseSummary[] }) {
  if (!courses.length) return <p>目前沒有校方課程。</p>;
  return (
    <dl>
      {courses.map(course => (
        <div key={course.id}>
          <dt>{course.name}{course.semester ? `（${course.semester}）` : ''}</dt>
          <dd>{course.schedule || '校方未提供上課時間'}</dd>
        </div>
      ))}
    </dl>
  );
}
