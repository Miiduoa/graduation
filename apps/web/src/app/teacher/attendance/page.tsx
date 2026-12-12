'use client';

import { TeachingCourseChooser } from '@/components/teaching/TeachingCourseChooser';

/** 點名管理 (D05 entry): one taught course opens directly; several go through the chooser. */
export default function TeacherAttendanceChooserPage() {
  return (
    <TeachingCourseChooser
      title="點名管理"
      returnPath="/teacher/attendance"
      autoOpenSingle
      hrefFor={(course) => `/teacher/course/${encodeURIComponent(course.id)}/attendance`}
    />
  );
}
