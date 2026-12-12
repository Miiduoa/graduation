'use client';

import Link from 'next/link';
import { CampusIcon, type CampusIconName } from '@/components/CampusIcon';
import { campusServiceHref } from '@/lib/campusNavigation';
import styles from './CampusServiceGrid.module.css';

/** 校園分頁（Figma M26）的 10 個服務方塊，依序排列；只顯示名稱。 */
export const CAMPUS_HOME_TILES: ReadonlyArray<{ name: string; href: string; icon: CampusIconName }> = [
  { name: '地圖', href: '/map', icon: 'map' },
  { name: '公車', href: '/bus', icon: 'bus' },
  { name: '附近餐廳', href: '/cafeteria', icon: 'cafeteria' },
  { name: '圖書館', href: '/library', icon: 'library' },
  { name: '宿舍', href: '/dormitory', icon: 'home' },
  { name: '失物招領', href: '/lost-found', icon: 'lost-found' },
  { name: '校園活動', href: '/events', icon: 'calendar' },
  { name: '社團', href: '/clubs', icon: 'people' },
  { name: '職涯與實習', href: '/career', icon: 'course' },
  { name: '學校資訊', href: '/school-info', icon: 'services' },
];

export function CampusServiceGrid({ scope, label = '校園服務' }: { scope: string; label?: string }) {
  return (
    <nav aria-label={label}>
      <ul className={styles.grid}>
        {CAMPUS_HOME_TILES.map((tile) => (
          <li key={tile.href}>
            <Link
              className={styles.tile}
              href={campusServiceHref(tile.href, scope)}
              data-service-href={tile.href}
            >
              <span className={styles.icon} aria-hidden="true">
                <CampusIcon name={tile.icon} size={26} />
              </span>
              <span className={styles.name}>
                <span>{tile.name}</span>
                <CampusIcon name="chevron" size={16} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
