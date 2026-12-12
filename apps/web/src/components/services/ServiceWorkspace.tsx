import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import styles from './ServiceWorkspace.module.css';

const iconSizes = {
  food: 24,
  library: 24,
  map: 24,
  repair: 24,
  calendar: 24,
  course: 24,
  profile: 24,
  search: 24,
  bus: 24,
  people: 24,
  orders: 24,
  timetable: 24,
  services: 24,
  arrow: 20,
} as const;
export type ServiceIconName = keyof typeof iconSizes;

/** Local exports of the approved M34/M41/M180 icons, at their exported size. */
export function ServiceIcon({
  name,
  className = '',
}: {
  name: ServiceIconName;
  className?: string;
}) {
  const size = iconSizes[name];
  return (
    <span
      aria-hidden="true"
      className={`${styles.icon} ${className}`}
      style={
        {
          width: size,
          height: size,
          '--service-icon': `url("/design/services/${name}.svg")`,
        } as CSSProperties
      }
    />
  );
}

export function ServiceWorkspace({
  children,
  wide = false,
}: {
  children: ReactNode;
  wide?: boolean;
}) {
  return <div className={`${styles.workspace} ${wide ? styles.wide : ''}`}>{children}</div>;
}

export function ServiceSection({
  title,
  children,
  id,
}: {
  title: string;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section className={styles.section} aria-label={title} id={id}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export function ServiceLink({
  href,
  children,
  icon = 'services',
}: {
  href: string;
  children: ReactNode;
  icon?: ServiceIconName;
}) {
  return (
    <Link href={href} className={styles.link}>
      <ServiceIcon name={icon} />
      <span>{children}</span>
      <ServiceIcon name="arrow" className={styles.arrow} />
    </Link>
  );
}

export function ServiceBackLink({
  href,
  children = '返回',
}: {
  href: string;
  children?: ReactNode;
}) {
  return (
    <Link href={href} className={styles.back}>
      {children}
    </Link>
  );
}
