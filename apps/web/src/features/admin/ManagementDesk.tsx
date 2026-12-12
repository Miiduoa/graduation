import type { ReactNode } from 'react';
import { CampusIcon, type CampusIconName } from '@/components/CampusIcon';
import styles from './ManagementDesk.module.css';

const date = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function DeskTime({ value }: { value: string }) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return <>—</>;
  return <time dateTime={value}>{date.format(timestamp)}</time>;
}

export function DeskLink({
  icon,
  children,
  ...target
}: {
  icon: CampusIconName;
  children: ReactNode;
} & ({ href: string } | { onClick: () => void })) {
  const content = (
    <>
      <CampusIcon name={icon} size={21} />
      <span>{children}</span>
      <CampusIcon name="chevron" size={18} />
    </>
  );
  return 'href' in target ? (
    <a href={target.href} className={styles.link}>
      {content}
    </a>
  ) : (
    <button type="button" className={styles.link} onClick={target.onClick}>
      {content}
    </button>
  );
}
