import type { Metadata } from 'next';
import { CourseVerificationAdmin } from './CourseVerificationAdmin';

export const metadata: Metadata = { title: '課程認證' };

export default function Page() {
  return <CourseVerificationAdmin />;
}
