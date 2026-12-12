import Link from 'next/link';
import type { CSSProperties } from 'react';
import { ServiceIcon, type ServiceIconName } from '@/components/services/ServiceWorkspace';
import { campusServiceHref } from '@/lib/campusNavigation';
import styles from './profile.module.css';

export type PersonalService = {
  href: string;
  label: string;
  icon?: ServiceIconName | 'social';
  accessibilityLabel?: string;
};

/** N13 uses the same library glyphs, with a 24px arrow and social export. */
function ProfileIcon({ name }: { name: 'social' | 'arrow' }) {
  return (
    <span
      aria-hidden="true"
      className={styles.profileIcon}
      style={{ '--profile-icon': `url("/design/profile/${name}.svg")` } as CSSProperties}
    />
  );
}

export function ProfileServiceLink({
  service,
  navigationSearch,
}: {
  service: PersonalService;
  navigationSearch: string;
}) {
  const linkProps = {
    href: campusServiceHref(service.href, navigationSearch),
    className: styles.service,
    'aria-label': service.accessibilityLabel,
  };
  const content = (
    <>
      {service.icon === 'social' ? (
        <ProfileIcon name="social" />
      ) : (
        <ServiceIcon name={service.icon ?? 'services'} />
      )}
      <span className={styles.serviceName}>{service.label}</span>
      <ProfileIcon name="arrow" />
    </>
  );
  // A fresh document applies the scanner route's camera permissions policy.
  if (service.href === '/friends/qr') return <a {...linkProps}>{content}</a>;
  return (
    <Link {...linkProps} transitionTypes={['nav-forward']}>
      {content}
    </Link>
  );
}
