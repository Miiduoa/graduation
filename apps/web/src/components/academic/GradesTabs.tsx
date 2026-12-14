'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import styles from './academic.module.css';

export const GRADES_FEEDBACK_TAB = 'feedback';
export const GRADES_SEMESTER_HREF = '/grades?tab=semester';
export const GRADES_FEEDBACK_HREF = '/grades?tab=feedback';

export function isGradesFeedbackTab(tab: string | null | undefined): boolean {
  return tab === GRADES_FEEDBACK_TAB;
}

/** 成績的三個分段。學分規劃也在這組分段裡，所以它的頁面要帶著同一組分段。 */
export function GradesTabs({ active }: { active: 'semester' | 'credits' | 'feedback' }) {
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const search = new URLSearchParams(params?.toString());
  new URLSearchParams(campusSearch).forEach((value, key) => search.set(key, value));
  search.delete('tab');
  return (
    <nav className={styles.navigation} aria-label="成績分段">
      <Link
        href={campusServiceHref(GRADES_SEMESTER_HREF, search.toString())}
        aria-current={active === 'semester' ? 'page' : undefined}
      >
        本學期
      </Link>
      <Link
        href={campusServiceHref('/credit-planner', search.toString())}
        aria-current={active === 'credits' ? 'page' : undefined}
      >
        學分規劃
      </Link>
      <Link
        href={campusServiceHref(GRADES_FEEDBACK_HREF, search.toString())}
        aria-current={active === 'feedback' ? 'page' : undefined}
      >
        作業評分與回饋
      </Link>
    </nav>
  );
}
