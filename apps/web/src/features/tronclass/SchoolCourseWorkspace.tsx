'use client';

import Link from 'next/link';
import { AppHeader } from '@/components/AppHeader';
import { SiteShell } from '@/components/SiteShell';
import type { SchoolCourseDestination } from '@/lib/schoolCourseRoutes';
import { TronClassWorkspaceContent } from './TronClassWorkspace';
import styles from './tronclass.module.css';

export function SchoolCourseWorkspace({ destination }: { destination: SchoolCourseDestination }) {
  return <SiteShell header={<AppHeader />}>
    <Link className={styles.back} href="/classroom?campus=pu">我的課程</Link>
    <TronClassWorkspaceContent
      key={`${destination.courseId}:${destination.tab}:${destination.homeworkId ?? ''}`}
      destination={destination}
    />
  </SiteShell>;
}
