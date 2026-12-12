'use client';

import type { MouseEvent, ReactNode } from 'react';
import { CampusIcon } from '@/components/CampusIcon';
import { Skeleton } from '@/components/ui/Skeleton';
import styles from './CourseChrome.module.css';

/**
 * Shared course chrome for both course systems: the nuni course workspace
 * (/classroom/course/…) and the school-account course page (/course/…).
 * Same header, same sticky shortcuts, same loading shape.
 */

export function CourseHeader({
  title,
  source,
  role,
  badges,
  description,
  actions,
  status,
}: {
  title: string;
  /** Where the course comes from, e.g. 「nuni 課程」 or 「學校帳號課程」. */
  source: string;
  /** The viewer's role in this course, e.g. 「學生檢視」 or 「教師檢視」. */
  role: string;
  /** Extra quiet markers such as 「已封存」. */
  badges?: ReactNode;
  /** At most one sentence. */
  description?: ReactNode;
  /** One or two actions. */
  actions?: ReactNode;
  /** A short live line, e.g. a background refresh. Space is reserved for it. */
  status?: ReactNode;
}) {
  return (
    <header className={styles.header}>
      <div className={styles.identity}>
        <p className={styles.meta}>
          <span className={styles.source}>{source}</span>
          <span className={styles.role}>{role}</span>
          {badges}
        </p>
        <h1 className={styles.title}>{title}</h1>
        {description ? <p className={styles.description}>{description}</p> : null}
      </div>
      {actions ? <div className={styles.actions}>{actions}</div> : null}
      <p className={styles.status} role="status">
        {status}
      </p>
    </header>
  );
}

export type CourseJumpItem = {
  href: string;
  label: string;
  count: number;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
};

/** In-page shortcuts with counts; stays at the top while the course scrolls. */
export function CourseJumpNav({ label, items }: { label: string; items: CourseJumpItem[] }) {
  return (
    <nav className={styles.jump} aria-label={label}>
      {items.map((item) => (
        <a key={item.href} href={item.href} onClick={item.onClick}>
          <span>{item.label}</span>
          <span className={styles.count}>{item.count} 項</span>
        </a>
      ))}
    </nav>
  );
}

/** Same shape as a loaded course: header, shortcuts, then a list. */
export function CourseSkeleton({ label }: { label: string }) {
  return (
    <div className={styles.skeleton} role="status" aria-live="polite">
      <span className={styles.srOnly}>{label}</span>
      <div className={styles.header} aria-hidden="true">
        <div className={styles.identity}>
          <span className={styles.meta}>
            <Skeleton width="5.5rem" height="1.5rem" borderRadius="var(--radius-pill)" />
            <Skeleton width="4.5rem" height="1.5rem" borderRadius="var(--radius-pill)" />
          </span>
          <Skeleton width="min(22rem, 80%)" height="2.25rem" />
          <Skeleton width="min(30rem, 95%)" height="1rem" />
        </div>
        <div className={styles.actions}>
          <Skeleton width="7rem" height="44px" borderRadius="var(--radius-sm)" />
        </div>
        {/* The loaded header always reserves its status line. */}
        <span className={styles.status} />
      </div>
      <div className={styles.skeletonJump} aria-hidden="true">
        {[0, 1, 2].map((key) => (
          <span key={key}>
            <Skeleton width="5rem" height="1rem" />
            <Skeleton width="2rem" height="0.875rem" />
          </span>
        ))}
      </div>
      <div className={styles.skeletonRows} aria-hidden="true">
        <Skeleton width="8rem" height="1.25rem" />
        {[0, 1, 2].map((key) => (
          <span key={key} className={styles.skeletonRow}>
            <Skeleton width="min(18rem, 70%)" height="1rem" />
            <Skeleton width="6rem" height="0.875rem" />
          </span>
        ))}
      </div>
    </div>
  );
}

/** Course cards in the course list, while the list loads. */
export function CourseListSkeleton({ label, count = 4 }: { label: string; count?: number }) {
  return (
    <div className={styles.listSkeleton} role="status" aria-live="polite">
      <span className={styles.srOnly}>{label}</span>
      {Array.from({ length: count }, (_, index) => (
        <span key={index} className={styles.cardSkeleton} aria-hidden="true">
          <Skeleton width="6rem" height="0.875rem" />
          <Skeleton width="80%" height="1.25rem" />
        </span>
      ))}
    </div>
  );
}

/** A compact sign-in prompt: one heading, one sentence, one action. */
export function CourseSignInPrompt({
  title,
  description,
  action,
  headingLevel = 2,
}: {
  title: string;
  description?: string;
  action: ReactNode;
  headingLevel?: 1 | 2;
}) {
  const Heading = `h${headingLevel}` as const;
  return (
    <section className={styles.signIn} aria-labelledby="course-sign-in-title">
      <span className={styles.signInIcon} aria-hidden="true">
        <CampusIcon name="course" size={22} />
      </span>
      <div className={styles.signInText}>
        <Heading id="course-sign-in-title">{title}</Heading>
        {description && <p>{description}</p>}
      </div>
      <div className={styles.signInAction}>{action}</div>
    </section>
  );
}
